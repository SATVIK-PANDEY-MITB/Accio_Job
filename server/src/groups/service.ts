import { and, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { GroupFit, GroupView, Profile } from '../../../shared/types.ts';
import { DIETS } from '../../../shared/types.ts';
import { newSecret, sha256 } from '../auth/tokens.ts';
import { toProfile } from '../auth/users.ts';
import { viewCart, type CartOwner } from '../commerce/cart.ts';
import { foodRules, violationsFor } from '../commerce/guardrails.ts';
import { normalizeAllergens } from '../commerce/lexicon.ts';
import { baseName, cityDishes, dishView } from '../commerce/search.ts';
import { travelMinutes } from '../commerce/geo.ts';
import type { Db } from '../db/client.ts';
import { dishes, groupMembers, groups, groupVotes, restaurants, users } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { publish } from '../events.ts';

const MAX_MEMBERS = 20;
export const CreateGroupInput = z.object({ name: z.string().trim().min(1).max(60), hours: z.number().int().min(1).max(24).default(3) });
export const VoteInput = z.object({ kind: z.enum(['restaurant', 'dish']), key: z.string().max(20) });
export const GroupBudgetInput = z.object({ budget: z.number().positive().max(1_000_000).nullable() });
export const JoinInput = z.object({ name: z.string().trim().min(1).max(40), diet: z.enum(DIETS), allergens: z.array(z.string().max(40)).max(20).default([]) });

type GroupRow = typeof groups.$inferSelect;
type MemberRow = typeof groupMembers.$inferSelect;
export interface GroupAccess { group: GroupRow; member: MemberRow; host: Profile }

const statusOf = (g: GroupRow): GroupView['status'] => (g.status === 'open' && g.expiresAt.getTime() <= Date.now() ? 'expired' : g.status);

export async function createGroup(db: Db, host: Profile, input: z.infer<typeof CreateGroupInput>): Promise<{ groupId: string; invite: string }> {
  const invite = newSecret('inv');
  const groupId = await db.transaction(async (tx) => {
    const [g] = await tx.insert(groups).values({ hostUserId: host.id, name: input.name, inviteHash: sha256(invite), expiresAt: new Date(Date.now() + input.hours * 3_600_000) }).returning({ id: groups.id });
    // The host is recognised by their session, so their member token is never handed out.
    await tx.insert(groupMembers).values({ groupId: g!.id, name: host.name, isHost: true, diet: host.diet, allergens: host.allergens, untrackedAllergens: host.untrackedAllergens, tokenHash: sha256(newSecret('gm')) });
    return g!.id;
  });
  return { groupId, invite };
}

async function groupByInvite(db: Db, invite: string) {
  const [row] = await db.select({ g: groups, u: users }).from(groups).innerJoin(users, eq(groups.hostUserId, users.id)).where(eq(groups.inviteHash, sha256(invite)));
  if (!row || statusOf(row.g) !== 'open') throw new AppError('NOT_FOUND', 'This invite link has expired or was turned off. Ask the host for a new one.');
  return row;
}
export async function peekInvite(db: Db, invite: string) {
  const { g, u } = await groupByInvite(db, invite);
  return { groupId: g.id, name: g.name, hostName: u.name, city: u.city, expiresAt: g.expiresAt.toISOString() };
}

export async function joinGroup(db: Db, invite: string, input: z.infer<typeof JoinInput>): Promise<{ groupId: string; memberToken: string }> {
  const { g } = await groupByInvite(db, invite);
  const a = normalizeAllergens(input.allergens);
  const memberToken = newSecret('gm');
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await tx.select().from(groups).where(eq(groups.id, g.id)).for('update');
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(groupMembers).where(eq(groupMembers.groupId, g.id));
    if ((n?.n ?? 0) >= MAX_MEMBERS) throw new AppError('CONFLICT', `A group can have at most ${MAX_MEMBERS} people.`);
    await tx.insert(groupMembers).values({ groupId: g.id, name: input.name, diet: input.diet, allergens: a.tracked, untrackedAllergens: a.untracked, tokenHash: sha256(memberToken) });
  });
  publish(`group:${g.id}`, { type: 'group', data: null });
  return { groupId: g.id, memberToken };
}

/** Resolves the caller to a member: the host through their session, everyone else through their member cookie. */
export async function groupAccess(db: Db, groupId: string, user: Profile | null, memberToken: string | undefined): Promise<GroupAccess> {
  const denied = new AppError('NOT_FOUND', 'Group not found.');
  if (!z.uuid().safeParse(groupId).success) throw denied;
  const [row] = await db.select({ g: groups, u: users }).from(groups).innerJoin(users, eq(groups.hostUserId, users.id)).where(eq(groups.id, groupId));
  if (!row) throw denied;
  const isHost = user?.id === row.g.hostUserId;
  const who = isHost ? eq(groupMembers.isHost, true) : memberToken ? and(eq(groupMembers.tokenHash, sha256(memberToken)), eq(groupMembers.isHost, false)) : undefined;
  if (!who) throw denied;
  let [member] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), who));
  if (!member) throw denied;
  const host = toProfile(row.u);
  // Keep the host's food rules in step with their profile.
  if (isHost && JSON.stringify([member.diet, member.allergens, member.untrackedAllergens]) !== JSON.stringify([host.diet, host.allergens, host.untrackedAllergens])) {
    [member] = await db.update(groupMembers).set({ diet: host.diet, allergens: host.allergens, untrackedAllergens: host.untrackedAllergens }).where(eq(groupMembers.id, member.id)).returning();
  }
  return { group: row.g, member: member!, host };
}

/** Cart owner for changes. Refuses groups that are finished. */
export function groupOwner(a: GroupAccess, opts: { mustBeOpen: boolean }): CartOwner {
  const status = statusOf(a.group);
  if (opts.mustBeOpen && status !== 'open') throw new AppError('CONFLICT', status === 'ordered' ? 'This group order was already placed.' : 'This group is no longer active.');
  return { kind: 'group', groupId: a.group.id, memberId: a.member.id, isHost: a.member.isHost, host: a.host, budgetPaise: a.group.budgetPaise };
}

export async function groupView(db: Db, a: GroupAccess): Promise<GroupView> {
  const [members, votes, cart] = await Promise.all([db.select().from(groupMembers).where(eq(groupMembers.groupId, a.group.id)).orderBy(groupMembers.joinedAt), tally(db, a), viewCart(db, groupOwner(a, { mustBeOpen: false }))]);
  return {
    id: a.group.id, name: a.group.name, status: statusOf(a.group), expiresAt: a.group.expiresAt.toISOString(), isHost: a.member.isHost, memberId: a.member.id, city: a.host.city, hostName: a.host.name,
    budgetPaise: a.group.budgetPaise, votes,
    // Allergies are health information, so each person sees only their own.
    members: members.map((m) => ({
      id: m.id, name: m.name, isHost: m.isHost, hasFoodRules: m.diet !== 'nonveg' || m.allergens.length + m.untrackedAllergens.length > 0, foodRules: m.id === a.member.id ? { diet: m.diet, allergens: [...m.allergens, ...m.untrackedAllergens] } : null,
      subtotalPaise: cart.items.filter((i) => i.memberId === m.id).reduce((s, i) => s + i.lineTotalPaise, 0), itemCount: cart.items.filter((i) => i.memberId === m.id).reduce((s, i) => s + i.quantity, 0),
    })),
    cart: { ...cart, warnings: cart.warnings.filter((w) => !w.startsWith('The catalogue has no data for')) },
  };
}

async function tally(db: Db, a: GroupAccess): Promise<GroupView['votes']> {
  const rows = await db.select({ v: groupVotes, r: restaurants.name, d: dishes.name }).from(groupVotes)
    .leftJoin(restaurants, and(eq(groupVotes.kind, 'restaurant'), eq(groupVotes.key, restaurants.id))).leftJoin(dishes, and(eq(groupVotes.kind, 'dish'), eq(groupVotes.key, dishes.id))).where(eq(groupVotes.groupId, a.group.id));
  return [...Map.groupBy(rows, (x) => `${x.v.kind}:${x.v.key}`).values()].map((g) => ({ kind: g[0]!.v.kind, key: g[0]!.v.key, label: g[0]!.r ?? g[0]!.d ?? g[0]!.v.key, count: g.length, mine: g.some((x) => x.v.memberId === a.member.id) }))
    .sort((x, y) => y.count - x.count || x.label.localeCompare(y.label));
}

/** Adds the member's vote, or takes it back when they voted for the same thing before. */
export async function vote(db: Db, a: GroupAccess, input: z.infer<typeof VoteInput>): Promise<void> {
  groupOwner(a, { mustBeOpen: true });
  const [known] = input.kind === 'restaurant' ? await db.select({ city: restaurants.city }).from(restaurants).where(eq(restaurants.id, input.key))
    : await db.select({ city: restaurants.city }).from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id)).where(eq(dishes.id, input.key));
  if (known?.city !== a.host.city) throw new AppError('NOT_FOUND', 'That is not on a menu in this city.');
  const row = { groupId: a.group.id, memberId: a.member.id, ...input };
  const added = await db.insert(groupVotes).values(row).onConflictDoNothing().returning({ key: groupVotes.key });
  if (!added.length) await db.delete(groupVotes).where(and(eq(groupVotes.groupId, row.groupId), eq(groupVotes.memberId, row.memberId), eq(groupVotes.kind, row.kind), eq(groupVotes.key, row.key)));
  publish(`group:${a.group.id}`, { type: 'group', data: null });
}

export async function setGroupBudget(db: Db, a: GroupAccess, budget: number | null): Promise<void> {
  requireHost(a);
  groupOwner(a, { mustBeOpen: true });
  await db.update(groups).set({ budgetPaise: budget === null ? null : Math.round(budget * 100) }).where(eq(groups.id, a.group.id));
  publish(`group:${a.group.id}`, { type: 'group', data: null });
}

/**
 * Finds kitchens that can feed everybody. Each member's own rules are checked on every dish, but the answer only
 * says how many people a kitchen suits, never who is missing or why.
 */
export async function fitForEveryone(db: Db, a: GroupAccess): Promise<GroupFit> {
  const [members, pool] = await Promise.all([db.select().from(groupMembers).where(eq(groupMembers.groupId, a.group.id)), cityDishes(db, a.host)]);
  const rules = new Map(members.map((m) => [m.id, foodRules(m)]));
  const kitchens = [...Map.groupBy(pool.filter((c) => c.r.isOpen), (c) => c.r.id).values()];
  const list = kitchens.map((menu) => {
    const r = menu[0]!.r;
    const safe = new Map(members.map((m) => [m.id, menu.filter((c) => violationsFor(c.d, rules.get(m.id)!).length === 0)]));
    const cheapest = members.map((m) => Math.min(...safe.get(m.id)!.map((c) => c.d.pricePaise)));
    const fits = cheapest.filter(Number.isFinite).length;
    const everyone = fits === members.length;
    const top = (l: typeof menu, n: number) => { const seen = new Set<string>(); return [...l].sort((x, y) => y.d.rating - x.d.rating || x.d.pricePaise - y.d.pricePaise).filter((c) => { const k = baseName(c.d.name); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, n).map(dishView); };
    const view = {
      id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, travelMinutes: travelMinutes(a.host, r), everyone, fits, cheapestTotalPaise: everyone ? cheapest.reduce((s, p) => s + p, 0) : null,
      mine: top(safe.get(a.member.id)!, 3), safeForAll: top(menu.filter((c) => members.every((m) => safe.get(m.id)!.includes(c))), 3)
    };
    // How much choice the person with the fewest options has. Used for sorting only.
    return { view, breadth: Math.min(...members.map((m) => safe.get(m.id)!.length)) };
  }).filter(({ view: k }) => a.group.budgetPaise === null || k.cheapestTotalPaise === null || k.cheapestTotalPaise <= a.group.budgetPaise);
  list.sort((x, y) => y.view.fits - x.view.fits || Math.min(8, y.breadth) - Math.min(8, x.breadth) || y.view.rating - x.view.rating || x.view.travelMinutes - y.view.travelMinutes);
  // With three people, "2 of 3" would point at someone, so partial fits are listed only when nothing suits everyone.
  const all = list.filter((k) => k.view.everyone);
  return { members: members.length, checkedRestaurants: kitchens.length, restaurants: (all.length ? all : list).slice(0, 5).map((k) => k.view) };
}

function requireHost(a: GroupAccess): void { if (!a.member.isHost) throw new AppError('FORBIDDEN', 'Only the host can do this.'); }

/** Issues a new link; the old one stops working at once. */
export async function rotateInvite(db: Db, a: GroupAccess): Promise<string> {
  requireHost(a);
  groupOwner(a, { mustBeOpen: true });
  const invite = newSecret('inv');
  await db.update(groups).set({ inviteHash: sha256(invite) }).where(eq(groups.id, a.group.id));
  return invite;
}
export async function closeGroup(db: Db, a: GroupAccess): Promise<void> {
  requireHost(a);
  await db.update(groups).set({ status: 'revoked' }).where(and(eq(groups.id, a.group.id), eq(groups.status, 'open')));
  publish(`group:${a.group.id}`, { type: 'group', data: null });
}
export const myGroups = async (db: Db, userId: string) =>
  (await db.select().from(groups).where(and(eq(groups.hostUserId, userId), gt(groups.expiresAt, new Date(Date.now() - 7 * 86_400_000)))).orderBy(sql`${groups.createdAt} desc`)).map((g) => ({ id: g.id, name: g.name, status: statusOf(g), expiresAt: g.expiresAt.toISOString() }));

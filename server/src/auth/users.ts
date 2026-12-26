import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { type City, type Profile } from '../../../shared/types.ts';
import { CITY_CENTRES, distanceKm, MAX_DELIVERY_KM } from '../commerce/geo.ts';
import { normalizeAllergens, normalizeCity, normalizeDiet } from '../commerce/lexicon.ts';
import type { Db } from '../db/client.ts';
import { apiTokens, sessions, users } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { newSecret, sha256 } from './tokens.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const SESSION_DAYS = 30;
const DAY = 86_400_000;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64url')}.${(await scrypt(password, salt, 32, SCRYPT)).toString('base64url')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split('.');
  const expected = Buffer.from(hash ?? '', 'base64url');
  const actual = await scrypt(password, Buffer.from(salt ?? '', 'base64url'), 32, SCRYPT);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
/** Compared against when the email is unknown, so response time does not reveal which emails exist. */
const DUMMY_HASH = hashPassword('not-a-real-password');

const City = z.string().max(60).transform((v, ctx): City => {
  const city = normalizeCity(v);
  if (!city) { ctx.addIssue({ code: 'custom', message: 'Twiggy delivers in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune.' }); return z.NEVER; }
  return city;
});
const DietInput = z.string().max(30).transform((v, ctx) => {
  const diet = normalizeDiet(v);
  if (!diet) { ctx.addIssue({ code: 'custom', message: 'diet must be one of: veg, jain, eggetarian, nonveg.' }); return z.NEVER; }
  return diet;
});
const AllergenList = z.array(z.string().max(40)).max(20);
const Rupees = z.number().finite().positive().max(1_000_000);

export const SignupInput = z.object({ name: z.string().trim().min(1).max(80), email: z.email().max(200).transform((e) => e.toLowerCase()), password: z.string().min(8, 'Use at least 8 characters.').max(200) });
export const LoginInput = z.object({ email: z.string().max(200).transform((e) => e.trim().toLowerCase()), password: z.string().max(200) });
export const EvalTokenInput = z.object({ diet: DietInput, allergens: AllergenList.default([]), city: City, budget: Rupees.nullish() });
export const ProfileInput = z.object({
  name: z.string().trim().min(1).max(80), diet: DietInput, allergens: AllergenList, address: z.string().trim().min(3).max(300), city: City,
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), budget: Rupees.nullable(), learning: z.boolean(),
}).partial();

type UserRow = typeof users.$inferSelect;
export const toProfile = (u: UserRow): Profile => ({
  id: u.id, kind: u.kind, email: u.email, name: u.name, diet: u.diet, allergens: u.allergens, untrackedAllergens: u.untrackedAllergens, address: u.address, city: u.city, lat: u.lat, lng: u.lng, defaultBudgetPaise: u.defaultBudgetPaise, onboarded: u.onboarded, learning: u.learning,
});

const homeIn = (city: City) => { const c = CITY_CENTRES[city]; return { city, address: c.area, lat: c.lat, lng: c.lng }; };

export async function signup(db: Db, input: z.infer<typeof SignupInput>): Promise<Profile> {
  const passwordHash = await hashPassword(input.password);
  const [row] = await db.insert(users).values({ kind: 'member', email: input.email, name: input.name, passwordHash, ...homeIn('Bengaluru') }).onConflictDoNothing().returning();
  if (!row) throw new AppError('CONFLICT', 'An account with this email already exists. Log in instead.');
  return toProfile(row);
}

export async function login(db: Db, input: z.infer<typeof LoginInput>): Promise<Profile> {
  const [row] = await db.select().from(users).where(eq(users.email, input.email));
  const ok = await verifyPassword(input.password, row?.passwordHash ?? (await DUMMY_HASH));
  if (!row?.passwordHash || !ok) throw new AppError('UNAUTHORIZED', 'Email or password is incorrect.');
  return toProfile(row);
}

export async function createGuest(db: Db): Promise<Profile> {
  const [row] = await db.insert(users).values({ kind: 'guest', name: 'Guest', ...homeIn('Bengaluru') }).returning();
  return toProfile(row!);
}

export async function createSession(db: Db, userId: string): Promise<string> {
  const token = newSecret('ses');
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt: new Date(Date.now() + SESSION_DAYS * DAY) });
  return token;
}
export async function userForSession(db: Db, token: string): Promise<Profile | null> {
  const [row] = await db.select({ u: users }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
  return row ? toProfile(row.u) : null;
}
export const endSession = async (db: Db, token: string): Promise<void> => { await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token))); };

export async function updateProfile(db: Db, current: Profile, input: z.infer<typeof ProfileInput>): Promise<Profile> {
  const set: Partial<typeof users.$inferInsert> = { onboarded: true };
  if (input.name !== undefined) set.name = input.name;
  if (input.diet !== undefined) set.diet = input.diet;
  if (input.learning !== undefined) set.learning = input.learning;
  if (input.budget !== undefined) set.defaultBudgetPaise = input.budget === null ? null : Math.round(input.budget * 100);
  if (input.allergens !== undefined) { const a = normalizeAllergens(input.allergens); set.allergens = a.tracked; set.untrackedAllergens = a.untracked; }
  const city = (input.city ?? current.city) as City;
  if (input.city !== undefined && input.city !== current.city) Object.assign(set, homeIn(input.city));
  if (input.address !== undefined) set.address = input.address;
  if (input.lat !== undefined && input.lng !== undefined) {
    if (distanceKm({ lat: input.lat, lng: input.lng }, CITY_CENTRES[city]) > MAX_DELIVERY_KM) throw new AppError('VALIDATION_ERROR', `That location is outside our ${city} delivery area.`);
    set.lat = input.lat; set.lng = input.lng;
  }
  const [row] = await db.update(users).set(set).where(eq(users.id, current.id)).returning();
  return toProfile(row!);
}

export async function issueToken(db: Db, userId: string, opts: { label: string; kind: 'user' | 'eval' | 'agent'; ttlMs?: number }): Promise<{ token: string; id: string }> {
  const token = newSecret('twg');
  const [row] = await db.insert(apiTokens).values({ userId, tokenHash: sha256(token), hint: `${token.slice(0, 8)}…${token.slice(-4)}`, label: opts.label, kind: opts.kind, expiresAt: opts.ttlMs ? new Date(Date.now() + opts.ttlMs) : null }).returning({ id: apiTokens.id });
  return { token, id: row!.id };
}
export async function userForToken(db: Db, token: string): Promise<{ profile: Profile; tokenId: string } | null> {
  const [row] = await db.select({ u: users, t: apiTokens }).from(apiTokens).innerJoin(users, eq(apiTokens.userId, users.id))
    .where(and(eq(apiTokens.tokenHash, sha256(token)), isNull(apiTokens.revokedAt), or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date()))));
  if (!row) return null;
  if (row.t.kind !== 'agent' && Date.now() - (row.t.lastUsedAt?.getTime() ?? 0) > 60_000) await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.t.id));
  return { profile: toProfile(row.u), tokenId: row.t.id };
}
export const listTokens = (db: Db, userId: string) => db.select({ id: apiTokens.id, label: apiTokens.label, hint: apiTokens.hint, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt }).from(apiTokens)
  .where(and(eq(apiTokens.userId, userId), eq(apiTokens.kind, 'user'), isNull(apiTokens.revokedAt))).orderBy(desc(apiTokens.createdAt));
export async function revokeToken(db: Db, userId: string, id: string): Promise<void> {
  const hit = await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt))).returning({ id: apiTokens.id });
  if (!hit.length) throw new AppError('NOT_FOUND', 'Token not found.');
}

/** Contract endpoint: every call creates a brand-new isolated user and returns only its token. */
export async function createEvalToken(db: Db, input: z.infer<typeof EvalTokenInput>): Promise<{ token: string }> {
  const a = normalizeAllergens(input.allergens);
  const [row] = await db.insert(users).values({
    kind: 'eval', name: 'Evaluation user', diet: input.diet, allergens: a.tracked, untrackedAllergens: a.untracked, defaultBudgetPaise: input.budget ? Math.round(input.budget * 100) : null, onboarded: true, ...homeIn(input.city),
  }).returning({ id: users.id });
  const { token } = await issueToken(db, row!.id, { label: 'Evaluation', kind: 'eval', ttlMs: 45 * DAY });
  return { token };
}

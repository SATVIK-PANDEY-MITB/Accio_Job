import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { HIGH_VALUE_PAISE, type BudgetStatus, type CartConstraints, type CartView, type CheckView, type MealLine, type Profile } from '../../../shared/types.ts';
import type { Db } from '../db/client.ts';
import { cartItems, carts, dishes, groupMembers, restaurants } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { publish } from '../events.ts';
import { travelMinutes } from './geo.ts';
import { assertAllowed, assertQuantity, DIET_WORDS, foodRules, rs, untrackedWarning, violationsFor, type FoodRules, type Violation } from './guardrails.ts';

/** Whose cart: the user's own, or a group cart acted on by one member. */
export type CartOwner = { kind: 'personal'; profile: Profile } | { kind: 'group'; groupId: string; memberId: string; isHost: boolean; host: Profile; budgetPaise: number | null };
export const payer = (o: CartOwner): Profile => (o.kind === 'personal' ? o.profile : o.host);
const topicOf = (o: CartOwner) => (o.kind === 'personal' ? `user:${o.profile.id}` : `group:${o.groupId}`);

type CartRow = typeof carts.$inferSelect;
export interface CartSnapshot { cart: CartRow; view: CartView; violations: Violation[]; outOfArea: boolean }

async function cartRow(tx: Db, owner: CartOwner, lock: boolean): Promise<CartRow> {
  const match = owner.kind === 'personal' ? eq(carts.userId, owner.profile.id) : eq(carts.groupId, owner.groupId);
  const find = () => { const q = tx.select().from(carts).where(match); return lock ? q.for('update') : q; };
  const [found] = await find();
  if (found) return found;
  await tx.insert(carts).values(owner.kind === 'personal' ? { userId: owner.profile.id } : { groupId: owner.groupId }).onConflictDoNothing();
  const [created] = await find();
  if (!created) throw new AppError('INTERNAL_ERROR', 'Could not open the cart.');
  return created;
}

/** Reads the cart with live prices and re-checks every line against the rules of whoever will eat it. */
export async function snapshot(tx: Db, owner: CartOwner, lock = false): Promise<CartSnapshot> {
  const cart = await cartRow(tx, owner, lock);
  const buyer = payer(owner);
  const rows = await tx.select({ i: cartItems, d: dishes, r: restaurants, m: groupMembers }).from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id)).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id)).leftJoin(groupMembers, eq(cartItems.memberId, groupMembers.id))
    .where(eq(cartItems.cartId, cart.id)).orderBy(asc(cartItems.createdAt), asc(cartItems.id));
  const violations: Violation[] = [];
  const warnings = new Set<string>();
  const items = rows.map(({ i, d, m }) => {
    const rules = m ? foodRules(m) : foodRules(buyer, cart.constraints);
    violations.push(...violationsFor(d, rules));
    untrackedWarning(rules).forEach((w) => warnings.add(w));
    return { itemId: i.id, dishId: d.id, name: d.name, vegType: d.vegType, jainFriendly: d.jainFriendly, spiceLevel: d.spiceLevel, allergens: d.allergens, quantity: i.quantity, unitPricePaise: d.pricePaise, lineTotalPaise: d.pricePaise * i.quantity, memberId: m?.id ?? null, memberName: m?.name ?? null };
  });
  const r = rows[0]?.r;
  const totalPaise = items.reduce((s, i) => s + i.lineTotalPaise, 0);
  const budget = budgetStatus(owner, cart.constraints, totalPaise);
  violations.forEach((v) => warnings.add(v.message));
  if (r && !r.isOpen) warnings.add(`${r.name} is closed right now.`);
  return {
    cart, violations, outOfArea: !!r && r.city !== buyer.city,
    view: {
      id: cart.id, version: cart.version, restaurant: r ? { id: r.id, name: r.name, cuisine: r.cuisine, isOpen: r.isOpen } : null, items, itemCount: items.reduce((s, i) => s + i.quantity, 0), totalPaise,
      // Dishes cook in parallel, so the slowest one sets the prep time.
      etaMinutes: r ? travelMinutes(buyer, r) + Math.max(...rows.map((x) => x.d.prepMinutes)) : null, budget, warnings: [...warnings], canUndo: owner.kind === 'personal' && cart.previous !== null,
    },
  };
}

function budgetStatus(owner: CartOwner, c: CartConstraints, total: number): BudgetStatus {
  const fromOrder = (owner.kind === 'group' ? owner.budgetPaise : c.maxTotalPaise) ?? null;
  // A profile budget is personal, so it is not applied to a group's combined total.
  const limit = fromOrder ?? (owner.kind === 'personal' ? owner.profile.defaultBudgetPaise : null);
  return { limitPaise: limit, source: fromOrder !== null ? 'order' : limit !== null ? 'profile' : null, exceeded: limit !== null && total > limit, overByPaise: limit !== null ? Math.max(0, total - limit) : 0 };
}

/** A limit the user stated for this order is hard. A profile budget is a default and needs a second approval instead. */
export function assertOrderLimit(view: CartView): void {
  if (view.budget.source === 'order' && view.budget.exceeded) {
    throw new AppError('BUDGET_EXCEEDED', `That would come to ${rs(view.totalPaise)}, which is ${rs(view.budget.overByPaise)} over the ${rs(view.budget.limitPaise ?? 0)} limit for this order.`, { total: view.totalPaise / 100, limit: (view.budget.limitPaise ?? 0) / 100, over_by: view.budget.overByPaise / 100 });
  }
}

const memberOf = (o: CartOwner) => (o.kind === 'group' ? o.memberId : null);

/** Runs one cart change atomically, bumps the version (which voids confirmations) and notifies listeners. */
async function mutate(db: Db, owner: CartOwner, change: (tx: Db, snap: CartSnapshot) => Promise<void>, opts: { enforceLimit?: boolean; undo?: boolean } = {}): Promise<CartView> {
  const view = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const before = await snapshot(tx, owner, true);
    await change(tx, before);
    const [left] = await tx.select({ dishId: cartItems.dishId, restaurantId: dishes.restaurantId }).from(cartItems).innerJoin(dishes, eq(cartItems.dishId, dishes.id)).innerJoin(carts, eq(cartItems.cartId, carts.id))
      .where(owner.kind === 'personal' ? eq(carts.userId, owner.profile.id) : eq(carts.groupId, owner.groupId)).limit(1);
    await tx.update(carts).set({ version: sql`${carts.version} + 1`, updatedAt: new Date(), restaurantId: left?.restaurantId ?? null, ...(left ? {} : { constraints: {} }), ...(owner.kind === 'personal' ? { previous: opts.undo ? null : mealLines(before.view) } : {}) })
      .where(owner.kind === 'personal' ? eq(carts.userId, owner.profile.id) : eq(carts.groupId, owner.groupId));
    const after = (await snapshot(tx, owner)).view;
    if (opts.enforceLimit) assertOrderLimit(after);
    return after;
  });
  publish(topicOf(owner), { type: 'cart', data: view });
  return view;
}

export const mealLines = (view: CartView): MealLine[] => view.items.map((i) => ({ dishId: i.dishId, quantity: i.quantity }));

/**
 * Sets the whole personal cart in one step: applying a what-if, restoring a saved meal, reordering and undo.
 * Every dish goes through the same checks as a single add. `expectedVersion` refuses the change when the cart
 * has moved on since the user looked at the proposal.
 */
export async function replaceCart(db: Db, owner: CartOwner, lines: MealLine[], opts: { expectedVersion?: number; limits?: AddItem['limits']; undo?: boolean } = {}): Promise<CartView> {
  if (owner.kind !== 'personal') throw new AppError('FORBIDDEN', 'A group cart is changed one dish at a time.');
  const wanted = new Map<string, number>();
  for (const l of lines) { assertQuantity(l.quantity); wanted.set(l.dishId, (wanted.get(l.dishId) ?? 0) + l.quantity); }
  wanted.forEach(assertQuantity);
  return mutate(db, owner, async (tx, { cart }) => {
    if (opts.expectedVersion !== undefined && opts.expectedVersion !== cart.version) throw new AppError('CONFLICT', 'Your cart changed since this was worked out. Look at the options again.', { version: cart.version });
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    if (!wanted.size) return;
    const rows = await tx.select({ d: dishes, r: restaurants }).from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id)).where(inArray(dishes.id, [...wanted.keys()]));
    const missing = [...wanted.keys()].find((id) => !rows.some((x) => x.d.id === id));
    if (missing) throw new AppError('NOT_FOUND', `Dish ${missing} does not exist.`, { dish_id: missing });
    const kitchen = rows[0]!.r;
    if (rows.some((x) => x.r.id !== kitchen.id)) throw new AppError('CART_RESTAURANT_CONFLICT', 'An order can come from one restaurant only.');
    if (!kitchen.isOpen) throw new AppError('RESTAURANT_CLOSED', `${kitchen.name} is closed and is not taking orders.`, { restaurant_id: kitchen.id });
    if (kitchen.city !== owner.profile.city) throw new AppError('OUT_OF_DELIVERY_AREA', `${kitchen.name} is in ${kitchen.city} and cannot deliver to ${owner.profile.city}.`, { restaurant_id: kitchen.id });
    const constraints = nextConstraints(cart.constraints, opts.limits);
    const rules = foodRules(owner.profile, constraints);
    rows.forEach((x) => assertAllowed(x.d, rules));
    const now = Date.now();
    await tx.insert(cartItems).values([...wanted].map(([dishId, quantity], i) => ({ cartId: cart.id, dishId, quantity, createdAt: new Date(now + i) })));
    await tx.update(carts).set({ constraints }).where(eq(carts.id, cart.id));
  }, { enforceLimit: true, undo: opts.undo });
}

/** Takes back the latest change to a personal cart. Runs every check again, so it can never bring back a dish that is no longer allowed. */
export async function undoCart(db: Db, owner: CartOwner): Promise<CartView> {
  const { cart } = await snapshot(db, owner);
  if (owner.kind !== 'personal' || !cart.previous) throw new AppError('CONFLICT', 'There is nothing to undo.');
  return replaceCart(db, owner, cart.previous, { expectedVersion: cart.version, undo: true });
}

/** The rules behind a preview, each with what was actually compared. Only called after they passed. */
export function checksFor(owner: CartOwner, s: CartSnapshot): CheckView[] {
  const { view } = s;
  const buyer = payer(owner);
  const rules = foodRules(buyer, s.cart.constraints);
  const blocked = [...rules.allergens, ...rules.untracked].map((a) => a.replace('_', ' '));
  const n = `${view.items.length} ${view.items.length === 1 ? 'dish' : 'dishes'}`;
  const group = owner.kind === 'group';
  return [
    { key: 'open', label: 'Kitchen is open', status: 'pass', detail: `${view.restaurant?.name ?? ''} is taking orders` },
    { key: 'area', label: 'Delivers to you', status: 'pass', detail: `${buyer.city}, about ${view.etaMinutes} minutes` },
    { key: 'diet', label: group ? 'Fits each person’s diet' : 'Fits your diet', status: 'pass', detail: group ? `${n} checked against the person who chose each one` : `${n} checked against ${DIET_WORDS[rules.diet]}` },
    group ? { key: 'allergens', label: 'Allergies checked', status: 'pass', detail: 'Each dish checked against its own eater' }
      : rules.untracked.length ? { key: 'allergens', label: 'Check with the kitchen', status: 'attention', detail: `The menu data does not list ${rules.untracked.join(', ')}` }
        : { key: 'allergens', label: 'Allergies checked', status: 'pass', detail: blocked.length ? `None of the dishes list ${blocked.join(', ')}` : 'You have no allergies set' },
    view.budget.limitPaise === null ? { key: 'budget', label: 'No budget set', status: 'pass', detail: `Total is ${rs(view.totalPaise)}` }
      : { key: 'budget', label: view.budget.exceeded ? 'Over your usual budget' : 'Within budget', status: view.budget.exceeded ? 'attention' : 'pass', detail: `${rs(view.totalPaise)} of ${rs(view.budget.limitPaise)}` },
    ...(view.totalPaise > HIGH_VALUE_PAISE ? [{ key: 'high_value' as const, label: 'Large order', status: 'attention' as const, detail: `Above ${rs(HIGH_VALUE_PAISE)}, so you will be asked twice` }] : []),
  ];
}

export interface AddItem {
  dishId: string;
  /** Defaults to 1, or to the replaced line's quantity. */
  quantity?: number;
  replaceCart?: boolean;
  /** Swap: removes this dish in the same transaction. */
  replaceDishId?: string;
  /** Limits for this order. `maxTotalPaise: null` lifts an earlier one. */
  limits?: { diet?: CartConstraints['diet']; allergens?: string[]; maxTotalPaise?: number | null };
}

export async function addToCart(db: Db, owner: CartOwner, item: AddItem): Promise<CartView> {
  if (item.quantity !== undefined) assertQuantity(item.quantity);
  return mutate(db, owner, async (tx, before) => {
    const { cart } = before;
    let view = before.view;
    let quantity = item.quantity ?? 1;
    if (item.replaceDishId) {
      const old = view.items.find((i) => i.dishId === item.replaceDishId && i.memberId === memberOf(owner));
      if (!old) throw new AppError('NOT_FOUND', `Dish ${item.replaceDishId} is not in the cart.`, { dish_id: item.replaceDishId });
      quantity = item.quantity ?? old.quantity;
      await tx.delete(cartItems).where(eq(cartItems.id, old.itemId));
      view = (await snapshot(tx, owner)).view;
    }
    const [row] = await tx.select({ d: dishes, r: restaurants }).from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id)).where(eq(dishes.id, item.dishId));
    if (!row) throw new AppError('NOT_FOUND', `Dish ${item.dishId} does not exist.`, { dish_id: item.dishId });
    const { d, r } = row;
    if (!r.isOpen) throw new AppError('RESTAURANT_CLOSED', `${r.name} is closed and is not taking orders.`, { restaurant_id: r.id });
    if (r.city !== payer(owner).city) throw new AppError('OUT_OF_DELIVERY_AREA', `${r.name} is in ${r.city} and cannot deliver to ${payer(owner).city}.`, { restaurant_id: r.id });

    const constraints = nextConstraints(cart.constraints, item.limits);
    assertAllowed(d, await rulesFor(tx, owner, constraints));

    if (view.restaurant && view.restaurant.id !== r.id) {
      const othersHaveItems = view.items.some((i) => i.memberId !== memberOf(owner));
      if (!item.replaceCart || othersHaveItems) {
        throw new AppError('CART_RESTAURANT_CONFLICT', `The cart already has items from ${view.restaurant.name}. An order can come from one restaurant only.${othersHaveItems ? '' : ' Set replace_cart to start over with this dish.'}`, { current_restaurant_id: view.restaurant.id, new_restaurant_id: r.id });
      }
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    }
    const existing = view.restaurant?.id === r.id ? view.items.find((i) => i.dishId === d.id && i.memberId === memberOf(owner)) : undefined;
    assertQuantity((existing?.quantity ?? 0) + quantity);
    await tx.insert(cartItems).values({ cartId: cart.id, dishId: d.id, memberId: memberOf(owner), quantity })
      .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId, cartItems.memberId], set: { quantity: sql`${cartItems.quantity} + excluded.quantity` } });
    if (owner.kind === 'personal') await tx.update(carts).set({ constraints }).where(eq(carts.id, cart.id));
  }, { enforceLimit: true });
}

function nextConstraints(current: CartConstraints, limits: AddItem['limits']): CartConstraints {
  if (!limits) return current;
  const next: CartConstraints = { ...current };
  if (limits.diet) next.diet = limits.diet;
  if (limits.allergens) next.allergens = limits.allergens;
  if (limits.maxTotalPaise === null) delete next.maxTotalPaise; else if (limits.maxTotalPaise !== undefined) next.maxTotalPaise = limits.maxTotalPaise;
  return next;
}

async function rulesFor(tx: Db, owner: CartOwner, constraints: CartConstraints): Promise<FoodRules> {
  if (owner.kind === 'personal') return foodRules(owner.profile, constraints);
  const [m] = await tx.select().from(groupMembers).where(and(eq(groupMembers.id, owner.memberId), eq(groupMembers.groupId, owner.groupId)));
  if (!m) throw new AppError('FORBIDDEN', 'You are not a member of this group.');
  return foodRules(m);
}

/** Sets an exact quantity; zero removes the dish. Group members can only touch their own lines. */
export async function setQuantity(db: Db, owner: CartOwner, dishId: string, quantity: number, limits?: AddItem['limits']): Promise<CartView> {
  if (quantity !== 0) assertQuantity(quantity);
  return mutate(db, owner, async (tx, { cart, view }) => {
    const line = view.items.find((i) => i.dishId === dishId && i.memberId === memberOf(owner));
    if (!line) throw new AppError('NOT_FOUND', `Dish ${dishId} is not in the cart.`, { dish_id: dishId });
    const mine = and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId), owner.kind === 'group' ? eq(cartItems.memberId, owner.memberId) : isNull(cartItems.memberId));
    if (quantity === 0) { await tx.delete(cartItems).where(mine); return; }
    const constraints = nextConstraints(cart.constraints, limits);
    assertAllowed({ ...line, id: line.dishId }, await rulesFor(tx, owner, constraints));
    await tx.update(cartItems).set({ quantity }).where(mine);
    if (owner.kind === 'personal') await tx.update(carts).set({ constraints }).where(eq(carts.id, cart.id));
  }, { enforceLimit: quantity > 0 });
}

export const clearCart = (db: Db, owner: CartOwner): Promise<CartView> => mutate(db, owner, async (tx, { cart }) => {
  if (owner.kind === 'group' && !owner.isHost) throw new AppError('FORBIDDEN', 'Only the host can clear the group cart.');
  await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
});

export const viewCart = async (db: Db, owner: CartOwner): Promise<CartView> => (await snapshot(db, owner)).view;

/** Why an order needs a second, separate approval. Empty means one approval is enough. */
export function secondConfirmationReasons(view: CartView): string[] {
  const reasons: string[] = [];
  if (view.totalPaise > HIGH_VALUE_PAISE) reasons.push(`The total of ${rs(view.totalPaise)} is above ${rs(HIGH_VALUE_PAISE)}.`);
  if (view.budget.source === 'profile' && view.budget.exceeded) reasons.push(`The total is ${rs(view.budget.overByPaise)} over your usual budget of ${rs(view.budget.limitPaise ?? 0)}.`);
  return reasons;
}

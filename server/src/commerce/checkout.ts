import { and, eq, isNull } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import type { OrderView, PreviewView } from '../../../shared/types.ts';
import { newSecret, sha256 } from '../auth/tokens.ts';
import type { Db } from '../db/client.ts';
import { cartItems, carts, confirmations, groups, orderEvents, orderItems, orders } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { publish } from '../events.ts';
import { assertOrderLimit, checksFor, payer, secondConfirmationReasons, snapshot, type CartOwner, type CartSnapshot } from './cart.ts';
import { getOrder, watchOrders } from './orders.ts';

/** Hash of everything the user approved. Any difference at checkout makes the confirmation stale. */
function fingerprint(owner: CartOwner, s: CartSnapshot): string {
  const p = payer(owner);
  return sha256(JSON.stringify({
    user: p.id, cart: s.cart.id, version: s.cart.version, total: s.view.totalPaise, limits: s.cart.constraints,
    items: s.view.items.map((i) => [i.dishId, i.quantity, i.unitPricePaise, i.memberId]),
    profile: [p.diet, p.allergens, p.untrackedAllergens, p.defaultBudgetPaise, p.address, p.city, p.lat, p.lng],
  }));
}

/** Every checkout rule in one place; runs at preview and again inside the ordering transaction. */
function assertOrderable(owner: CartOwner, s: CartSnapshot): void {
  if (owner.kind === 'group' && !owner.isHost) throw new AppError('FORBIDDEN', 'Only the host can check out a group order.');
  const { view, violations } = s;
  if (!view.restaurant || view.items.length === 0) throw new AppError('CART_EMPTY', 'The cart is empty. Add a dish first.');
  if (!view.restaurant.isOpen) throw new AppError('RESTAURANT_CLOSED', `${view.restaurant.name} is closed and is not taking orders.`, { restaurant_id: view.restaurant.id });
  if (s.outOfArea) throw new AppError('OUT_OF_DELIVERY_AREA', `${view.restaurant.name} does not deliver to ${payer(owner).city}. Clear the cart to order from your city.`);
  const [first] = violations;
  if (first) throw new AppError(first.code, `${violations.map((v) => v.message).join(' ')} Remove it to continue.`, { dish_ids: violations.map((v) => v.dishId) });
  assertOrderLimit(view);
}

export async function previewOrder(db: Db, owner: CartOwner, ttlSeconds: number): Promise<PreviewView> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const s = await snapshot(tx, owner, true);
    assertOrderable(owner, s);
    const confirmationId = newSecret('cnf');
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await tx.insert(confirmations).values({ tokenHash: sha256(confirmationId), userId: payer(owner).id, cartId: s.cart.id, fingerprint: fingerprint(owner, s), totalPaise: s.view.totalPaise, expiresAt });
    const reasons = secondConfirmationReasons(s.view);
    return { confirmationId, expiresAt: expiresAt.toISOString(), cart: s.view, address: payer(owner).address, requiresSecondConfirmation: reasons.length > 0, secondConfirmationReasons: reasons, checks: checksFor(owner, s) };
  });
}

export type PlaceResult = { placed: true; order: OrderView } | { placed: false; secondConfirmationId: string; reasons: string[]; totalPaise: number; expiresAt: string };

/**
 * Turns an approved preview into exactly one order.
 * The confirmation row and cart row are locked, so concurrent calls queue and all but the first fail.
 */
export async function placeOrder(db: Db, owner: CartOwner, confirmationId: string | undefined, secondConfirmationId?: string): Promise<PlaceResult> {
  if (!confirmationId) throw new AppError('CONFIRMATION_REQUIRED', 'A confirmation_id from preview_order is required. Show the preview to the user and get their approval first.');
  const buyer = payer(owner);
  const hash = sha256(confirmationId);
  const result = await db.transaction(async (raw): Promise<PlaceResult | { orderId: string }> => {
    const tx = raw as unknown as Db;
    const [c] = await tx.select().from(confirmations).where(eq(confirmations.tokenHash, hash)).for('update');
    // Same answer for "unknown" and "someone else's", so ids cannot be probed.
    if (!c || c.userId !== buyer.id) throw new AppError('CONFIRMATION_INVALID', 'This confirmation is not valid. Preview the order again.');
    if (c.consumedAt) throw new AppError('CONFIRMATION_USED', 'This confirmation was already used.', { order_id: c.orderId });
    if (c.expiresAt.getTime() <= Date.now()) throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation has expired. Preview the order again.');

    const s = await snapshot(tx, owner, true);
    if (s.cart.id !== c.cartId) throw new AppError('CONFIRMATION_INVALID', 'This confirmation belongs to a different cart.');
    if (fingerprint(owner, s) !== c.fingerprint) throw new AppError('CONFIRMATION_STALE', 'The cart, prices or your profile changed after the preview. Preview the order again.');
    assertOrderable(owner, s);

    const reasons = secondConfirmationReasons(s.view);
    if (reasons.length && (!secondConfirmationId || !c.secondHash || sha256(secondConfirmationId) !== c.secondHash)) {
      if (secondConfirmationId) throw new AppError('CONFIRMATION_INVALID', 'The second confirmation is not valid for this order.');
      const second = newSecret('cnf2');
      await tx.update(confirmations).set({ secondHash: sha256(second) }).where(eq(confirmations.tokenHash, hash));
      return { placed: false, secondConfirmationId: second, reasons, totalPaise: s.view.totalPaise, expiresAt: c.expiresAt.toISOString() };
    }

    const orderId = `TG-${randomBytes(5).toString('hex').toUpperCase()}`;
    const now = new Date();
    const used = await tx.update(confirmations).set({ consumedAt: now, orderId }).where(and(eq(confirmations.tokenHash, hash), isNull(confirmations.consumedAt))).returning({ h: confirmations.tokenHash });
    if (used.length !== 1) throw new AppError('CONFIRMATION_USED', 'This confirmation was already used.');
    await tx.insert(orders).values({ id: orderId, userId: buyer.id, restaurantId: s.view.restaurant!.id, groupId: owner.kind === 'group' ? owner.groupId : null, confirmationHash: hash, status: 'PLACED', totalPaise: s.view.totalPaise, address: buyer.address, etaMinutes: s.view.etaMinutes ?? 0, placedAt: now });
    await tx.insert(orderItems).values(s.view.items.map((i) => ({ orderId, dishId: i.dishId, name: i.name, unitPricePaise: i.unitPricePaise, quantity: i.quantity, memberName: i.memberName })));
    await tx.insert(orderEvents).values({ orderId, status: 'PLACED', at: now });
    await tx.delete(cartItems).where(eq(cartItems.cartId, s.cart.id));
    await tx.update(carts).set({ version: s.cart.version + 1, constraints: {}, previous: null, restaurantId: null, updatedAt: now }).where(eq(carts.id, s.cart.id));
    if (owner.kind === 'group') await tx.update(groups).set({ status: 'ordered' }).where(eq(groups.id, owner.groupId));
    return { orderId };
  });
  if (!('orderId' in result)) return result;
  watchOrders();
  const order = await getOrder(db, buyer.id, result.orderId);
  publish(`user:${buyer.id}`, { type: 'order', data: order });
  const emptied = (await snapshot(db, owner)).view;
  publish(owner.kind === 'personal' ? `user:${buyer.id}` : `group:${owner.groupId}`, { type: owner.kind === 'personal' ? 'cart' : 'group', data: emptied });
  return { placed: true, order };
}

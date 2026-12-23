import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { ORDER_STAGES, type MemoryView, type OrderStatus, type OrderView } from '../../../shared/types.ts';
import type { Db } from '../db/client.ts';
import { memories, orderEvents, orderFeedback, orderItems, orders, restaurants, users } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { publish } from '../events.ts';

const CANCELLABLE: OrderStatus[] = ['PLACED', 'ACCEPTED'];

async function hydrate(db: Db, rows: { o: typeof orders.$inferSelect; r: typeof restaurants.$inferSelect }[]): Promise<OrderView[]> {
  if (!rows.length) return [];
  const ids = rows.map((x) => x.o.id);
  const [items, events, feedback] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, ids)),
    db.select().from(orderEvents).where(inArray(orderEvents.orderId, ids)),
    db.select().from(orderFeedback).where(inArray(orderFeedback.orderId, ids)),
  ]);
  return rows.map(({ o, r }) => {
    const times = new Map(events.filter((e) => e.orderId === o.id).map((e) => [e.status, e.at.toISOString()]));
    const stages: OrderStatus[] = o.status === 'CANCELLED' ? [...ORDER_STAGES.filter((s) => times.has(s)), 'CANCELLED'] : [...ORDER_STAGES];
    return {
      id: o.id, status: o.status, restaurantId: r.id, restaurantName: r.name, cuisine: r.cuisine, totalPaise: o.totalPaise, address: o.address, etaMinutes: o.etaMinutes, placedAt: o.placedAt.toISOString(),
      cancellable: CANCELLABLE.includes(o.status), groupId: o.groupId,
      items: items.filter((i) => i.orderId === o.id).map((i) => ({ dishId: i.dishId, name: i.name, unitPricePaise: i.unitPricePaise, quantity: i.quantity, memberName: i.memberName })),
      timeline: stages.map((status) => ({ status, at: times.get(status) ?? null })),
      feedback: feedback.filter((f) => f.orderId === o.id).map((f) => ({ rating: f.rating, comment: f.comment }))[0] ?? null,
    };
  });
}

const base = (db: Db) => db.select({ o: orders, r: restaurants }).from(orders).innerJoin(restaurants, eq(orders.restaurantId, restaurants.id)).$dynamic();

export async function listOrders(db: Db, userId: string, limit = 50): Promise<OrderView[]> {
  return hydrate(db, await base(db).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(limit));
}

/** Omit the id to get the latest order. Another user's order looks the same as one that does not exist. */
export async function getOrder(db: Db, userId: string, orderId?: string): Promise<OrderView> {
  const [order] = await hydrate(db, await base(db).where(and(eq(orders.userId, userId), ...(orderId ? [eq(orders.id, orderId)] : []))).orderBy(desc(orders.placedAt)).limit(1));
  if (!order) throw new AppError('NOT_FOUND', orderId ? `Order ${orderId} was not found.` : 'You have no orders yet.');
  return order;
}

/** Stores the user's own rating. It is never mixed into the catalogue's ratings. */
export async function rateOrder(db: Db, userId: string, orderId: string, input: { rating: number; comment?: string }): Promise<OrderView> {
  const order = await getOrder(db, userId, orderId);
  if (order.status !== 'DELIVERED') throw new AppError('CONFLICT', 'You can rate an order once it has been delivered.');
  const values = { rating: input.rating, comment: input.comment?.trim() || null };
  await db.insert(orderFeedback).values({ orderId, ...values }).onConflictDoUpdate({ target: orderFeedback.orderId, set: values });
  return getOrder(db, userId, orderId);
}

export async function cancelOrder(db: Db, userId: string, orderId: string): Promise<OrderView> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const [o] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, userId))).for('update');
    if (!o) throw new AppError('NOT_FOUND', `Order ${orderId} was not found.`);
    if (!CANCELLABLE.includes(o.status)) throw new AppError('ORDER_NOT_CANCELLABLE', o.status === 'CANCELLED' ? 'This order is already cancelled.' : `This order is ${o.status.toLowerCase().replaceAll('_', ' ')} and can no longer be cancelled.`, { status: o.status });
    await tx.update(orders).set({ status: 'CANCELLED' }).where(eq(orders.id, orderId));
    await tx.insert(orderEvents).values({ orderId, status: 'CANCELLED', at: new Date() });
  });
  const order = await getOrder(db, userId, orderId);
  publish(`user:${userId}`, { type: 'order', data: order });
  return order;
}

let watching = true;
/** Called when an order is placed. With nothing to move, the simulator leaves the database alone so a serverless one can sleep. */
export const watchOrders = (): void => { watching = true; };

/**
 * Moves every active order to the stage its age calls for.
 * Progress depends only on `placed_at`, so orders catch up correctly after a restart or a sleeping host.
 */
export async function advanceOrders(db: Db, stageSeconds: readonly number[], now = new Date()): Promise<number> {
  // Reset before reading, so an order placed meanwhile is never missed.
  watching = false;
  const active = await db.select().from(orders).where(notInArray(orders.status, ['DELIVERED', 'CANCELLED']));
  if (active.length) watching = true;
  let moved = 0;
  for (const o of active) {
    const age = (now.getTime() - o.placedAt.getTime()) / 1000;
    const target = stageSeconds.filter((s) => age >= s).length;
    const current = ORDER_STAGES.indexOf(o.status as (typeof ORDER_STAGES)[number]);
    if (target <= current) continue;
    const changed = await db.transaction(async (raw) => {
      const tx = raw as unknown as Db;
      // Only advance from the status we read, so a cancellation that lands first wins.
      const hit = await tx.update(orders).set({ status: ORDER_STAGES[target]! }).where(and(eq(orders.id, o.id), eq(orders.status, o.status))).returning({ id: orders.id });
      if (!hit.length) return false;
      await tx.insert(orderEvents).values(ORDER_STAGES.slice(current + 1, target + 1).map((status, i) => ({ orderId: o.id, status, at: new Date(o.placedAt.getTime() + stageSeconds[current + i]! * 1000) }))).onConflictDoNothing();
      if (ORDER_STAGES[target] === 'DELIVERED') await learnFrom(tx, o.userId, o.id);
      return true;
    });
    if (!changed) continue;
    moved++;
    publish(`user:${o.userId}`, { type: 'order', data: await getOrder(db, o.userId, o.id) });
  }
  return moved;
}

export function startOrderSimulator(db: Db, stageSeconds: readonly number[], intervalMs = 2000): () => void {
  let busy = false;
  const tick = async () => {
    if (busy || !watching) return;
    busy = true;
    try { await advanceOrders(db, stageSeconds); } catch (e) { watching = true; console.error('order simulator:', e instanceof Error ? e.message : e); } finally { busy = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), intervalMs);
  return () => clearInterval(timer);
}

/** Preference memory: counts what was actually delivered. Group dishes are skipped, since others chose them. */
async function learnFrom(tx: Db, userId: string, orderId: string): Promise<void> {
  const [row] = await tx.select({ o: orders, r: restaurants, learning: users.learning }).from(orders).innerJoin(restaurants, eq(orders.restaurantId, restaurants.id)).innerJoin(users, eq(orders.userId, users.id)).where(eq(orders.id, orderId));
  if (!row || row.o.groupId || !row.learning) return;
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const facts = [
    { kind: 'cuisine' as const, key: row.r.cuisine, label: row.r.cuisine }, { kind: 'restaurant' as const, key: row.r.id, label: row.r.name },
    ...items.map((i) => ({ kind: 'dish' as const, key: i.dishId, label: i.name })),
  ];
  for (const f of facts) {
    await tx.insert(memories).values({ userId, ...f, count: 1 })
      .onConflictDoUpdate({ target: [memories.userId, memories.kind, memories.key], set: { count: sql`case when ${memories.forgotten} then 1 else ${memories.count} + 1 end`, forgotten: false, updatedAt: new Date() } });
  }
}

export async function listMemories(db: Db, userId: string): Promise<MemoryView[]> {
  return db.select({ kind: memories.kind, key: memories.key, label: memories.label, count: memories.count }).from(memories)
    .where(and(eq(memories.userId, userId), eq(memories.forgotten, false))).orderBy(desc(memories.count), desc(memories.updatedAt));
}

export async function forgetMemory(db: Db, userId: string, which?: { kind: MemoryView['kind']; key: string }): Promise<void> {
  await db.update(memories).set({ forgotten: true, count: 0 }).where(and(eq(memories.userId, userId), ...(which ? [eq(memories.kind, which.kind), eq(memories.key, which.key)] : [])));
}

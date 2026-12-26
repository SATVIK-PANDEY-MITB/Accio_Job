import { asc, eq } from 'drizzle-orm';
import type { Profile } from '../../../shared/types.ts';
import { listMemories, listOrders } from '../commerce/orders.ts';
import { listSavedMeals } from '../commerce/saved.ts';
import type { Db } from '../db/client.ts';
import { conversations, messages, users } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { verifyPassword } from './users.ts';

/** Everything a person can read about themselves, in one file. Password and token hashes are left out on purpose. */
export async function exportData(db: Db, profile: Profile) {
  const [orders, savedMeals, taste, chat] = await Promise.all([
    listOrders(db, profile.id, 1000), listSavedMeals(db, profile), listMemories(db, profile.id),
    db.select({ conversation: conversations.title, role: messages.role, text: messages.content, at: messages.createdAt })
      .from(messages).innerJoin(conversations, eq(messages.conversationId, conversations.id)).where(eq(conversations.userId, profile.id)).orderBy(asc(messages.createdAt)),
  ]);
  return { exportedAt: new Date().toISOString(), profile, orders, savedMeals, taste, chat };
}

/** Deletes the user row. Foreign keys remove sessions, tokens, carts, orders, chats and hosted groups with it. */
export async function deleteAccount(db: Db, profile: Profile, password: string | undefined): Promise<void> {
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, profile.id));
  // Someone at an unlocked laptop should not be able to delete the account.
  if (row?.passwordHash && !(await verifyPassword(password ?? '', row.passwordHash))) throw new AppError('FORBIDDEN', 'That password is incorrect.');
  await db.delete(users).where(eq(users.id, profile.id));
}

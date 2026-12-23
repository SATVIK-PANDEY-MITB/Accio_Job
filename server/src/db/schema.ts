import { sql } from 'drizzle-orm';
import { boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { CartConstraints, ConversationState, MealLine, Diet, OrderStatus, StoredCard, TraceEntry, VegType } from '../../../shared/types.ts';

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at('created_at').notNull().defaultNow();

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').$type<'member' | 'guest' | 'eval'>().notNull().default('member'),
  email: text('email').unique(),
  passwordHash: text('password_hash'),
  name: text('name').notNull(),
  diet: text('diet').$type<Diet>().notNull().default('nonveg'),
  /** Canonical allergens that the catalogue tracks. */
  allergens: text('allergens').array().notNull().default(sql`'{}'::text[]`),
  /** Allergens the catalogue has no data for; matched by dish name and always disclosed. */
  untrackedAllergens: text('untracked_allergens').array().notNull().default(sql`'{}'::text[]`),
  address: text('address').notNull(),
  city: text('city').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  defaultBudgetPaise: integer('default_budget_paise'),
  onboarded: boolean('onboarded').notNull().default(false),
  /** Off means delivered orders are not turned into favourites or a taste profile. */
  learning: boolean('learning').notNull().default(true),
  /** Orders placed before a taste reset are left out of the taste profile. */
  tasteSince: at('taste_since'),
  createdAt: createdAt(),
});

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: at('expires_at').notNull(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

/** MCP bearer tokens. Only the SHA-256 hash is stored. */
export const apiTokens = pgTable('api_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  hint: text('hint').notNull(),
  label: text('label').notNull(),
  kind: text('kind').$type<'user' | 'eval' | 'agent'>().notNull().default('user'),
  expiresAt: at('expires_at'),
  revokedAt: at('revoked_at'),
  lastUsedAt: at('last_used_at'),
  createdAt: createdAt(),
}, (t) => [index('api_tokens_user_idx').on(t.userId)]);

export const restaurants = pgTable('restaurants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  cuisine: text('cuisine').notNull(),
  /** Untrusted free text. Never used for decisions. */
  description: text('description').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  rating: real('rating').notNull(),
  openHours: text('open_hours').notNull(),
  isOpen: boolean('is_open').notNull(),
  priceBand: integer('price_band').notNull(),
}, (t) => [index('restaurants_city_idx').on(t.city, t.cuisine)]);

export const dishes = pgTable('dishes', {
  id: text('id').primaryKey(),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
  name: text('name').notNull(),
  vegType: text('veg_type').$type<VegType>().notNull(),
  jainFriendly: boolean('jain_friendly').notNull(),
  spiceLevel: integer('spice_level').notNull(),
  allergens: text('allergens').array().notNull(),
  pricePaise: integer('price_paise').notNull(),
  prepMinutes: integer('prep_minutes').notNull(),
  rating: real('rating').notNull(),
  /** Derived at seed time (breakfast, lunch, dinner, snack, dessert, light). Used for ranking and meal search only. */
  tags: text('tags').array().notNull(),
}, (t) => [index('dishes_restaurant_idx').on(t.restaurantId), index('dishes_price_idx').on(t.pricePaise)]);

export const groups = pgTable('groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  hostUserId: uuid('host_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  inviteHash: text('invite_hash').notNull().unique(),
  /** Agreed limit for the whole group. A hard limit, like one stated for a personal order. */
  budgetPaise: integer('budget_paise'),
  status: text('status').$type<'open' | 'revoked' | 'ordered'>().notNull().default('open'),
  expiresAt: at('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('groups_host_idx').on(t.hostUserId)]);

export const groupMembers = pgTable('group_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  groupId: uuid('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  isHost: boolean('is_host').notNull().default(false),
  diet: text('diet').$type<Diet>().notNull(),
  allergens: text('allergens').array().notNull(),
  untrackedAllergens: text('untracked_allergens').array().notNull().default(sql`'{}'::text[]`),
  tokenHash: text('token_hash').notNull().unique(),
  joinedAt: at('joined_at').notNull().defaultNow(),
}, (t) => [index('group_members_group_idx').on(t.groupId)]);

/** One vote per member and topic. Voting for the same choice again takes the vote back. */
export const groupVotes = pgTable('group_votes', {
  groupId: uuid('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
  memberId: uuid('member_id').notNull().references(() => groupMembers.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'restaurant' | 'dish'>().notNull(),
  key: text('key').notNull(),
}, (t) => [primaryKey({ columns: [t.groupId, t.memberId, t.kind, t.key] })]);

/** One personal cart per user, plus one cart per group. */
export const carts = pgTable('carts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').unique().references(() => users.id, { onDelete: 'cascade' }),
  groupId: uuid('group_id').unique().references(() => groups.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').references(() => restaurants.id),
  /** Bumped by every mutation; confirmations are bound to it. */
  version: integer('version').notNull().default(0),
  /** Extra limits stated for this order, on top of the profile. They can only tighten it. */
  constraints: jsonb('constraints').$type<CartConstraints>().notNull().default({}),
  /** Items before the latest change, so one step can be undone. Personal carts only. */
  previous: jsonb('previous').$type<MealLine[]>(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

export const cartItems = pgTable('cart_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  cartId: uuid('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }),
  dishId: text('dish_id').notNull().references(() => dishes.id),
  memberId: uuid('member_id').references(() => groupMembers.id, { onDelete: 'cascade' }),
  quantity: integer('quantity').notNull(),
  createdAt: createdAt(),
}, (t) => [unique('cart_items_unique').on(t.cartId, t.dishId, t.memberId).nullsNotDistinct()]);

export const confirmations = pgTable('confirmations', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  cartId: uuid('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }),
  /** SHA-256 over user, cart version, items, prices, constraints and address. */
  fingerprint: text('fingerprint').notNull(),
  totalPaise: integer('total_paise').notNull(),
  secondHash: text('second_hash'),
  expiresAt: at('expires_at').notNull(),
  consumedAt: at('consumed_at'),
  orderId: text('order_id'),
  createdAt: createdAt(),
}, (t) => [index('confirmations_user_idx').on(t.userId)]);

export const orders = pgTable('orders', {
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
  groupId: uuid('group_id').references(() => groups.id, { onDelete: 'set null' }),
  /** The database itself refuses two orders for one confirmation. */
  confirmationHash: text('confirmation_hash').notNull().unique(),
  status: text('status').$type<OrderStatus>().notNull(),
  totalPaise: integer('total_paise').notNull(),
  address: text('address').notNull(),
  etaMinutes: integer('eta_minutes').notNull(),
  placedAt: at('placed_at').notNull().defaultNow(),
}, (t) => [index('orders_user_idx').on(t.userId, t.placedAt), index('orders_status_idx').on(t.status)]);

export const orderItems = pgTable('order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  dishId: text('dish_id').notNull().references(() => dishes.id),
  name: text('name').notNull(),
  unitPricePaise: integer('unit_price_paise').notNull(),
  quantity: integer('quantity').notNull(),
  memberName: text('member_name'),
}, (t) => [index('order_items_order_idx').on(t.orderId)]);

export const orderEvents = pgTable('order_events', {
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  status: text('status').$type<OrderStatus>().notNull(),
  at: at('at').notNull(),
}, (t) => [primaryKey({ columns: [t.orderId, t.status] })]);

/** One rating per delivered order. */
export const orderFeedback = pgTable('order_feedback', {
  orderId: text('order_id').primaryKey().references(() => orders.id, { onDelete: 'cascade' }),
  rating: integer('rating').notNull(),
  comment: text('comment'),
  createdAt: createdAt(),
});

/** A plate the user kept. Only ids and quantities are trusted later; prices are kept to show what changed. */
export const savedMeals = pgTable('saved_meals', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  collection: text('collection').notNull(),
  restaurantName: text('restaurant_name').notNull(),
  items: jsonb('items').$type<(MealLine & { name: string; pricePaise: number })[]>().notNull(),
  createdAt: createdAt(),
}, (t) => [index('saved_meals_user_idx').on(t.userId, t.createdAt)]);

/** Favourites learned from delivered orders. The user can forget any of them. */
export const memories = pgTable('memories', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'cuisine' | 'dish' | 'restaurant'>().notNull(),
  key: text('key').notNull(),
  label: text('label').notNull(),
  count: integer('count').notNull(),
  forgotten: boolean('forgotten').notNull().default(false),
  updatedAt: at('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.kind, t.key] })]);

export const conversations = pgTable('conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull().default('New conversation'),
  state: jsonb('state').$type<ConversationState>().notNull(),
  createdAt: createdAt(),
  updatedAt: at('updated_at').notNull().defaultNow(),
}, (t) => [index('conversations_user_idx').on(t.userId, t.updatedAt)]);

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  role: text('role').$type<'user' | 'assistant'>().notNull(),
  content: text('content').notNull(),
  cards: jsonb('cards').$type<StoredCard[]>().notNull().default([]),
  trace: jsonb('trace').$type<TraceEntry[]>().notNull().default([]),
  /** On user messages: the conversation state before the turn, so the message can be edited or asked again. */
  stateBefore: jsonb('state_before').$type<ConversationState>(),
  createdAt: createdAt(),
}, (t) => [index('messages_conversation_idx').on(t.conversationId, t.createdAt)]);

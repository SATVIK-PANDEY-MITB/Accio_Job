/** Types shared by the server and the web app. Money is always integer paise. */

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];
export type VegType = 'veg' | 'egg' | 'nonveg';

export const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export type City = (typeof CITIES)[number];

export const CUISINES = ['Biryani', 'Chinese', 'Desserts', 'Healthy', 'North Indian', 'Seafood', 'South Indian', 'Street Food'] as const;
export const MEALS = ['breakfast', 'lunch', 'snack', 'dinner', 'late_night', 'dessert'] as const;
export type Meal = (typeof MEALS)[number];

export const ORDER_STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStatus = (typeof ORDER_STAGES)[number] | 'CANCELLED';

/** Totals above this need a second explicit approval. */
export const HIGH_VALUE_PAISE = 200_000;

/** The smallest description of a plate: what, and how many. */
export interface MealLine { dishId: string; quantity: number }

export interface CartConstraints { diet?: Diet; allergens?: string[]; maxTotalPaise?: number }

export interface Profile {
  id: string; kind: 'member' | 'guest' | 'eval'; email: string | null; name: string; diet: Diet;
  allergens: string[]; untrackedAllergens: string[]; address: string; city: string; lat: number; lng: number;
  defaultBudgetPaise: number | null; onboarded: boolean; learning: boolean;
}

export interface DishView {
  id: string; name: string; restaurantId: string; restaurantName: string; cuisine: string;
  vegType: VegType; jainFriendly: boolean; spiceLevel: number; allergens: string[];
  pricePaise: number; rating: number; prepMinutes: number; etaMinutes: number | null; isOpen: boolean; reason?: string;
}

export interface RestaurantView {
  id: string; name: string; city: string; cuisine: string; description: string; descriptionFlagged: boolean;
  rating: number; openHours: string; isOpen: boolean; priceBand: number; distanceKm: number | null; travelMinutes: number | null;
}

export interface CartLine {
  itemId: string; dishId: string; name: string; vegType: VegType; jainFriendly: boolean; spiceLevel: number; allergens: string[];
  quantity: number; unitPricePaise: number; lineTotalPaise: number; memberId: string | null; memberName: string | null;
}

export interface BudgetStatus { limitPaise: number | null; source: 'order' | 'profile' | null; exceeded: boolean; overByPaise: number }

export interface CartView {
  id: string; version: number; restaurant: { id: string; name: string; cuisine: string; isOpen: boolean } | null;
  items: CartLine[]; itemCount: number; totalPaise: number; etaMinutes: number | null; budget: BudgetStatus; warnings: string[];
  /** True when the latest change to a personal cart can be taken back. */
  canUndo: boolean;
}

/** One rule the server really evaluated for this cart. */
export interface CheckView { key: 'open' | 'area' | 'diet' | 'allergens' | 'budget' | 'high_value' | 'address'; label: string; status: 'pass' | 'attention'; detail: string }

export interface PreviewView {
  confirmationId: string; expiresAt: string; cart: CartView; address: string;
  requiresSecondConfirmation: boolean; secondConfirmationReasons: string[]; checks: CheckView[];
}

export interface OrderView {
  id: string; status: OrderStatus; restaurantId: string; restaurantName: string; cuisine: string; totalPaise: number; address: string;
  etaMinutes: number; placedAt: string; cancellable: boolean; groupId: string | null;
  items: { dishId: string; name: string; unitPricePaise: number; quantity: number; memberName: string | null }[];
  timeline: { status: OrderStatus; at: string | null }[];
  feedback: { rating: number; comment: string | null } | null;
}

/**
 * How a search narrowed the menu. Every number is counted while filtering, and each step removes dishes
 * from what the step before it left, so the steps always add up.
 */
export interface JourneyStep { key: string; label: string; removed: number; left: number }
export interface Journey { city: string; restaurants: number; closedRestaurants: number; dishes: number; steps: JourneyStep[]; matches: number }

export type MealMode = 'value' | 'fastest' | 'rated' | 'closest' | 'extra';
export interface MealGoals {
  budgetPaise?: number; people?: number; maxEtaMinutes?: number; minSpice?: number; maxSpice?: number; minRating?: number; cuisine?: string;
  /** Where to look: anywhere, only the kitchen in the cart, or any other kitchen. */
  scope?: 'any' | 'same' | 'other';
  /** Add one more dish from the same kitchen instead of changing the plate. */
  add?: 'any' | 'side' | 'sweet'; addMaxPaise?: number;
}
export interface MealLineView { dish: DishView; quantity: number; lineTotalPaise: number; replaces?: string; added?: boolean }
export interface MealSummary { restaurantId: string; restaurantName: string; cuisine: string; lines: MealLineView[]; totalPaise: number; etaMinutes: number; averageRating: number }
export interface MealOption extends MealSummary {
  id: string; modes: MealMode[]; why: string[];
  /** Differences from the cart. Null when the cart is empty. */
  change: { pricePaise: number; etaMinutes: number; rating: number } | null;
  sameRestaurant: boolean;
}
export interface WhatIfView {
  question: string; goals: MealGoals; people: number; current: MealSummary | null; cartVersion: number;
  options: MealOption[]; considered: { restaurants: number; dishes: number; safeDishes: number }; notes: string[]; foodRules: { diet: Diet; allergens: string[] };
}

/** A saved or earlier meal checked against today's menu and today's food rules. */
export interface MealCheck {
  lines: { dishId: string; name: string; quantity: number; pricePaise: number | null; pricePaiseThen: number; dish: DishView | null; problem: string | null }[];
  ready: MealLine[]; totalPaise: number; totalPaiseThen: number; restaurantName: string; problems: string[]; warnings: string[];
}
export interface SavedMealView { id: string; name: string; collection: string; createdAt: string; check: MealCheck }

export interface Substitute { dish: DishView; change: { pricePaise: number; etaMinutes: number; rating: number; spice: number }; sameRestaurant: boolean; why: string }

export interface TasteView {
  learning: boolean; orders: number; averageSpendPaise: number | null; averageSpice: number | null;
  cuisines: { label: string; count: number }[]; dishes: { id: string; label: string; count: number }[]; restaurants: { id: string; label: string; count: number }[];
  hours: { label: string; count: number }[]; tryNext: { cuisine: string; reason: string }[];
}
export interface Craving { key: string; label: string; ask: string; rule: string }

export interface MemoryView { kind: 'cuisine' | 'dish' | 'restaurant'; key: string; label: string; count: number }

export type StoredCard =
  | { type: 'dishes'; title: string; dishes: DishView[] }
  | { type: 'preview'; preview: Omit<PreviewView, 'confirmationId'>; stage: 'first' | 'second' }
  | { type: 'order'; order: OrderView }
  | { type: 'whatif'; whatIf: WhatIfView };

export interface TraceEntry { id: string; tool: string; input: unknown; summary: string; status: 'running' | 'ok' | 'error'; durationMs: number; journey?: Journey; checks?: CheckView[] }

export interface OrderConstraints {
  diet?: Diet; allergens?: string[]; maxPaise?: number; maxEtaMinutes?: number;
  minSpice?: number; maxSpice?: number; minRating?: number;
  /** "under 300 each": the limit is per dish, not for the whole order. */
  perItem?: boolean;
}

/** What Genie remembers about a conversation. Written by code only, never by the LLM or by catalogue text. */
export interface ConversationState {
  constraints: OrderConstraints;
  /** What the user is asking for ("paneer biryani"), kept for follow-ups. */
  topic?: { query?: string; cuisine?: string; meal?: Meal; light?: boolean };
  /** Dishes most recently shown, in order, so "the second one" can be resolved. */
  shown: { id: string; name: string; restaurantName: string; pricePaise: number; spiceLevel: number }[];
  /** What-if options most recently shown, so "take the cheapest one" can be resolved. */
  options?: { label: string; restaurantName: string; lines: MealLine[]; names: string; totalPaise: number; budgetPaise?: number }[];
  /** Quantity asked for before a dish was settled ("10 paneer biryanis"), applied once the user picks. */
  pendingQuantity?: number;
  /** Set only by the turn that showed the preview; every other turn clears it. */
  awaiting?: { kind: 'confirm_order'; stage: 'first' | 'second'; confirmationId: string; secondConfirmationId?: string; totalPaise: number };
  lastOrderId?: string;
  language: 'en' | 'hinglish' | 'hi';
}

/** Limits the user can edit directly above the message box. Diet and allergies are not here: they change only in the profile. */
export interface ChatLimits { maxPaise?: number | null; maxEtaMinutes?: number | null; spice?: 'mild' | 'spicy' | null; minRating?: number | null }

export type AgentEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; entry: TraceEntry }
  | { type: 'card'; card: StoredCard }
  | { type: 'cart'; cart: CartView }
  | { type: 'done'; messageId: string; userMessageId: string; conversationId: string; constraints: OrderConstraints; title: string; suggestions: string[]; awaiting: 'first' | 'second' | null; engine: string; usage: { inputTokens: number; outputTokens: number; llmCalls: number } }
  | { type: 'error'; message: string };

export interface GroupView {
  id: string; name: string; status: 'open' | 'revoked' | 'ordered' | 'expired'; expiresAt: string; isHost: boolean; memberId: string; city: string; hostName: string;
  /** `foodRules` is filled only for the person looking. Others learn that rules exist, never which. */
  members: { id: string; name: string; isHost: boolean; hasFoodRules: boolean; foodRules: { diet: Diet; allergens: string[] } | null; subtotalPaise: number; itemCount: number }[];
  budgetPaise: number | null;
  votes: { kind: 'restaurant' | 'dish'; key: string; label: string; count: number; mine: boolean }[];
  cart: CartView;
}

/** Kitchens where every member has something safe to eat. */
export interface GroupFit {
  members: number; checkedRestaurants: number;
  restaurants: { id: string; name: string; cuisine: string; rating: number; travelMinutes: number; everyone: boolean; fits: number; cheapestTotalPaise: number | null; mine: DishView[]; safeForAll: DishView[] }[];
}

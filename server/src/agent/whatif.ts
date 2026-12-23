import type { CartView, ChatLimits, ConversationState, DishView, MealGoals, MealMode, MealSummary, OrderConstraints, WhatIfView } from '../../../shared/types.ts';
import type { TextFacts } from '../commerce/lexicon.ts';

/** What the MCP server sends for one dish: snake_case, rupees. */
export type WireDish = { dish_id: string; name: string; restaurant_id: string; restaurant_name: string; cuisine: string; veg_type: DishView['vegType']; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; rating: number; eta_minutes: number | null; is_open: boolean; reason?: string };
export const toView = (d: WireDish): DishView => ({ id: d.dish_id, name: d.name, restaurantId: d.restaurant_id, restaurantName: d.restaurant_name, cuisine: d.cuisine, vegType: d.veg_type, jainFriendly: d.jain_friendly, spiceLevel: d.spice_level, allergens: d.allergens, pricePaise: Math.round(d.price * 100), rating: d.rating, prepMinutes: 0, etaMinutes: d.eta_minutes, isOpen: d.is_open, ...(d.reason ? { reason: d.reason } : {}) });

type WireMeal = { restaurant_id: string; restaurant_name: string; cuisine: string; total: number; eta_minutes: number; average_rating: number; items: { dish: WireDish; quantity: number; line_total: number; replaces?: string; added?: boolean }[] };
export type WireExplore = {
  question: string; people: number; current: WireMeal | null; cart_version: number; notes: string[]; considered: { restaurants: number; dishes: number; safe_dishes: number }; goals: MealGoals; food_rules: WhatIfView['foodRules'];
  options: (WireMeal & { option_id: string; kinds: MealMode[]; why: string[]; same_restaurant: boolean; change: { price: number; eta_minutes: number; rating: number } | null })[];
};
const paise = (r: number) => Math.round(r * 100);
const meal = (m: WireMeal): MealSummary => ({
  restaurantId: m.restaurant_id, restaurantName: m.restaurant_name, cuisine: m.cuisine, totalPaise: paise(m.total), etaMinutes: m.eta_minutes, averageRating: m.average_rating,
  lines: m.items.map((i) => ({ dish: toView(i.dish), quantity: i.quantity, lineTotalPaise: paise(i.line_total), ...(i.replaces ? { replaces: i.replaces } : {}), ...(i.added ? { added: true } : {}) })),
});
export const toWhatIf = (w: WireExplore): WhatIfView => ({
  question: w.question, goals: w.goals, people: w.people, current: w.current && meal(w.current), cartVersion: w.cart_version, notes: w.notes, foodRules: w.food_rules, considered: { restaurants: w.considered.restaurants, dishes: w.considered.dishes, safeDishes: w.considered.safe_dishes },
  options: w.options.map((o) => ({ ...meal(o), id: o.option_id, modes: o.kinds, why: o.why, sameRestaurant: o.same_restaurant, change: o.change && { pricePaise: paise(o.change.price), etaMinutes: o.change.eta_minutes, rating: o.change.rating } })),
});

export const MODE_LABEL: Record<MealMode, string> = { value: 'Best value', fastest: 'Fastest', rated: 'Best rated', closest: 'Closest match', extra: 'One more dish' };

/** Numbers measured from the cart ("₹50 more", "10 minutes earlier") are worked out here, so the model never does the arithmetic. */
export function exploreLimits(facts: TextFacts, cart: CartView): Record<string, unknown> {
  const f = facts.constraints;
  const base = cart.budget.limitPaise ?? cart.totalPaise;
  return {
    ...(facts.budgetByPaise ? { budget: (base + facts.budgetByPaise) / 100 } : {}),
    ...(f.maxPaise === undefined ? {} : facts.addOn && facts.addOn !== 'any' ? { add_max_price: f.maxPaise / 100 } : { budget: f.maxPaise / 100 }),
    ...(facts.minutesEarlier && cart.etaMinutes ? { max_eta_minutes: Math.max(1, cart.etaMinutes - facts.minutesEarlier) } : f.maxEtaMinutes === undefined ? {} : { max_eta_minutes: f.maxEtaMinutes }),
    ...(facts.quantity ? { people: facts.quantity } : {}), ...(facts.addOn ? { add: facts.addOn } : {}),
    ...(f.minSpice === undefined ? {} : { min_spice: f.minSpice }), ...(f.maxSpice === undefined ? {} : { max_spice: f.maxSpice }), ...(f.minRating === undefined ? {} : { min_rating: f.minRating }),
  };
}

/** The limits a user edits above the message box. Null clears one. Diet and allergies cannot be changed this way. */
export function applyLimits(c: OrderConstraints, l: ChatLimits): void {
  if (l.maxPaise === null) { delete c.maxPaise; delete c.perItem; } else if (l.maxPaise !== undefined) c.maxPaise = l.maxPaise;
  if (l.maxEtaMinutes === null) delete c.maxEtaMinutes; else if (l.maxEtaMinutes !== undefined) c.maxEtaMinutes = l.maxEtaMinutes;
  if (l.minRating === null) delete c.minRating; else if (l.minRating !== undefined) c.minRating = l.minRating;
  if (l.spice !== undefined) { delete c.minSpice; delete c.maxSpice; if (l.spice === 'mild') c.maxSpice = 2; else if (l.spice === 'spicy') c.minSpice = 3; }
}

export const rememberOptions = (w: WhatIfView): NonNullable<ConversationState['options']> => w.options.map((o) => ({
  label: o.modes.map((m) => MODE_LABEL[m]).join(', '), restaurantName: o.restaurantName, lines: o.lines.map((l) => ({ dishId: l.dish.id, quantity: l.quantity })), names: o.lines.map((l) => `${l.quantity} × ${l.dish.name}`).join(', '), totalPaise: o.totalPaise, ...(w.goals.budgetPaise ? { budgetPaise: w.goals.budgetPaise } : {}),
}));

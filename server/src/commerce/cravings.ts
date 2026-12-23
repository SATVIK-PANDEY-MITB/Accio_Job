import type { Craving } from '../../../shared/types.ts';

/**
 * Cravings are plain catalogue filters with a readable rule, not a mood model.
 * The dataset has no texture or occasion field, so some rules go by dish name; the rule text says so to the user.
 */
export interface CravingDish { name: string; tags: string[]; spiceLevel: number; pricePaise: number; rating: number; cuisine: string; eta: number | null }
interface CravingRule extends Craving { said?: RegExp; matches: (d: CravingDish, triedCuisines: ReadonlySet<string>) => boolean }

export const CRAVINGS: CravingRule[] = [
  { key: 'comfort', label: 'Comfort food', ask: 'Comfort food for a tired evening', rule: 'Khichdi, dal, biryani, butter-rich curries, paratha and idli, up to spice 3', said: /\b(comfort(?:ing)?|cosy|cozy|ghar jaisa|homely)(?: food| khana)?\b/, matches: (d) => /khichdi|dal makhani|biryani|butter|paratha|idli|pav bhaji/i.test(d.name) && d.spiceLevel <= 3 },
  { key: 'crunchy', label: 'Crunchy', ask: 'Something crunchy', rule: 'Dishes that are fried, puffed or brittle by nature, chosen by name', said: /\b(crunchy|crispy|crisp|kurkur[ae]|karar[ai])\b/, matches: (d) => /vada|bhel|pani puri|fish fry|chikki|dosa|manchurian|dabeli/i.test(d.name) },
  { key: 'spicy', label: 'Properly spicy', ask: 'Something really spicy', rule: 'Spice level 4 or 5 out of 5', matches: (d) => d.spiceLevel >= 4 },
  { key: 'light', label: 'Light dinner', ask: 'A light dinner', rule: 'Dishes tagged light, spice 2 or milder', matches: (d) => d.tags.includes('light') && d.spiceLevel <= 2 },
  { key: 'late_night', label: 'Late-night bite', ask: 'A late night bite', rule: 'Late-night dishes that reach you in 50 minutes', said: /\b(late[- ]night bite|midnight (?:snack|hunger|bite))\b/, matches: (d) => d.tags.includes('late_night') && d.eta !== null && d.eta <= 50 },
  { key: 'refreshing', label: 'Refreshing', ask: 'Something refreshing', rule: 'Salads, chaat, pani puri, lemon rice and custard, up to spice 3', said: /\b(refreshing|fresh and light|thanda|cooling)\b/, matches: (d) => /salad|sprouts|pani puri|bhel|lemon rice|custard/i.test(d.name) && d.spiceLevel <= 3 },
  { key: 'exam_night', label: 'Exam night', ask: 'Exam night food', rule: 'At most ₹250, spice 2 or milder, at your door in 50 minutes', said: /\b(exam(?:s)?(?: night)?|study(?:ing)?(?: night)?|all[- ]nighter|padhai)\b/, matches: (d) => d.pricePaise <= 25_000 && d.spiceLevel <= 2 && d.eta !== null && d.eta <= 50 },
  { key: 'budget', label: 'Easy on the wallet', ask: 'Something good under ₹190', rule: 'At most ₹190 and rated 3.8 or better', said: /\b(broke|month end|pocket friendly|budget meal)\b/, matches: (d) => d.pricePaise <= 19_000 && d.rating >= 3.8 },
  { key: 'celebration', label: 'Celebration', ask: 'Celebration food', rule: 'Rated 4.4 or better', said: /\b(celebrat(?:e|ing|ion)|treat myself)\b/, matches: (d) => d.rating >= 4.4 },
  { key: 'new', label: 'Something new', ask: 'Something new', rule: 'Cuisines missing from your past orders', said: /\b(something (?:new|different)|never tried|kuch naya|kuch alag)\b/, matches: (d, tried) => !tried.has(d.cuisine) },
];
export const cravingByKey = (key: string | undefined): CravingRule | undefined => CRAVINGS.find((c) => c.key === key);
/** Finds a craving in free text and returns the text without it, so its words are not mistaken for a dish. */
export function takeCraving(text: string): { key?: string; words?: string; rest: string } {
  for (const c of CRAVINGS) { const words = c.said?.exec(text)?.[0]; if (words) return { key: c.key, words, rest: text.replace(words, ' ') }; }
  return { rest: text };
}
export const listCravings = (): Craving[] => CRAVINGS.map(({ key, label, ask, rule }) => ({ key, label, ask, rule }));

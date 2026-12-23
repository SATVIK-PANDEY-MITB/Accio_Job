import type { Meal } from '../../../shared/types.ts';

/**
 * The dataset has no meal field, so meal tags are derived from the 46 dish names it uses.
 * They only affect ranking and meal-type search. Diet and allergen checks never read them.
 */
const MEAL_TAGS: [RegExp, string[]][] = [
  [/idli|medu vada|upma/i, ['breakfast', 'snack', 'light']],
  [/dosa/i, ['breakfast', 'lunch', 'dinner']],
  [/aloo paratha/i, ['breakfast', 'lunch', 'dinner']],
  [/khichdi/i, ['lunch', 'dinner', 'light', 'late_night']],
  [/salad|sprouts/i, ['lunch', 'dinner', 'snack', 'light']],
  [/grilled chicken bowl/i, ['lunch', 'dinner', 'light']],
  [/bhel|dabeli|pani puri|vada pav|pav bhaji|kathi roll/i, ['snack', 'late_night']],
  [/lemon rice|jeera rice/i, ['lunch', 'dinner', 'light']],
  [/noodles|fried rice/i, ['lunch', 'dinner', 'late_night']],
  [/manchurian|chilli paneer/i, ['snack', 'dinner', 'late_night']],
  [/biryani/i, ['lunch', 'dinner', 'late_night']],
];

export function tagsForDish(name: string, cuisine: string): string[] {
  if (cuisine === 'Desserts') return ['dessert', 'late_night'];
  return MEAL_TAGS.find(([re]) => re.test(name))?.[1] ?? ['lunch', 'dinner'];
}

/** What part of a plate a dish plays, read from its name. Used to find like-for-like swaps and to lay out the thali. */
export type Course = 'full' | 'curry' | 'grain' | 'side' | 'sweet';
export function courseOf(name: string, cuisine: string): Course {
  if (cuisine === 'Desserts') return 'sweet';
  if (/jeera rice|lemon rice|fried rice|noodles/i.test(name)) return 'grain';
  if (/butter chicken|rogan josh|butter masala|kadai|dal makhani|chettinad|curry|crab masala|kung pao|chilli paneer|manchurian/i.test(name)) return 'curry';
  if (/medu vada|fish fry|salad|chaat|vada pav|dabeli|pani puri|bhel/i.test(name)) return 'side';
  return 'full';
}

/** Meal for the current Indian time, whatever timezone the server runs in. */
export function mealNow(now = new Date()): { meal: Meal; hour: number; label: string } {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(now)) % 24;
  if (hour >= 5 && hour < 11) return { meal: 'breakfast', hour, label: 'Breakfast' };
  if (hour >= 11 && hour < 16) return { meal: 'lunch', hour, label: 'Lunch' };
  if (hour >= 16 && hour < 19) return { meal: 'snack', hour, label: 'Evening snack' };
  if (hour >= 19 && hour < 23) return { meal: 'dinner', hour, label: 'Dinner' };
  return { meal: 'late_night', hour, label: 'Late night' };
}

/** `open_hours` is only a ranking hint. `is_open` decides whether a restaurant takes orders. */
export function withinHours(openHours: string, hour: number): boolean {
  const m = /^(\d\d):\d\d-(\d\d):\d\d$/.exec(openHours);
  if (!m) return true;
  const [from, to] = [Number(m[1]), Number(m[2])];
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

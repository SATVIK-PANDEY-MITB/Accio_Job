/** Dishes without an honest photo (for example Chilli Paneer) are left out and get a drawn placeholder. */
const SHARED: Record<string, string> = { 'Egg Biryani': 'biryani', 'Mutton Biryani': 'biryani', 'Paneer Biryani': 'veg-dum-biryani', 'Kadai Paneer': 'matar-paneer' };
const NONE = new Set(['Chilli Paneer', 'Veg Hakka Noodles']);

export function photoFor(dishName: string): string | null {
  const base = dishName.replace(/ \(.*\)$/, '');
  return NONE.has(base) ? null : `/dishes/${SHARED[base] ?? base.toLowerCase().replaceAll(' ', '-')}.jpg`;
}

const BY_CUISINE: Record<string, string[]> = {
  Biryani: ['hyderabadi-chicken-biryani', 'biryani', 'veg-dum-biryani'], Chinese: ['schezwan-fried-rice', 'veg-manchurian', 'kung-pao-chicken'], Desserts: ['gulab-jamun', 'rasmalai', 'chocolate-brownie', 'fruit-custard'],
  Healthy: ['quinoa-salad', 'paneer-tikka-salad', 'millet-khichdi'], 'North Indian': ['butter-chicken', 'veg-thali', 'chole-bhature', 'paneer-butter-masala'], Seafood: ['prawn-curry', 'crab-masala', 'fish-fry'],
  'South Indian': ['masala-dosa', 'idli-sambar', 'medu-vada', 'mysore-masala-dosa'], 'Street Food': ['pani-puri', 'vada-pav', 'pav-bhaji', 'bhel-puri'],
};
/** A photo of a dish this cuisine serves. The id only spreads the photos so that neighbours differ. */
export function photoForCuisine(cuisine: string, id = ''): string {
  const list = BY_CUISINE[cuisine] ?? ['veg-thali'];
  return `/dishes/${list[(Number(id.replace(/\D/g, '')) || 0) % list.length]}.jpg`;
}
/** The resized copy of a photo. Both widths are made by scripts/resize-photos.mjs. */
export const photoFile = (url: string, width: 360 | 900) => url.replace('/dishes/', '/dishes/w/').replace('.jpg', `-${width}.webp`);

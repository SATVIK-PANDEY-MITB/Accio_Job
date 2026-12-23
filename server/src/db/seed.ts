import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { tagsForDish } from '../commerce/meals.ts';
import type { Db } from './client.ts';
import { dishes, restaurants } from './schema.ts';

const DATA_DIR = 'data/twiggy_genie_v1';

const RestaurantRow = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), description: z.string(), lat: z.number(), lng: z.number(),
  rating: z.number(), open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int(),
});
const DishRow = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(['veg', 'egg', 'nonveg']), jain_friendly: z.boolean(),
  spice_level: z.number().int(), allergens: z.array(z.string()), price: z.number().int().positive(), prep_minutes: z.number().int().positive(), rating: z.number(),
});

async function readRows<T>(file: string, row: z.ZodType<T>): Promise<T[]> {
  return z.array(row).parse(JSON.parse(await readFile(`${DATA_DIR}/${file}`, 'utf8')));
}

/** Loads the supplied dataset. Safe to rerun: rows are upserted by their original ids. */
export async function seedCatalogue(db: Db): Promise<{ restaurants: number; dishes: number }> {
  const restaurantRows = await readRows('restaurants.json', RestaurantRow);
  const dishRows = await readRows('dishes.json', DishRow);
  const cuisineOf = new Map(restaurantRows.map((r) => [r.id, r.cuisine]));

  await db.transaction(async (tx) => {
    await tx.insert(restaurants).values(restaurantRows.map((r) => ({
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description, lat: r.lat, lng: r.lng, rating: r.rating,
      openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    }))).onConflictDoUpdate({
      target: restaurants.id,
      set: { name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`, description: sql`excluded.description`, lat: sql`excluded.lat`, lng: sql`excluded.lng`, rating: sql`excluded.rating`, openHours: sql`excluded.open_hours`, isOpen: sql`excluded.is_open`, priceBand: sql`excluded.price_band` },
    });
    const values = dishRows.map((d) => ({
      id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly, spiceLevel: d.spice_level,
      allergens: d.allergens, pricePaise: d.price * 100, prepMinutes: d.prep_minutes, rating: d.rating, tags: tagsForDish(d.name, cuisineOf.get(d.restaurant_id) ?? ''),
    }));
    for (let i = 0; i < values.length; i += 500) {
      await tx.insert(dishes).values(values.slice(i, i + 500)).onConflictDoUpdate({
        target: dishes.id,
        set: { restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`, vegType: sql`excluded.veg_type`, jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`, allergens: sql`excluded.allergens`, pricePaise: sql`excluded.price_paise`, prepMinutes: sql`excluded.prep_minutes`, rating: sql`excluded.rating`, tags: sql`excluded.tags` },
      });
    }
  });
  return { restaurants: restaurantRows.length, dishes: dishRows.length };
}

export async function seedIfEmpty(db: Db): Promise<void> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(dishes);
  if (row?.n) return;
  const counts = await seedCatalogue(db);
  console.log(`Seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes`);
}

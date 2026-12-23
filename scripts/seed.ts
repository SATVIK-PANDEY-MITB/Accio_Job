import { loadConfig } from '../server/src/config.ts';
import { openDatabase } from '../server/src/db/client.ts';
import { seedCatalogue } from '../server/src/db/seed.ts';

const config = loadConfig();
const { db, close, kind } = await openDatabase({ url: config.DATABASE_URL, dir: config.PGLITE_DIR });
const counts = await seedCatalogue(db);
console.log(`${kind}: ${counts.restaurants} restaurants and ${counts.dishes} dishes are up to date`);
await close();

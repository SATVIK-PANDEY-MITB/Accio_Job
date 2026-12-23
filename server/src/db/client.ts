import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { drizzle as drizzleLite } from 'drizzle-orm/pglite';
import { migrate as migrateLite } from 'drizzle-orm/pglite/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema.ts';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export interface Database { db: Db; kind: 'postgres' | 'pglite'; close(): Promise<void> }

const migrationsFolder = 'drizzle';

/** Managed Postgres when a URL is given, otherwise embedded Postgres (PGlite) stored in `dir`. */
export async function openDatabase(opts: { url?: string; dir?: string }): Promise<Database> {
  if (opts.url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: opts.url, max: 10, idleTimeoutMillis: 30_000 });
    // Managed Postgres drops idle connections; without a listener that would crash the process.
    pool.on('error', (err) => console.error('postgres pool error:', err.message));
    const db = drizzlePg(pool, { schema });
    await migratePg(db, { migrationsFolder });
    return { db, kind: 'postgres', close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = await PGlite.create(opts.dir);
  const db = drizzleLite(lite, { schema });
  await migrateLite(db, { migrationsFolder });
  return { db: db as unknown as Db, kind: 'pglite', close: () => lite.close() };
}

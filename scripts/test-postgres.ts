/** Runs the integration suites against a real, temporary Postgres server, which PGlite (single connection) cannot fully stand in for. */
import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'twiggy-pg-'));
const port = 54329;
const pg = new EmbeddedPostgres({ databaseDir: path.join(dir, 'data'), port, user: 'postgres', password: 'postgres', persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
let code = 1;
try {
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('twiggy_test');
  code = await new Promise<number>((resolve) => {
    // One worker: every suite shares this one database.
    spawn(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/integration', '--maxWorkers=1', '--no-file-parallelism', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, TEST_DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${port}/twiggy_test` } }).on('exit', (c) => resolve(c ?? 1));
  });
} finally {
  await pg.stop().catch(() => {});
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(code);

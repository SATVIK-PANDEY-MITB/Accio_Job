import { createServer } from 'node:http';
import { createGenie } from './agent/genie.ts';
import { enginesFromConfig } from './agent/llm.ts';
import { createApp } from './app.ts';
import { startOrderSimulator } from './commerce/orders.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/client.ts';
import { seedIfEmpty } from './db/seed.ts';

const config = loadConfig();
const { db, kind, close } = await openDatabase({ url: config.DATABASE_URL, dir: config.PGLITE_DIR });
await seedIfEmpty(db);

const genie = createGenie({ db, engines: enginesFromConfig(config), mcpUrl: () => `http://127.0.0.1:${config.PORT}/mcp` });
const server = createServer(createApp({ db, config, genie }));
const stopSimulator = startOrderSimulator(db, config.ORDER_STAGE_SECONDS);
server.listen(config.PORT, () => console.log(`Twiggy Genie on http://localhost:${config.PORT} (database: ${kind}, engine: ${genie.engineLabel})`));

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
  if (stopping) return;
  stopping = true;
  stopSimulator();
  server.close(() => void close().then(() => process.exit(0)));
  // Open SSE streams would keep the server alive.
  server.closeAllConnections();
});

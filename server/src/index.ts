// Starts the server.
import { buildApp } from './app.ts';
import { APP_NAME, APP_VERSION, loadConfig, type Config } from './config.ts';
import { openDatabase, type Db } from './db/database.ts';

let config: Config;
try {
  config = loadConfig();
} catch (err) {
  // Refuse to start with a clear message rather than run half-configured.
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

let db: Db;
try {
  db = openDatabase(config.databasePath);
} catch (err) {
  console.error(`Cannot open the database ${config.databasePath}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const { app } = await buildApp({ config, db, logger: { level: config.logLevel } });
app.log.info(
  {
    version: APP_VERSION,
    database: config.databasePath,
    credentials: config.secretKey ? 'encrypted with SECRET_KEY' : 'cannot be stored (no SECRET_KEY)',
    adminToken: config.adminToken ? 'required' : 'not set',
    privateNetworks: config.allowPrivateNetworks ? 'allowed' : 'refused',
    judge: config.judgeEnabled ? 'enabled' : 'off',
  },
  `${APP_NAME} starting`,
);
if (!config.adminToken && config.host !== '127.0.0.1' && config.host !== 'localhost' && config.host !== '::1') {
  app.log.warn('Listening beyond localhost without ADMIN_TOKEN: put the app behind a reverse proxy with authentication, or set ADMIN_TOKEN');
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });

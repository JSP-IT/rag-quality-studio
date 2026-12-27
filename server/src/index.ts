// Starts the server.
import { buildApp } from './app.ts';
import { APP_NAME, APP_VERSION, loadConfig, type Config } from './config.ts';
import { openDatabase, type Db } from './db/database.ts';
import { signInMode } from './security/access.ts';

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

const { app, ctx } = await buildApp({ config, db, logger: { level: config.logLevel } });
app.log.info(
  {
    version: APP_VERSION,
    database: config.databasePath,
    credentials: config.secretKey ? 'encrypted with SECRET_KEY' : 'cannot be stored (no SECRET_KEY)',
    signIn: signInMode(config, ctx.people),
    singleSignOn: config.oidc ? config.oidc.issuer : 'off',
    adminToken: config.adminToken ? 'set' : 'not set',
    privateNetworks: config.allowPrivateNetworks ? 'allowed' : 'refused',
    judge: config.judgeEnabled ? 'enabled' : 'off',
  },
  `${APP_NAME} starting`,
);
const local = ['127.0.0.1', 'localhost', '::1'].includes(config.host);
if (!local && signInMode(config, ctx.people) === 'open') {
  app.log.warn('Listening beyond localhost, and nobody has to sign in: make the first administrator, or set ADMIN_TOKEN or SETUP_CODE');
}
const prune = setInterval(() => ctx.audit.prune(config.auditRetentionDays), 3600_000);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  clearInterval(prune);
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
// A code that was given in SETUP_CODE is known already and is not written anywhere.
if (!config.setupCode && ctx.setupCode && !ctx.people.any()) {
  console.log(`\nTo start signing in, make the first administrator under People with this setup code: ${ctx.setupCode}\n`);
}

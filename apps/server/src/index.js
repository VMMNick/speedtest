/**
 * Точка входу: підключення до PostgreSQL і Redis, міграції, запуск і коректна зупинка.
 */
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { createPool, migrate, pgRepository, memoryRepository } from './db.js';
import { startJobs } from './jobs.js';
import { createRedis } from './redis.js';

const config = loadConfig();
const SHUTDOWN_TIMEOUT_MS = 5_000;

let pool = null;
let repo = memoryRepository();
if (config.databaseUrl) {
  pool = createPool(config.databaseUrl);
  await migrate(pool);
  repo = pgRepository(pool);
}

const redis = config.redisUrl ? createRedis(config.redisUrl) : undefined;

const app = await buildApp({ config, repo, redis, logger: { level: config.logLevel } });
if (!config.databaseUrl) app.log.warn('DATABASE_URL не задано — результати зберігаються лише в пам’яті');
if (!redis) app.log.warn('REDIS_URL не задано — rate limit у пам’яті процесу');

/** @type {Awaited<ReturnType<typeof startJobs>> | null} */
let jobs = null;

const shutdown = async (signal) => {
  app.log.info(`${signal}: зупинка`);
  // Без Redis закриття черги чекало б на перепідключення нескінченно
  setTimeout(() => process.exit(0), SHUTDOWN_TIMEOUT_MS).unref();
  try {
    await jobs?.close();
    await app.close();
    await pool?.end();
    redis?.disconnect();
  } finally {
    process.exit(0);
  }
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: config.host, port: config.port });

// Фонові задачі в цьому ж процесі (за замовчуванням) — або окремим воркером (src/worker.js).
// Після listen і без очікування: недоступний Redis відкладає лише задачі, а не запуск сервера
if (config.jobs.inline) {
  startJobs({ ...config.jobs, repo, redisUrl: config.redisUrl, log: app.log })
    .then((started) => {
      jobs = started;
      app.log.info(`фонові задачі: ${started.mode === 'bullmq' ? 'BullMQ (Redis)' : 'таймер у процесі'}`);
    })
    .catch((err) => app.log.error({ err }, 'фонові задачі не запустились'));
}

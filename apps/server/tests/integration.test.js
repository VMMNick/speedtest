/**
 * Інтеграційні тести зі справжніми PostgreSQL і Redis.
 * Запускаються, лише якщо задано TEST_DATABASE_URL / TEST_REDIS_URL (локально або в CI).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Redis } from 'ioredis';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, migrate, pgRepository, memoryRepository } from '../src/db.js';
import { seed, TEST_ENV, postResult } from './fixtures.js';

const DB = process.env.TEST_DATABASE_URL;
const MIGRATIONS = ['001_results.sql', '002_provider_status.sql'];
const REDIS = process.env.TEST_REDIS_URL;

const result = {
  server: 'cloudflare',
  download: 300,
  upload: 100,
  ping: 20,
  jitter: 2,
  loss: 0,
  grade: 'B',
  score: 80,
  isp: 'ISP',
  city: 'Lviv',
  country: 'UA',
};

describe.skipIf(!DB)('PostgreSQL', () => {
  let pool;
  beforeAll(async () => {
    pool = createPool(DB);
    await pool.query('DROP TABLE IF EXISTS results, provider_status, provider_incidents, schema_migrations');
  });
  afterAll(() => pool.end());

  it('міграції застосовуються один раз (ідемпотентно)', async () => {
    expect(await migrate(pool, {})).toEqual(MIGRATIONS);
    expect(await migrate(pool, {})).toEqual([]);
  });

  it('паралельний запуск міграцій не ламається (advisory lock)', async () => {
    await pool.query('DROP TABLE IF EXISTS results, provider_status, provider_incidents, schema_migrations');
    const runs = await Promise.all([migrate(pool, {}), migrate(pool, {}), migrate(pool, {})]);
    expect(runs.flat()).toEqual(MIGRATIONS);
  });

  it('insert + stats через HTTP', async () => {
    const app = await buildApp({ config: loadConfig(TEST_ENV), repo: pgRepository(pool), logger: false });
    for (const download of [100, 300, 500]) {
      const res = await postResult(app, { ...result, download });
      expect(res.statusCode).toBe(201);
    }
    const stats = (await app.inject('/api/results/stats')).json();
    expect(stats).toMatchObject({ count: 3, avgDownload: 300, avgUpload: 100, medianPing: 20 });
    expect((await app.inject('/api/health')).json()).toMatchObject({ db: 'ok' });
    await app.close();
  });

  it('CHECK-обмеження в БД — друга лінія захисту', async () => {
    await expect(pgRepository(pool).insert({ ...result, grade: 'Z' })).rejects.toThrow();
    await expect(pgRepository(pool).insert({ ...result, loss: 101 })).rejects.toThrow();
  });
});

describe.skipIf(!REDIS)('Redis rate limit', () => {
  let redis;
  beforeAll(async () => {
    redis = new Redis(REDIS);
    const keys = await redis.keys('speedtest-rl:*');
    if (keys.length) await redis.del(...keys);
  });
  afterAll(() => redis.quit());

  it('ліміт спільний для кількох інстансів сервера', async () => {
    const config = loadConfig({ ...TEST_ENV, RATE_RESULTS_PER_MIN: '2' });
    const a = await buildApp({ config, redis, logger: false });
    const b = await buildApp({ config, redis, logger: false });
    const post = (app) => postResult(app, result, { remoteAddress: '192.0.2.50' });
    expect((await post(a)).statusCode).toBe(201);
    expect((await post(b)).statusCode).toBe(201);
    expect((await post(a)).statusCode).toBe(429); // третій — через інший інстанс, але ліміт спільний
    expect((await a.inject('/api/health')).json()).toMatchObject({ redis: 'ok' });
    await a.close();
    await b.close();
  });

  it('токен, виданий одним інстансом, приймає інший (спільний секрет) — і лише один раз', async () => {
    const config = loadConfig({ ...TEST_ENV, RESULTS_TOKEN_SECRET: 'shared-secret' });
    const a = await buildApp({ config, redis, logger: false });
    const b = await buildApp({ config, redis, logger: false });
    const { token } = (await a.inject('/api/results/token')).json();
    const post = (app) =>
      app.inject({ method: 'POST', url: '/api/results', payload: result, headers: { 'x-result-token': token } });
    expect((await post(b)).statusCode).toBe(201);
    expect((await post(a)).json()).toMatchObject({ reason: 'reused' }); // реєстр використаних — у спільному Redis
    await a.close();
    await b.close();
  });
});

describe.skipIf(!DB)('аналітика: SQL = еталонна реалізація в пам’яті', () => {
  let pool;
  let pgRepo;
  const mem = memoryRepository();
  beforeAll(async () => {
    pool = createPool(DB);
    await migrate(pool, {});
    await pool.query('TRUNCATE results');
    pgRepo = pgRepository(pool);
    await seed(pgRepo);
    await seed(mem);
  });
  afterAll(() => pool.end());

  it.each([
    ['providers', {}],
    ['providers', { city: 'Kyiv' }],
    ['cities', {}],
    ['heatmap', { tz: 'UTC' }],
    ['heatmap', { tz: 'Europe/Kyiv' }],
    // Chrome повертає застарілу назву — SQL має працювати так само
    ['heatmap', { tz: 'America/New_York', isp: 'FastNet' }],
    // Менше 3 тестів — порожньо в обох реалізаціях
    ['heatmap', { tz: 'UTC', isp: 'TinyISP' }],
  ])('%s %o', async (method, args) => {
    const opts = method === 'heatmap' ? args : { ...args, minSamples: 3 };
    expect(await pgRepo[method](opts)).toEqual(await mem[method](opts));
  });

  it('застаріла назва поясу з браузера (Europe/Kiev) не ламає SQL', async () => {
    const kiev = await pgRepo.heatmap({ tz: 'Europe/Kiev' });
    expect(kiev).toEqual(await pgRepo.heatmap({ tz: 'Europe/Kyiv' }));
    expect(kiev).toEqual(await mem.heatmap({ tz: 'Europe/Kiev' }));
  });

  it.skipIf(!REDIS)('Redis-кеш: другий запит — HIT', async () => {
    const redis = new Redis(REDIS);
    const keys = await redis.keys('speedtest:analytics:*');
    if (keys.length) await redis.del(...keys);
    const app = await buildApp({ config: loadConfig(TEST_ENV), repo: pgRepo, redis, logger: false });
    const a = await app.inject('/api/analytics/providers');
    const b = await app.inject('/api/analytics/providers');
    expect(a.headers['x-cache']).toBe('MISS');
    expect(b.headers['x-cache']).toBe('HIT');
    expect(b.json()).toEqual(a.json());
    // Новий результат інвалідовує кеш — свіжі дані видно одразу, а не через 60 с
    const post = await postResult(app, result, { remoteAddress: '192.0.2.77' });
    expect(post.statusCode).toBe(201);
    const c = await app.inject('/api/analytics/providers');
    expect(c.headers['x-cache']).toBe('MISS');
    await app.close();
    await redis.quit();
  });
});

describe.skipIf(!DB)('обрив з’єднання з PostgreSQL не завершує процес', () => {
  const kill = (admin, pid) => admin.query('SELECT pg_terminate_backend($1)', [pid]);
  let admin;
  let pool;
  const warnings = [];
  beforeAll(() => {
    admin = createPool(DB);
    pool = createPool(DB, { warn: (m) => warnings.push(m) });
  });
  afterAll(async () => {
    await pool.end();
    await admin.end();
  });

  it('вільне з’єднання: попередження в лог, наступний запит працює', async () => {
    const { rows } = await pool.query('SELECT pg_backend_pid() AS pid');
    await kill(admin, rows[0].pid);
    await expect.poll(() => warnings.length).toBe(1);
    expect((await pool.query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
  });

  it('з’єднання посеред транзакції: помилка запиту, пул живий', async () => {
    const client = await pool.connect();
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
    await kill(admin, rows[0].pid);
    await expect(
      (async () => {
        for (let i = 0; i < 50; i++) await client.query('SELECT pg_sleep(0.02)');
      })(),
    ).rejects.toThrow();
    client.release(true); // мертве з’єднання не повертається в пул
    expect((await pool.query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
  });
});

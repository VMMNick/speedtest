/** Redis необов'язковий: без нього сервер стартує, швидко відповідає й коректно зупиняється */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { memoryRepository } from '../src/db.js';

/** Вільний порт: щойно закритий, тож з'єднання з ним відхиляється */
const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = /** @type {import('node:net').AddressInfo} */ (s.address());
      s.close(() => resolve(port));
    });
  });

describe('недоступний Redis', () => {
  let child;
  afterEach(() => child?.kill('SIGKILL'));

  it('сервер стартує, відповідає без затримок і зупиняється за SIGTERM', { timeout: 30_000 }, async () => {
    const [port, redisPort] = [await freePort(), await freePort()];
    child = spawn(process.execPath, [fileURLToPath(new URL('../src/index.js', import.meta.url))], {
      env: {
        PATH: process.env.PATH,
        PORT: String(port),
        REDIS_URL: `redis://127.0.0.1:${redisPort}`,
        LOG_LEVEL: 'silent',
      },
      stdio: 'ignore',
    });
    const get = (path) => fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(2_000) });
    await expect
      .poll(
        () =>
          get('/api/health').then(
            (r) => r.status,
            () => 0,
          ),
        { timeout: 10_000 },
      )
      .toBe(200);
    expect(await (await get('/api/health')).json()).toEqual({ status: 'degraded', db: 'ok', redis: 'error' });
    for (const path of ['/api/results/stats', '/api/analytics/providers', '/api/results/token']) {
      expect((await get(path)).status, path).toBe(200);
    }
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    expect(await exited).toBe(0);
  });
});

it('GET /api/health: без бази — 503', async () => {
  const repo = {
    ...memoryRepository(),
    ping: async () => {
      throw new Error('down');
    },
  };
  const app = await buildApp({ config: loadConfig({}), repo, logger: false });
  const res = await app.inject('/api/health');
  expect(res.statusCode).toBe(503);
  expect(res.json()).toMatchObject({ status: 'degraded', db: 'error' });
  await app.close();
});

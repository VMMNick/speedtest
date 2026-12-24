import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mockCloudflare, FAST_CONFIG } from '../web/fixtures.js';

test('хмарна збірка: міряє через Cloudflare, статистику зберігає на сервері', async ({ page, context, request }) => {
  await mockCloudflare(context);
  await context.addInitScript((cfg) => {
    // @ts-ignore
    window.__SPEEDTEST_CONFIG__ = cfg;
  }, FAST_CONFIG);

  // Сервер не роздає трафік вимірювань
  expect((await request.get('api/download?bytes=10')).status()).toBe(404);
  const before = (await (await request.get('api/results/stats')).json()).count;

  await page.goto('/');
  await expect(page.locator('#server-name')).toContainText('Cloudflare');
  await expect(page.getByRole('link', { name: 'Аналітика' })).toBeVisible();

  const saved = page.waitForResponse((r) => r.url().endsWith('/api/results') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Старт' }).click();
  await expect(page.locator('#summary')).toBeVisible({ timeout: 30_000 });
  const res = await saved;
  expect(res.status()).toBe(201);
  expect(JSON.parse(res.request().postData())).toMatchObject({ server: 'cloudflare', isp: 'Test ISP', country: 'UA' });

  expect(res.request().headers()['x-result-token']).toMatch(/^\d+\./); // токен узято на старті тесту

  expect((await (await request.get('api/results/stats')).json()).count).toBe(before + 1);

  // Результат «у обхід» тесту — без токена — сервер не приймає
  const forged = await request.post('api/results', {
    data: { server: 'cloudflare', download: 9999, upload: 9999, ping: 1, jitter: 0, loss: 0, grade: 'A', score: 100 },
  });
  expect(forged.status()).toBe(403);
  expect((await (await request.get('api/results/stats')).json()).count).toBe(before + 1);
});

test.describe('порівняння з іншими користувачами провайдера', () => {
  const row = { isp: 'Test ISP', samples: 12, medianDownload: 1, medianUpload: 1, medianPing: 5000 };

  /** Відповідає замість сервера, щоб медіани були відомі; повертає список запитаних міст */
  async function open(page, context, rows) {
    const cities = [];
    await mockCloudflare(context);
    await context.route('**/api/analytics/providers*', (route) => {
      const city = new URL(route.request().url()).searchParams.get('city');
      cities.push(city);
      return route.fulfill({ json: rows(city) });
    });
    await context.addInitScript((cfg) => {
      // @ts-ignore
      window.__SPEEDTEST_CONFIG__ = cfg;
    }, FAST_CONFIG);
    await page.goto('/');
    await expect(page.locator('#server-isp')).toHaveText('Test ISP');
    return cities;
  }
  const run = async (page) => {
    await page.getByRole('button', { name: /^(старт|ще раз)$/i }).click();
    await expect(page.locator('#gauge')).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
  };

  test('показує вердикт для свого міста, перекладається, доступний', async ({ page, context }) => {
    const cities = await open(page, context, () => [row]);
    await expect(page.locator('#peers')).toBeHidden();
    await run(page);
    const peers = page.locator('#peers');
    await expect(peers).toBeVisible();
    expect(cities).toEqual(['Kyiv']);
    await expect(peers.locator('li')).toHaveCount(2);
    await expect(peers.locator('[data-trend="better"]')).toHaveCount(2); // швидше за медіану, пінг нижчий
    await expect(peers.locator('li').first()).toContainText(/×\d+(\.\d)? від медіани/);
    await expect(peers.locator('li').last()).toContainText(/на \d+% нижче/);
    await expect(page.locator('#peers-note')).toHaveText('Test ISP, Kyiv: медіана за 30 днів, тестів: 12');

    const { violations } = await new AxeBuilder({ page }).include('#peers').analyze();
    expect(violations).toEqual([]);

    await page.locator('#btn-lang').click();
    await expect(page.locator('#peers-note')).toHaveText('Test ISP, Kyiv: median over 30 days, tests: 12');
  });

  test('без згоди на статистику місто не надсилається; нема з чим порівняти — блок прихований', async ({
    page,
    context,
  }) => {
    let rows = [row];
    const cities = await open(page, context, () => rows);
    await page.locator('#stats-consent').uncheck();
    await run(page);
    await expect(page.locator('#peers-note')).toContainText('усі міста');
    expect(cities).toEqual([null]);

    rows = [];
    const again = page.waitForResponse(/api\/analytics\/providers/);
    await page.getByRole('button', { name: 'Ще раз' }).click();
    await again;
    await expect(page.locator('#summary')).toBeVisible();
    await expect(page.locator('#peers')).toBeHidden();
  });
});

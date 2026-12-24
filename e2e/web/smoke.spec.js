import { test, expect, META, mockCloudflare } from './fixtures.js';

test('сторінка завантажується без помилок і показує дані з’єднання', async ({ app, errors }) => {
  await expect(app).toHaveTitle(/Спідтест/);
  await expect(app.getByRole('button', { name: 'Старт' })).toBeVisible();
  await expect(app.locator('#server-name')).toContainText(`${META.city} (${META.colo})`);
  await expect(app.locator('#server-isp')).toHaveText(META.asOrganization);
  await expect(app.locator('#server-ip')).toHaveText(META.clientIp);
  expect(errors).toEqual([]);
});

test('«Стоп» під час підключення скасовує запуск', async ({ page }) => {
  // Спершу сервер недоступний, тож «Старт» шукає його знову — повільно
  let down = true;
  await mockCloudflare(page.context());
  await page.context().route('https://speed.cloudflare.com/__down?bytes=0*', async (route) => {
    if (down) return route.abort('connectionrefused');
    await new Promise((r) => setTimeout(r, 400));
    return route.fallback();
  });
  await page.goto('/');
  await expect(page.locator('.toast--error')).toBeVisible();
  down = false;

  await page.getByRole('button', { name: /^старт$/i }).click();
  await expect(page.locator('#gauge')).toHaveAttribute('data-phase', 'connecting');
  await page.locator('#btn-stop').click();
  await expect(page.getByRole('button', { name: /^ще раз$/i })).toBeVisible();

  // Сервер тим часом знайдено, але тест не стартує сам
  await expect(page.locator('#server-name')).toContainText('Cloudflare');
  await page.waitForTimeout(500);
  await expect(page.locator('#gauge')).toHaveAttribute('data-phase', 'idle');
  await expect(page.locator('body')).not.toHaveClass(/is-running/);

  // Наступний запуск працює як звичайно
  await page.getByRole('button', { name: /^ще раз$/i }).click();
  await expect(page.locator('#gauge')).not.toHaveAttribute('data-phase', 'idle');
});

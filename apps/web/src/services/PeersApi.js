/**
 * Медіани інших користувачів того самого провайдера (GET /api/analytics/providers).
 * Сам результат нікуди не надсилається: порівняння рахується в браузері.
 */

export const PEERS_DAYS = 30;

/**
 * Спершу шукає провайдера в місті користувача, а якщо там замало тестів — по всіх містах.
 * @param {{ isp: string, city?: string | null }} who city — лише за згодою на статистику
 * @param {string} base document.baseURI
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ city: string | null, row: import('../core/peers.js').ProviderRow } | null>}
 *   null — порівнювати нема з чим або сервер недоступний
 */
export async function fetchPeers({ isp, city = null }, base, fetchImpl = fetch) {
  try {
    for (const scope of city ? [city, null] : [null]) {
      const url = new URL('api/analytics/providers', base);
      url.searchParams.set('days', String(PEERS_DAYS));
      if (scope) url.searchParams.set('city', scope);
      const res = await fetchImpl(url.toString(), { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const row = (await res.json()).find((p) => p.isp === isp);
      if (row) return { city: scope, row };
    }
  } catch {
    /* сервер недоступний — просто не показуємо порівняння */
  }
  return null;
}

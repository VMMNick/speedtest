/**
 * Порівняння результату з іншими користувачами того самого провайдера.
 * Чисті функції: дані приносить services/PeersApi.js, показує ui/peersView.js.
 */

/** Різниця, менша за цей відсоток, — «як у більшості»: окремі тести й так коливаються в цих межах */
export const PEERS_SAME_PCT = 10;

/**
 * Upload тут навмисно немає: результати, збережені до 24.12.2026, його завищували,
 * і медіана за 30 днів була б несправедливою до нових тестів.
 */
const METRICS = /** @type {const} */ ([
  { metric: 'download', median: 'medianDownload', get: (r) => r.download?.mbps, higherIsBetter: true },
  { metric: 'ping', median: 'medianPing', get: (r) => r.ping?.median, higherIsBetter: false },
]);

/**
 * @typedef {{ isp: string, samples: number, medianDownload: number, medianPing: number }} ProviderRow
 * @typedef {object} PeerDelta
 * @property {'download' | 'ping'} metric
 * @property {number} value
 * @property {number} median
 * @property {number} pct  різниця з медіаною, % (зі знаком)
 * @property {'better' | 'worse' | 'same'} trend
 */

/**
 * @param {any} result
 * @param {ProviderRow} row
 * @returns {PeerDelta[]}
 */
export function comparePeers(result, row) {
  /** @type {PeerDelta[]} */
  const out = [];
  for (const { metric, median: key, get, higherIsBetter } of METRICS) {
    const value = get(result);
    const median = row[key];
    if (!Number.isFinite(value) || !Number.isFinite(median) || median <= 0) continue;
    const pct = ((value - median) / median) * 100;
    /** @type {PeerDelta['trend']} */
    let trend = 'same';
    if (Math.abs(pct) >= PEERS_SAME_PCT) trend = pct > 0 === higherIsBetter ? 'better' : 'worse';
    out.push({ metric, value, median, pct, trend });
  }
  return out;
}

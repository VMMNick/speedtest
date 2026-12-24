/**
 * Блок «Порівняно з іншими» в підсумку: download і пінг проти медіани свого провайдера.
 * Вантажиться окремим чанком після тесту й лише у збірках із сервером.
 */
import { comparePeers } from '../core/peers.js';
import { PEERS_DAYS } from '../services/PeersApi.js';
import { t } from '../i18n/index.js';
import { formatMbps, formatMs } from './format.js';

export { fetchPeers } from '../services/PeersApi.js';

const $ = (sel) => /** @type {HTMLElement} */ (document.querySelector(sel));
const el = (tag, className, textContent) => Object.assign(document.createElement(tag), { className, textContent });

/**
 * @param {import('../core/types.js').TestResult} result
 * @param {Awaited<ReturnType<typeof import('../services/PeersApi.js').fetchPeers>>} peers
 */
export function renderPeers(result, peers) {
  const box = $('#peers');
  const deltas = peers ? comparePeers(result, peers.row) : [];
  box.hidden = !deltas.length;
  if (!peers || !deltas.length) return;

  $('#peers-list').replaceChildren(
    ...deltas.map((d) => {
      const show = (x) =>
        d.metric === 'ping' ? `${formatMs(x)} ${t('unit.ms')}` : `${formatMbps(x)} ${t('unit.mbps')}`;
      const verdict =
        d.trend === 'same'
          ? t('peers.same')
          : d.pct >= 200 // «×20» читається краще, ніж «на 1900% вище»
            ? t('peers.times', { times: (d.value / d.median).toFixed(d.pct < 900 ? 1 : 0) })
            : t(d.pct > 0 ? 'peers.higher' : 'peers.lower', { pct: Math.abs(d.pct).toFixed(0) });
      const li = document.createElement('li');
      const badge = el('span', 'metric__delta', verdict);
      badge.dataset.trend = d.trend;
      li.append(
        el('span', 'peers__metric', t(`metric.${d.metric}`)),
        ' ',
        badge,
        ' ',
        el('span', 'peers__values', t('peers.values', { value: show(d.value), median: show(d.median) })),
      );
      return li;
    }),
  );
  $('#peers-note').textContent = t('peers.note', {
    isp: peers.row.isp,
    place: peers.city ?? t('peers.allCities'),
    days: PEERS_DAYS,
    count: peers.row.samples,
  });
}

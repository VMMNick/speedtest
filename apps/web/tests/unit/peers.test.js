import { describe, it, expect, vi } from 'vitest';
import { comparePeers } from '../../src/core/peers.js';
import { fetchPeers } from '../../src/services/PeersApi.js';

const row = { isp: 'Net', samples: 12, medianDownload: 200, medianUpload: 50, medianPing: 20 };
const result = (download, ping) => ({ download: { mbps: download }, ping: { median: ping } });
const trends = (r) => comparePeers(r, row).map((d) => [d.metric, Math.round(d.pct), d.trend]);

describe('comparePeers', () => {
  it('більший download і менший пінг — краще', () => {
    expect(trends(result(300, 10))).toEqual([
      ['download', 50, 'better'],
      ['ping', -50, 'better'],
    ]);
    expect(trends(result(100, 30))).toEqual([
      ['download', -50, 'worse'],
      ['ping', 50, 'worse'],
    ]);
  });

  it('різниця до 10% — «як у більшості»', () => {
    expect(trends(result(215, 18.5)).map(([, , trend]) => trend)).toEqual(['same', 'same']);
  });

  it('нульова медіана або відсутнє значення пропускаються', () => {
    expect(comparePeers(result(100, undefined), { ...row, medianDownload: 0 })).toEqual([]);
  });
});

describe('fetchPeers', () => {
  const base = 'https://app.test/';
  const api = (byCity) =>
    vi.fn(async (url) => Response.json(byCity[new URL(url).searchParams.get('city') ?? '*'] ?? []));

  it('спершу місто', async () => {
    const f = api({ Kyiv: [row], '*': [{ ...row, samples: 99 }] });
    expect(await fetchPeers({ isp: 'Net', city: 'Kyiv' }, base, f)).toEqual({ city: 'Kyiv', row });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('у місті замало тестів — усі міста', async () => {
    const f = api({ Kyiv: [{ ...row, isp: 'Other' }], '*': [row] });
    expect(await fetchPeers({ isp: 'Net', city: 'Kyiv' }, base, f)).toEqual({ city: null, row });
  });

  it('без міста (немає згоди) місто в запит не потрапляє', async () => {
    const f = api({ '*': [row] });
    await fetchPeers({ isp: 'Net' }, base, f);
    expect(f.mock.calls.map(([u]) => u)).toEqual(['https://app.test/api/analytics/providers?days=30']);
  });

  it('невідомий провайдер, помилка сервера чи мережі — null', async () => {
    expect(await fetchPeers({ isp: 'X' }, base, api({ '*': [row] }))).toBeNull();
    expect(await fetchPeers({ isp: 'Net' }, base, async () => new Response('', { status: 429 }))).toBeNull();
    const offline = async () => {
      throw new TypeError('offline');
    };
    expect(await fetchPeers({ isp: 'Net' }, base, offline)).toBeNull();
  });
});

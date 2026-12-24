/**
 * Redis для rate limit, кешу й токенів. Він необов'язковий: якщо недоступний, запити
 * обслуговуються без нього, тож команди мають падати одразу, а не чекати на перепідключення.
 * (Черга BullMQ має власні з'єднання з іншими правилами — див. jobs.js.)
 */
import { Redis } from 'ioredis';

/**
 * @param {string} url
 * @param {{ info: Function, warn: Function }} [log]
 */
export function createRedis(url, log = console) {
  const redis = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false, // немає з'єднання → помилка одразу, далі спрацьовує запасний варіант
    commandTimeout: 1_000, // з'єднання є, але Redis не відповідає
  });
  // Перепідключення триває у фоні — логуємо лише зміну стану, а не кожну спробу
  let down = false;
  redis.on('error', (err) => {
    if (!down) log.warn(`Redis недоступний, працюємо без нього (${err.message || /** @type {any} */ (err).code})`);
    down = true;
  });
  redis.on('ready', () => {
    if (down) log.info('Redis знову доступний');
    down = false;
  });
  return redis;
}

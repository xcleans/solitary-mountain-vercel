import { applyCors, EXILE_DAYS, KEYS, redis, redisConfigured } from './_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  let wilderness = 0;
  let robots = 0;
  let seed = { done: false };
  if (redisConfigured()) {
    try {
      const [marker, wCount, rCount] = await Promise.all([
        redis.get(KEYS.seeded),
        redis.scard(KEYS.exiledIndex),
        redis.scard(KEYS.robotIndex)
      ]);
      seed = { done: marker === 'world-v2' };
      wilderness = Number(wCount) || 0;
      robots = Number(rCount) || 0;
    } catch {
      wilderness = 0;
      robots = 0;
    }
  }
  return res.status(200).json({
    ok: true,
    service: 'fushan-vercel',
    version: '2.4.0',
    exileDays: EXILE_DAYS,
    store: redisConfigured(),
    wilderness,
    robots,
    seed
  });
}

import { seedWorldBatch } from './_lib/seed.js';
import { applyCors, EXILE_DAYS, KEYS, redis, redisConfigured } from './_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  let wilderness = 0;
  let robots = 0;
  let seed = { done: false };
  if (redisConfigured()) {
    try {
      seed = await seedWorldBatch();
      wilderness = Number(await redis.scard(KEYS.exiledIndex)) || 0;
      robots = Number(await redis.scard(KEYS.robotIndex)) || 0;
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

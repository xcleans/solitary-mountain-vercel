import { applyCors, checkRateLimit, KEYS, redis } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const seedKey = String(req.query.seed || '').slice(0, 32);
  if (!seedKey) return res.status(400).json({ ok: false, error: 'Missing seed' });

  if (req.method === 'GET') {
    const stones = (await redis.lrange(KEYS.visitors(seedKey), 0, 6)) || [];
    return res.status(200).json({ ok: true, stones });
  }
  if (req.method === 'POST') {
    const fromPlanetId = String(req.body?.fromPlanetId || 'FS-GUEST').slice(0, 32);
    await redis.lpush(KEYS.visitors(seedKey), { fromPlanetId, at: Date.now() });
    await redis.ltrim(KEYS.visitors(seedKey), 0, 6);
    const stones = (await redis.lrange(KEYS.visitors(seedKey), 0, 6)) || [];
    return res.status(200).json({ ok: true, stones });
  }
  return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
}

import { checkRateLimit, cleanId, KEYS, recordVisit, redis, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
    if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const seedKey = cleanId(req.query.seed, 16);
    if (!seedKey) return res.status(400).json({ ok: false, error: 'Missing seed' });

    if (req.method === 'GET') {
      const stones = (await redis.lrange(KEYS.visitors(seedKey), 0, 6)) || [];
      return res.status(200).json({ ok: true, stones });
    }
    if (req.method === 'POST') {
      const stones = await recordVisit(seedKey, req.body?.fromPlanetId || 'FS-GUEST');
      return res.status(200).json({ ok: true, stones });
    }
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  });
}

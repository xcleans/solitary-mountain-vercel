import { botStones } from '../_lib/bots.js';
import { applyCors, checkRateLimit, cleanId, KEYS, recordVisit, redis, redisConfigured, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  const seedKey = cleanId(req.query.seed, 16);
  if (!seedKey) return res.status(400).json({ ok: false, error: 'Missing seed' });
  if (!redisConfigured()) {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    const stones = botStones();
    if (req.method === 'POST') stones.unshift({ fromPlanetId: cleanId(req.body?.fromPlanetId) || 'FS-GUEST', at: Date.now() });
    return res.status(200).json({ ok: true, source: 'bot', stones: stones.slice(0, 7) });
  }
  await withStore(req, res, async () => {
    if (!(await checkRateLimit(req, 40, 'visitors'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    if (req.method === 'GET') {
      const stones = (await redis.lrange(KEYS.visitors(seedKey), 0, 6)) || [];
      if (!stones.length) return res.status(200).json({ ok: true, source: 'bot', stones: botStones() });
      return res.status(200).json({ ok: true, source: 'store', stones });
    }
    if (req.method === 'POST') {
      const stones = await recordVisit(seedKey, req.body?.fromPlanetId || 'FS-GUEST', req.body?.clientId);
      return res.status(200).json({ ok: true, stones });
    }
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  });
}

import crypto from 'crypto';
import { applyCors, checkRateLimit, cleanId, cleanText, KEYS, redis, redisConfigured, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });

  const toPlanetId = cleanId(req.body?.toPlanetId);
  const fromPlanetId = cleanId(req.body?.fromPlanetId);
  const lanternId = cleanId(req.body?.lanternId, 48);
  const preview = cleanText(req.body?.preview, 40);

  if (!toPlanetId || !fromPlanetId || toPlanetId === fromPlanetId) {
    return res.status(400).json({ ok: false, error: 'Invalid echo target' });
  }

  if (!redisConfigured()) {
    return res.status(200).json({ ok: true, source: 'bot', echoed: true });
  }

  await withStore(req, res, async () => {
    if (!(await checkRateLimit(req, 30, 'echo'))) {
      return res.status(429).json({ ok: false, error: 'Too many requests' });
    }
    const key = KEYS.inbox(toPlanetId);
    const entry = {
      id: `echo_${crypto.randomBytes(4).toString('hex')}`,
      type: 'echo',
      fromPlanetId,
      lanternId,
      preview,
      at: Date.now()
    };
    await redis.lpush(key, entry);
    await redis.ltrim(key, 0, 29);
    await redis.expire(key, 14 * 86400);
    return res.status(200).json({ ok: true, echoed: true, entry });
  });
}

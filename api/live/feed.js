import { applyCors, checkRateLimit, cleanId, KEYS, redis, redisConfigured } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  const now = Date.now();
  if (!redisConfigured()) return res.status(200).json({ ok: true, source: 'bot', now, events: [] });
  if (!(await checkRateLimit(req, 45, 'live'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const since = Number(req.query.since);
  const cursor = Number.isFinite(since) ? since : now - 8000;
  const clientId = cleanId(req.query.client, 24);
  try {
    const list = (await redis.lrange(KEYS.live, 0, 80)) || [];
    const events = list
      .filter((event) => event && event.at > cursor && (!clientId || event.clientId !== clientId))
      .sort((a, b) => a.at - b.at)
      .slice(-30)
      .map((event) => ({
        id: event.id,
        type: event.type,
        at: event.at,
        fromPlanetId: event.fromPlanetId || '',
        seed: event.seed || '',
        planetId: event.planetId || '',
        need: event.need || '',
        text: event.text || ''
      }));
    return res.status(200).json({ ok: true, source: 'store', now, events });
  } catch {
    return res.status(200).json({ ok: true, source: 'store', now, events: [] });
  }
}

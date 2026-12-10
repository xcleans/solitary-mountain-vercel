import { applyCors, checkRateLimit, cleanId, KEYS, redis, redisConfigured } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  const now = Date.now();

  // 晨雾来信汇总：mode=inbox 复用同一函数
  if (req.query?.mode === 'inbox') {
    const planetId = cleanId(req.query?.planetId);
    const seed = cleanId(req.query?.seed);
    const twinSeed = cleanId(req.query?.twinSeed);
    const since = Math.max(0, Number(req.query?.since || 0));
    if (!planetId) return res.status(400).json({ ok: false, error: 'Missing planetId' });
    if (!redisConfigured()) {
      return res.status(200).json({ ok: true, source: 'bot', echoes: [], visitors: [], twinPulses: [], now });
    }
    if (!(await checkRateLimit(req, 30, 'inbox'))) {
      return res.status(429).json({ ok: false, error: 'Too many requests' });
    }
    try {
      const [rawEchoes, rawVisitors, rawPulses] = await Promise.all([
        redis.lrange(KEYS.inbox(planetId), 0, 29),
        seed ? redis.lrange(KEYS.visitors(seed), 0, 6) : Promise.resolve([]),
        twinSeed ? redis.lrange(KEYS.twinPulse(twinSeed), 0, 19) : Promise.resolve([])
      ]);
      const echoes = (rawEchoes || [])
        .filter((e) => e && Number(e.at || 0) > since && e.fromPlanetId !== planetId)
        .slice(0, 8);
      const visitors = (rawVisitors || [])
        .filter((v) => v && Number(v.at || 0) > since && v.fromPlanetId !== planetId)
        .slice(0, 5);
      const twinPulses = (rawPulses || [])
        .filter((p) => p && Number(p.at || 0) > since && p.fromPlanetId !== planetId)
        .slice(0, 5);
      return res.status(200).json({ ok: true, echoes, visitors, twinPulses, now });
    } catch {
      return res.status(200).json({ ok: true, echoes: [], visitors: [], twinPulses: [], now });
    }
  }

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

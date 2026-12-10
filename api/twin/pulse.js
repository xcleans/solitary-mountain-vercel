import { botPulse } from '../_lib/bots.js';
import { applyCors, checkRateLimit, cleanId, cleanText, KEYS, pushPulse, redis, redisConfigured, withStore } from '../_lib/vault.js';

const TYPES = new Set(['meteor', 'lantern', 'fold', 'guqin']);

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method === 'GET') {
    const twinSeed = cleanId(req.query.twinSeed, 32);
    if (!twinSeed) return res.status(400).json({ ok: false, error: 'Missing twinSeed' });
    if (!redisConfigured()) return res.status(200).json({ ok: true, source: 'bot', pulse: botPulse() });
    if (!(await checkRateLimit(req, 30, 'twin-poll'))) return res.status(429).json({ ok: false, error: 'Too many requests' });
    try {
      const pulses = (await redis.lrange(KEYS.twinPulse(twinSeed), 0, 0)) || [];
      return res.status(200).json({ ok: true, source: 'store', pulse: pulses[0] || null });
    } catch {
      return res.status(200).json({ ok: true, pulse: null });
    }
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  const twinSeed = cleanId(req.body?.twinSeed, 32);
  if (!twinSeed) return res.status(400).json({ ok: false, error: 'Missing twinSeed' });
  const type = TYPES.has(req.body?.type) ? req.body.type : 'meteor';
  const pulse = {
    fromPlanetId: cleanId(req.body?.planetId) || 'FS-GUEST',
    type,
    note: cleanText(req.body?.note, 18),
    at: Date.now(),
    clientId: cleanId(req.body?.clientId, 24)
  };
  if (!redisConfigured()) {
    return res.status(200).json({ ok: true, source: 'bot', echoed: true, pulse, pulses: [botPulse(), pulse] });
  }
  await withStore(req, res, async () => {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req, 30, 'twin-send'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const pulses = await pushPulse(twinSeed, pulse);
    return res.status(200).json({ ok: true, echoed: true, pulse, pulses });
  });
}

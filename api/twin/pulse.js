import { applyCors, checkRateLimit, KEYS, redis } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const { twinSeed, planetId, type } = req.body || {};
  const key = String(twinSeed || '').slice(0, 32);
  const pulse = { fromPlanetId: String(planetId || ''), type: String(type || 'meteor'), at: Date.now() };
  await redis.set(KEYS.twinPulse(key), pulse, { ex: 3600 });
  return res.status(200).json({ ok: true, echoed: true, pulse });
}

import { applyCors, checkRateLimit, decryptAtRest, KEYS, redis } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  const { targetPlanetId, relicId } = req.body || {};
  const planet = await redis.get(KEYS.planet(targetPlanetId));
  if (!planet || !planet.exiled) return res.status(404).json({ ok: false, error: 'Exiled planet not found' });

  const relic = (planet.relics || []).find((r) => r.id === relicId && !r.claimed);
  if (!relic) return res.status(409).json({ ok: false, error: 'Relic already claimed' });

  relic.claimed = true;
  await redis.set(KEYS.planet(targetPlanetId), planet);

  return res.status(200).json({
    ok: true,
    relic: { id: relic.id, name: relic.name, note: decryptAtRest(relic.noteEnc), fromPlanetId: planet.planetId }
  });
}

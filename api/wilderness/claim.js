import { checkRateLimit, cleanId, decryptAtRest, KEYS, recordVisit, redis, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req, 30))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const targetPlanetId = cleanId(req.body?.targetPlanetId);
    const relicId = cleanId(req.body?.relicId, 64);
    const fromPlanetId = cleanId(req.body?.fromPlanetId);
    if (!targetPlanetId || !relicId) return res.status(400).json({ ok: false, error: 'Missing target' });

    const planet = await redis.get(KEYS.planet(targetPlanetId));
    if (!planet || !planet.exiled) return res.status(404).json({ ok: false, error: 'Exiled planet not found' });

    const relic = (planet.relics || []).find((r) => r.id === relicId && !r.claimed);
    if (!relic) return res.status(409).json({ ok: false, error: 'Relic already claimed' });

    relic.claimed = true;
    await redis.set(KEYS.planet(targetPlanetId), planet);
    if (fromPlanetId && planet.seed) await recordVisit(planet.seed, fromPlanetId);

    return res.status(200).json({
      ok: true,
      relic: { id: relic.id, name: relic.name, note: decryptAtRest(relic.noteEnc), fromPlanetId: planet.planetId }
    });
  });
}

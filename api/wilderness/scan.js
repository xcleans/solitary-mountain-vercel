import { checkRateLimit, cleanId, decryptAtRest, ensureSeeded, EXILE_DAYS, KEYS, recordVisit, redis, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    await ensureSeeded();
    const ids = ((await redis.smembers(KEYS.exiledIndex)) || []).slice(0, 24);
    const now = Date.now();
    const planets = [];

    for (const id of ids) {
      const p = await redis.get(KEYS.planet(id));
      if (!p || !p.exiled) continue;
      const relics = (p.relics || [])
        .filter((r) => !r.claimed)
        .map((r) => ({ id: r.id, name: r.name, note: decryptAtRest(r.noteEnc) }));
      if (relics.length > 0) {
        planets.push({
          planetId: p.planetId,
          seed: p.seed,
          daysAdrift: Math.max(EXILE_DAYS, Math.floor((now - (p.exiledAt || now)) / 86400000)),
          relics
        });
      }
    }

    const fromPlanetId = cleanId(req.query?.fromPlanetId || req.body?.fromPlanetId);
    const visitSeed = cleanId(req.query?.visitSeed || req.body?.visitSeed, 16);
    if (fromPlanetId && visitSeed) await recordVisit(visitSeed, fromPlanetId);

    return res.status(200).json({ ok: true, planets });
  });
}

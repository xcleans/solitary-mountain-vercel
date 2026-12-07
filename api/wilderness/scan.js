import { applyCors, checkRateLimit, decryptAtRest, ensureSeeded, EXILE_DAYS, KEYS, redis } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (!(await checkRateLimit(req))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  await ensureSeeded();
  const ids = (await redis.smembers(KEYS.exiledIndex)) || [];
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
  return res.status(200).json({ ok: true, planets });
}

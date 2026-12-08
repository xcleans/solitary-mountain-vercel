import { botPlanets } from '../_lib/bots.js';
import { applyCors, checkRateLimit, EXILE_DAYS, KEYS, maybeSpawnIrregularRelic, publicRelic, redis, redisConfigured, spawnConfigFromQuery } from '../_lib/vault.js';

function asList(value) {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function present(planet, now) {
  const relics = (planet.relics || [])
    .filter((relic) => !relic.claimed)
    .map(publicRelic);
  const exiled = Boolean(planet.exiled && relics.length);
  return {
    planetId: planet.planetId,
    seed: Number(planet.seed || 0),
    exiled,
    daysAdrift: exiled ? Math.max(EXILE_DAYS, Math.floor((now - (planet.exiledAt || now)) / 86400000)) : 0,
    relicCount: relics.length,
    relics: exiled ? relics : []
  };
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  if (!redisConfigured()) {
    const planets = botPlanets().map((planet) => ({
      planetId: planet.planetId,
      seed: planet.seed,
      exiled: true,
      daysAdrift: planet.daysAdrift,
      relicCount: planet.relics.length,
      relics: planet.relics
    }));
    return res.status(200).json({ ok: true, source: 'bot', planets });
  }
  if (!(await checkRateLimit(req, 30))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  try {
    const wild = asList(await redis.srandmember(KEYS.exiledIndex, 36));
    const robots = asList(await redis.srandmember(KEYS.robotIndex, 12));
    const ids = [...new Set([...wild, ...robots])];
    const now = Date.now();
    const spawnOverride = spawnConfigFromQuery(req.query || {});
    const planets = [];
    for (const id of ids) {
      const planet = await redis.get(KEYS.planet(id));
      if (!planet) continue;
      if (planet.exiled && maybeSpawnIrregularRelic(planet, now, spawnOverride)) {
        await redis.set(KEYS.planet(planet.planetId), planet);
      }
      planets.push(present(planet, now));
    }
    return res.status(200).json({ ok: true, source: 'store', planets });
  } catch {
    return res.status(503).json({ ok: false, error: 'Store unavailable' });
  }
}

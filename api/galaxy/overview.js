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
  if (!(await checkRateLimit(req, 30, 'galaxy'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

  try {
    const wild = asList(await redis.srandmember(KEYS.exiledIndex, 36));
    const robots = asList(await redis.srandmember(KEYS.robotIndex, 12));
    const ids = [...new Set([...wild, ...robots])];
    const now = Date.now();
    const spawnCfg = spawnConfigFromQuery(req.query);
    const rawPlanets = ids.length ? ((await redis.mget(...ids.map((id) => KEYS.planet(id)))) || []) : [];
    const planets = [];
    const writes = [];
    for (const planet of rawPlanets) {
      if (!planet) continue;
      if (planet.exiled && maybeSpawnIrregularRelic(planet, now, spawnCfg)) {
        writes.push(redis.set(KEYS.planet(planet.planetId), planet));
      }
      const presented = present(planet, now);
      if (planet.exiled && presented.relicCount === 0) {
        writes.push(redis.srem(KEYS.exiledIndex, planet.planetId));
        writes.push(redis.sadd(KEYS.emptyExiledIndex, planet.planetId));
      }
      planets.push(presented);
    }
    if (writes.length) await Promise.all(writes);
    return res.status(200).json({ ok: true, source: 'store', planets });
  } catch {
    return res.status(503).json({ ok: false, error: 'Store unavailable' });
  }
}

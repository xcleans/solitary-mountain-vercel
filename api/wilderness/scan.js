import { botPlanets, liveWilderness } from '../_lib/bots.js';
import { persistLiveWilderness } from '../_lib/seed.js';
import { applyCors, checkRateLimit, cleanId, ensureBotWorld, EXILE_DAYS, KEYS, maybeSpawnIrregularRelic, publicRelic, recordVisit, redis, redisConfigured, withStore } from '../_lib/vault.js';

function shuffle(list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const swap = copy[i];
    copy[i] = copy[j];
    copy[j] = swap;
  }
  return copy;
}

async function fromStore(req) {
  if (req.method !== 'GET' && req.method !== 'POST') return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  if (!(await checkRateLimit(req, 30, 'scan'))) return { status: 429, body: { ok: false, error: 'Too many requests' } };

  await ensureBotWorld();
  const sampled = await redis.srandmember(KEYS.exiledIndex, 24);
  const ids = Array.isArray(sampled) ? sampled : sampled ? [sampled] : [];
  const now = Date.now();
  const rawPlanets = ids.length ? ((await redis.mget(...ids.map((id) => KEYS.planet(id)))) || []) : [];
  const planets = [];
  const writes = [];
  for (const planet of rawPlanets) {
    if (!planet || !planet.exiled) continue;
    if (maybeSpawnIrregularRelic(planet, now)) writes.push(redis.set(KEYS.planet(planet.planetId), planet));
    const relics = (planet.relics || [])
      .filter((relic) => !relic.claimed)
      .map(publicRelic);
    if (!relics.length) continue;
    planets.push({
      planetId: planet.planetId,
      seed: planet.seed,
      daysAdrift: Math.max(EXILE_DAYS, Math.floor((now - (planet.exiledAt || now)) / 86400000)),
      need: planet.need || '',
      relics
    });
  }
  if (writes.length) await Promise.all(writes);

  const born = await persistLiveWilderness();
  const ordered = shuffle(planets);
  if (born) ordered.unshift(born);

  const fromPlanetId = cleanId(req.query?.fromPlanetId || req.body?.fromPlanetId);
  const visitSeed = cleanId(req.query?.visitSeed || req.body?.visitSeed, 16);
  if (fromPlanetId && visitSeed) await recordVisit(visitSeed, fromPlanetId);
  return { status: 200, body: { ok: true, source: 'store', planets: ordered } };
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (!redisConfigured()) {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    const planets = botPlanets();
    const born = liveWilderness();
    planets.unshift({ ...born, live: true });
    return res.status(200).json({ ok: true, source: 'bot', planets });
  }
  await withStore(req, res, async () => {
    const result = await fromStore(req);
    return res.status(result.status).json(result.body);
  });
}

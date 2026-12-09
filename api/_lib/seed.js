import { ROBOT_COUNT, WILDERNESS_COUNT, liveRobot, liveWilderness, robotLantern, robotPlanet, wildernessPlanet } from './bots.js';
import { encryptAtRest, KEYS, publicRelic, publishLive, RELIC_POOL, redis, redisConfigured } from './vault.js';

const CURSOR = 'fushan:init:cursor';
const TOTAL = WILDERNESS_COUNT + ROBOT_COUNT;

function seal(planet, now, ownerHash, exiled) {
  return {
    planetId: planet.planetId,
    seed: planet.seed,
    ownerHash,
    kind: planet.kind,
    exiled,
    exiledAt: exiled ? now - planet.daysAdrift * 86400000 : 0,
    lastSeenAt: now - (exiled ? planet.daysAdrift : 1) * 86400000,
    encryptedSnapshot: '',
    need: planet.need,
    relics: (planet.relics || []).map((relic, index) => {
      const catalog = RELIC_POOL[(index + (planet.seed || 0)) % RELIC_POOL.length];
      const useCatalog = !relic.kind;
      const picked = useCatalog ? catalog : relic;
      return {
        id: useCatalog ? `${catalog.id}_${planet.seed}_${index}` : relic.id,
        kind: picked.kind || 'amber_bottle',
        name: picked.name,
        noteEnc: encryptAtRest(picked.note),
        claimed: false
      };
    })
  };
}

const LIVE_CAP = 5000;

export async function persistLiveWilderness() {
  if (!redisConfigured()) return null;
  if ((Number(await redis.scard(KEYS.exiledIndex)) || 0) >= LIVE_CAP) return null;
  const planet = liveWilderness();
  const now = Date.now();
  const stored = seal(planet, now, `bot:live:${planet.planetId}`, true);
  await Promise.all([
    redis.set(KEYS.planet(planet.planetId), stored),
    redis.sadd(KEYS.planetsIndex, planet.planetId),
    redis.sadd(KEYS.exiledIndex, planet.planetId)
  ]);
  await publishLive({ type: 'planet', planetId: planet.planetId, seed: planet.seed, need: planet.need, clientId: 'live' });
  return {
    planetId: planet.planetId,
    seed: planet.seed,
    daysAdrift: planet.daysAdrift,
    need: planet.need,
    live: true,
    relics: (stored.relics || []).map(publicRelic)
  };
}

export async function persistLiveRobot() {
  if (!redisConfigured()) return null;
  if ((Number(await redis.scard(KEYS.robotIndex)) || 0) >= LIVE_CAP) return null;
  const planet = liveRobot();
  const now = Date.now();
  const stored = seal(planet, now, `bot:live:${planet.planetId}`, false);
  await Promise.all([
    redis.set(KEYS.planet(planet.planetId), stored),
    redis.sadd(KEYS.planetsIndex, planet.planetId),
    redis.sadd(KEYS.robotIndex, planet.planetId),
    redis.lpush(KEYS.lanterns, {
      id: `lan_live_${planet.planetId.slice(5, 11)}`,
      fromPlanetId: planet.planetId,
      textEnc: encryptAtRest(planet.need),
      createdAt: now,
      bot: true
    })
  ]);
  await redis.ltrim(KEYS.lanterns, 0, 299);
  await publishLive({ type: 'lantern', fromPlanetId: planet.planetId, text: planet.need, clientId: 'live' });
  return { fromPlanetId: planet.planetId, text: planet.need, createdAt: now, live: true };
}

// 建世完成后在当前函数实例内记住结果，热实例后续请求连一次 Redis GET 都不再发生
let worldSeededInInstance = false;

export async function seedWorldBatch(size = 25) {
  if (!redisConfigured()) return { done: false, skipped: true };
  if (worldSeededInInstance) return { done: true };
  if ((await redis.get(KEYS.seeded)) === 'world-v2') {
    worldSeededInInstance = true;
    return { done: true };
  }
  let cursor = Number(await redis.get(CURSOR)) || 0;
  if (cursor >= TOTAL) {
    const first = await redis.set('fushan:init:lanterns', '1', { nx: true });
    if (first) {
      const now = Date.now();
      const pipe = redis.pipeline();
      for (let i = 0; i < 200; i++) {
        const lantern = robotLantern(i);
        pipe.lpush(KEYS.lanterns, {
          id: `lan_bot_${String(i).padStart(4, '0')}`,
          fromPlanetId: lantern.fromPlanetId,
          textEnc: encryptAtRest(lantern.text),
          createdAt: now - 3600 * 1000,
          bot: true
        });
      }
      await pipe.exec();
    }
    await redis.set(KEYS.seeded, 'world-v2');
    worldSeededInInstance = true;
    return { done: true, cursor };
  }

  const now = Date.now();
  const pipe = redis.pipeline();
  const end = Math.min(TOTAL, cursor + size);
  for (let index = cursor; index < end; index++) {
    if (index < WILDERNESS_COUNT) {
      const planet = wildernessPlanet(index);
      pipe.set(KEYS.planet(planet.planetId), seal(planet, now, `bot:wilderness:${planet.planetId}`, true));
      pipe.sadd(KEYS.planetsIndex, planet.planetId);
      pipe.sadd(KEYS.exiledIndex, planet.planetId);
    } else {
      const planet = robotPlanet(index - WILDERNESS_COUNT);
      pipe.set(KEYS.planet(planet.planetId), seal(planet, now, `bot:robot:${planet.planetId}`, false));
      pipe.sadd(KEYS.planetsIndex, planet.planetId);
      pipe.sadd(KEYS.robotIndex, planet.planetId);
    }
  }
  pipe.set(CURSOR, end);
  await pipe.exec();
  return { done: false, cursor: end, total: TOTAL };
}

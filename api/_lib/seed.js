import { ROBOT_COUNT, WILDERNESS_COUNT, robotLantern, robotPlanet, wildernessPlanet } from './bots.js';
import { encryptAtRest, KEYS, redis, redisConfigured } from './vault.js';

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
    relics: (planet.relics || []).map((relic) => ({
      id: relic.id,
      name: relic.name,
      noteEnc: encryptAtRest(relic.note),
      claimed: false
    }))
  };
}

export async function seedWorldBatch(size = 25) {
  if (!redisConfigured()) return { done: false, skipped: true };
  if ((await redis.get(KEYS.seeded)) === 'world-v2') return { done: true };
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

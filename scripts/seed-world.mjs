import crypto from 'crypto';
import { Redis } from '@upstash/redis';
import { ROBOT_COUNT, WILDERNESS_COUNT, robotLantern, robotPlanet, wildernessPlanet } from '../api/_lib/bots.js';

const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const masterHex = process.env.FUSHAN_MASTER_KEY || '';
if (!url || !token || masterHex.length < 64) {
  console.error('missing redis or master key');
  process.exit(1);
}
const master = Buffer.from(masterHex.slice(0, 64), 'hex');
const redis = new Redis({ url, token });

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', master, iv);
  const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${enc.toString('hex')}`;
}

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
      noteEnc: encrypt(relic.note),
      claimed: false
    }))
  };
}

async function writeBatch(commands) {
  const pipe = redis.pipeline();
  for (const [name, key, value] of commands) {
    if (name === 'set') pipe.set(key, value);
    else if (name === 'sadd') pipe.sadd(key, value);
    else if (name === 'lpush') pipe.lpush(key, value);
  }
  await pipe.exec();
}

const now = Date.now();
const batch = [];
let wilderness = 0;
let robots = 0;
async function flush(force = false) {
  if (!force && batch.length < 80) return;
  if (!batch.length) return;
  const chunk = batch.splice(0, batch.length);
  await writeBatch(chunk);
}

for (let i = 0; i < WILDERNESS_COUNT; i++) {
  const planet = wildernessPlanet(i);
  const stored = seal(planet, now, `bot:wilderness:${planet.planetId}`, true);
  batch.push(['set', `fushan:planet:${planet.planetId}`, stored]);
  batch.push(['sadd', 'fushan:planets:index', planet.planetId]);
  batch.push(['sadd', 'fushan:exiled:index', planet.planetId]);
  wilderness += 1;
  await flush();
}
for (let i = 0; i < ROBOT_COUNT; i++) {
  const planet = robotPlanet(i);
  const stored = seal(planet, now, `bot:robot:${planet.planetId}`, false);
  batch.push(['set', `fushan:planet:${planet.planetId}`, stored]);
  batch.push(['sadd', 'fushan:planets:index', planet.planetId]);
  batch.push(['sadd', 'fushan:robots:index', planet.planetId]);
  robots += 1;
  await flush();
}
for (let i = 0; i < 200; i++) {
  const lantern = robotLantern(i);
  batch.push(['lpush', 'fushan:lanterns', {
    id: `lan_bot_${String(i).padStart(4, '0')}`,
    fromPlanetId: lantern.fromPlanetId,
    textEnc: encrypt(lantern.text),
    createdAt: now - 3600 * 1000,
    bot: true
  }]);
  await flush();
}
batch.push(['set', 'fushan:init:seeded', 'world-v2']);
await flush(true);
const wildCount = await redis.scard('fushan:exiled:index');
const robotCount = await redis.scard('fushan:robots:index');
console.log(`seeded wilderness=${wilderness} robots=${robots} stored_wild=${wildCount} stored_robots=${robotCount}`);

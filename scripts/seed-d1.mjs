import fs from 'fs';
import path from 'path';

function loadLocalEnv() {
  for (const name of ['.env.local', '.env']) {
    const file = path.resolve(process.cwd(), name);
    if (!fs.existsSync(file)) continue;
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}

loadLocalEnv();

const { ROBOT_COUNT, WILDERNESS_COUNT, robotLantern, robotPlanet, wildernessPlanet } = await import('../api/_lib/bots.js');
const { encryptAtRest, KEYS, RELIC_POOL, redis, redisConfigured } = await import('../api/_lib/vault.js');

function sqlStr(v) {
  return `'${String(v ?? '').replace(/'/g, "''")}'`;
}

const outPath = process.argv[2] || '/tmp/fushan_d1_seed.sql';
const now = Date.now();
const stmts = [];

for (let i = 0; i < WILDERNESS_COUNT; i++) {
  const p = wildernessPlanet(i);
  const relics = (p.relics || []).map((relic, idx) => {
    const catalog = RELIC_POOL[(idx + (p.seed || 0)) % RELIC_POOL.length];
    const useCatalog = !relic.kind;
    const picked = useCatalog ? catalog : relic;
    return {
      id: useCatalog ? `${catalog.id}_${p.seed}_${idx}` : relic.id,
      kind: picked.kind || 'amber_bottle',
      name: picked.name,
      noteEnc: encryptAtRest(picked.note),
      claimed: false
    };
  });
  const exiledAt = now - p.daysAdrift * 86400000;
  stmts.push(
    `INSERT OR IGNORE INTO planets (planet_id, seed, owner_hash, kind, exiled, exiled_at, last_seen_at, encrypted_snapshot, need, relics_json, unclaimed_count) VALUES (${sqlStr(p.planetId)}, ${Number(p.seed)}, ${sqlStr(`bot:wilderness:${p.planetId}`)}, 'wilderness', 1, ${exiledAt}, ${exiledAt}, '', ${sqlStr(p.need || '')}, ${sqlStr(JSON.stringify(relics))}, ${relics.length});`
  );
}

for (let i = 0; i < ROBOT_COUNT; i++) {
  const p = robotPlanet(i);
  const lastSeen = now - 86400000;
  stmts.push(
    `INSERT OR IGNORE INTO planets (planet_id, seed, owner_hash, kind, exiled, exiled_at, last_seen_at, encrypted_snapshot, need, relics_json, unclaimed_count) VALUES (${sqlStr(p.planetId)}, ${Number(p.seed)}, ${sqlStr(`bot:robot:${p.planetId}`)}, 'robot', 0, 0, ${lastSeen}, '', ${sqlStr(p.need || '')}, '[]', 0);`
  );
}

for (let i = 0; i < 200; i++) {
  const l = robotLantern(i);
  stmts.push(
    `INSERT OR IGNORE INTO lanterns (id, from_planet_id, text_enc, is_bot, created_at) VALUES (${sqlStr(`lan_bot_${String(i).padStart(4, '0')}`)}, ${sqlStr(l.fromPlanetId)}, ${sqlStr(encryptAtRest(l.text))}, 1, ${now - 3600000});`
  );
}

// 顺手迁移 Redis 中已绑定的真实用户浮山（不丢失任何真实用户记录）
let migratedUsers = 0;
if (redisConfigured()) {
  try {
    const activeIds = (await redis.smembers(KEYS.activeIndex)) || [];
    const userIds = activeIds.filter((id) => id && !String(id).startsWith('FS-R') && !String(id).startsWith('FS-W'));
    if (userIds.length) {
      const records = (await redis.mget(...userIds.map((id) => KEYS.planet(id)))) || [];
      for (const p of records) {
        if (!p || !p.planetId || !p.ownerHash) continue;
        stmts.push(
          `INSERT OR REPLACE INTO planets (planet_id, seed, owner_hash, kind, exiled, exiled_at, last_seen_at, encrypted_snapshot, need, relics_json, unclaimed_count) VALUES (${sqlStr(p.planetId)}, ${Number(p.seed || 0)}, ${sqlStr(p.ownerHash)}, 'user', ${p.exiled ? 1 : 0}, ${Number(p.exiledAt || 0)}, ${Number(p.lastSeenAt || now)}, ${sqlStr(p.encryptedSnapshot || '')}, '', '[]', 0);`
        );
        migratedUsers += 1;
      }
    }
  } catch (err) {
    console.warn('[seed-d1] Redis user migration skipped:', err.message);
  }
}

stmts.push(`INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', 'world-v2');`);

fs.writeFileSync(outPath, stmts.join('\n') + '\n', 'utf8');
console.log(`Generated ${stmts.length} SQL statements (${migratedUsers} real user planets migrated) -> ${outPath}`);

import crypto from 'crypto';
import {
  cleanId,
  cleanText,
  decryptAtRest,
  encryptAtRest,
  EXILE_DAYS,
  EXILE_MS,
  maybeSpawnIrregularRelic,
  publicRelic,
  signSessionToken,
  spawnConfigFromQuery,
  verifySessionToken
} from '../../api/_lib/vault.js';
import { pickBotLantern } from '../../api/_lib/bots.js';
import {
  buildViewportChunksResponse,
  deriveHexChunkSpec,
  hexKey,
  hexNeighbors,
  validateChunkUnlock
} from '../../api/_lib/hexRange.js';
import {
  applyWorldMutation,
  createDefaultBlueprint,
  resolveMoodBiome,
  sanitizeBlueprintForClient,
  WORLD_FEATURE_FLAGS
} from '../../api/_lib/worldBlueprint.js';

function parseRelics(jsonStr) {
  try {
    const arr = JSON.parse(jsonStr || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function presentPlanet(row, now) {
  const relics = parseRelics(row.relics_json)
    .filter((r) => !r.claimed)
    .map(publicRelic);
  const exiled = Boolean(row.exiled && relics.length > 0);
  return {
    planetId: row.planet_id,
    seed: Number(row.seed || 0),
    exiled,
    daysAdrift: exiled ? Math.max(EXILE_DAYS, Math.floor((now - (Number(row.exiled_at) || now)) / 86400000)) : 0,
    relicCount: relics.length,
    relics: exiled ? relics : []
  };
}

export async function handleD1Health(env) {
  const cacheKey = 'health:v1';
  if (env.CACHE) {
    const cached = await env.CACHE.get(cacheKey, 'json').catch(() => null);
    if (cached) return { status: 200, body: cached };
  }
  const [wRow, rRow, mRow] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS c FROM planets WHERE exiled = 1 AND unclaimed_count > 0').first(),
    env.DB.prepare("SELECT COUNT(*) AS c FROM planets WHERE kind = 'robot'").first(),
    env.DB.prepare("SELECT value FROM meta WHERE key = 'seeded'").first()
  ]);
  const payload = {
    ok: true,
    service: 'fushan-edge-d1',
    version: '3.0.0',
    backend: 'cloudflare-d1',
    exileDays: EXILE_DAYS,
    store: true,
    wilderness: Number(wRow?.c || 0),
    robots: Number(rRow?.c || 0),
    seed: { done: mRow?.value === 'world-v2' }
  };
  if (env.CACHE) {
    await env.CACHE.put(cacheKey, JSON.stringify(payload), { expirationTtl: 30 }).catch(() => {});
  }
  return { status: 200, body: payload };
}

export async function handleD1GalaxyOverview(env, url) {
  const hasCustomSpawn = url.searchParams.has('chance') || url.searchParams.has('intervalMs') || url.searchParams.has('max');
  const cacheKey = 'galaxy:overview:v1';
  if (!hasCustomSpawn && env.CACHE) {
    const cached = await env.CACHE.get(cacheKey, 'json').catch(() => null);
    if (cached) return { status: 200, body: cached };
  }

  const now = Date.now();
  const query = Object.fromEntries(url.searchParams.entries());
  const spawnCfg = spawnConfigFromQuery(query);

  const [wildRes, robotRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM planets WHERE exiled = 1 AND unclaimed_count > 0 ORDER BY RANDOM() LIMIT 36').all(),
    env.DB.prepare("SELECT * FROM planets WHERE kind = 'robot' ORDER BY RANDOM() LIMIT 12").all()
  ]);

  const rows = [...(wildRes.results || []), ...(robotRes.results || [])];
  const planets = [];
  const updates = [];

  for (const row of rows) {
    const relics = parseRelics(row.relics_json);
    const pObj = {
      planetId: row.planet_id,
      exiled: Boolean(row.exiled),
      relics,
      lastIrregularSpawnAt: Number(row.last_irregular_spawn_at || 0)
    };
    if (pObj.exiled && maybeSpawnIrregularRelic(pObj, now, spawnCfg)) {
      const unclaimed = pObj.relics.filter((r) => !r.claimed).length;
      row.relics_json = JSON.stringify(pObj.relics);
      row.unclaimed_count = unclaimed;
      updates.push(
        env.DB.prepare('UPDATE planets SET relics_json = ?, unclaimed_count = ?, last_irregular_spawn_at = ? WHERE planet_id = ?')
          .bind(row.relics_json, unclaimed, now, row.planet_id)
      );
    }
    planets.push(presentPlanet(row, now));
  }

  if (updates.length) await env.DB.batch(updates);

  const payload = { ok: true, source: 'd1', planets };
  if (!hasCustomSpawn && env.CACHE) {
    await env.CACHE.put(cacheKey, JSON.stringify(payload), { expirationTtl: 20 }).catch(() => {});
  }
  return { status: 200, body: payload };
}

export async function handleD1PlanetBind(env, body) {
  const ownerHash = cleanText(body?.ownerHash, 128).toLowerCase();
  if (!/^[a-f0-9]{32,128}$/.test(ownerHash)) return { status: 400, body: { ok: false, error: 'Invalid ownerHash' } };
  const snapshot = cleanText(body?.encryptedSnapshot, 64000);
  const now = Date.now();

  const existing = await env.DB.prepare('SELECT * FROM planets WHERE owner_hash = ?').bind(ownerHash).first();
  if (existing) {
    const nextSnap = snapshot || existing.encrypted_snapshot || '';
    await env.DB.prepare('UPDATE planets SET last_seen_at = ?, exiled = 0, encrypted_snapshot = ? WHERE planet_id = ?')
      .bind(now, nextSnap, existing.planet_id)
      .run();
    return {
      status: 200,
      body: {
        ok: true,
        restored: true,
        planetId: existing.planet_id,
        seed: Number(existing.seed || 0),
        encryptedSnapshot: nextSnap,
        sessionToken: signSessionToken(ownerHash)
      }
    };
  }

  const planetId = cleanId(body?.planetId);
  if (!planetId) return { status: 404, body: { ok: false, error: '未在云端找到该灵魂星匙对应的浮山' } };

  const occupied = await env.DB.prepare('SELECT owner_hash FROM planets WHERE planet_id = ?').bind(planetId).first();
  if (occupied && occupied.owner_hash && occupied.owner_hash !== ownerHash) {
    return { status: 409, body: { ok: false, error: 'Planet ID already bound' } };
  }

  await env.DB.prepare(
    `INSERT INTO planets (planet_id, seed, owner_hash, kind, exiled, exiled_at, last_seen_at, encrypted_snapshot, relics_json, unclaimed_count)
     VALUES (?, ?, ?, 'user', 0, 0, ?, ?, '[]', 0)
     ON CONFLICT(planet_id) DO UPDATE SET seed = excluded.seed, owner_hash = excluded.owner_hash, exiled = 0, last_seen_at = excluded.last_seen_at, encrypted_snapshot = excluded.encrypted_snapshot`
  ).bind(planetId, Number(body?.seed) || 0, ownerHash, now, snapshot).run();

  return { status: 200, body: { ok: true, restored: false, planetId, sessionToken: signSessionToken(ownerHash) } };
}

export async function handleD1PlanetSync(env, authHeader, body) {
  const token = String(authHeader || '').replace(/^Bearer\s+/i, '');
  const ownerHash = verifySessionToken(token);
  if (!ownerHash) return { status: 401, body: { ok: false, error: 'Invalid sessionToken' } };

  const existing = await env.DB.prepare('SELECT planet_id, encrypted_snapshot FROM planets WHERE owner_hash = ?').bind(ownerHash).first();
  if (!existing) return { status: 404, body: { ok: false, error: 'Planet not found' } };

  const now = Date.now();
  const snapshot = cleanText(body?.encryptedSnapshot, 64000) || existing.encrypted_snapshot || '';
  await env.DB.prepare('UPDATE planets SET last_seen_at = ?, exiled = 0, encrypted_snapshot = ? WHERE planet_id = ?')
    .bind(now, snapshot, existing.planet_id)
    .run();
  return { status: 200, body: { ok: true, lastSeenAt: now } };
}

export async function handleD1WildernessClaim(env, body) {
  const targetPlanetId = cleanId(body?.targetPlanetId);
  const relicId = cleanId(body?.relicId, 64);
  const fromPlanetId = cleanId(body?.fromPlanetId);
  if (!targetPlanetId || !relicId) return { status: 400, body: { ok: false, error: 'Missing target' } };

  const row = await env.DB.prepare('SELECT * FROM planets WHERE planet_id = ? AND exiled = 1').bind(targetPlanetId).first();
  if (!row) return { status: 404, body: { ok: false, error: 'Exiled planet not found' } };

  const relics = parseRelics(row.relics_json);
  const relic = relics.find((r) => r.id === relicId && !r.claimed);
  if (!relic) return { status: 409, body: { ok: false, error: 'Relic already claimed' } };

  relic.claimed = true;
  relic.claimedAt = Date.now();
  const remaining = relics.filter((r) => !r.claimed).length;

  await env.DB.prepare('UPDATE planets SET relics_json = ?, unclaimed_count = ? WHERE planet_id = ?')
    .bind(JSON.stringify(relics), remaining, targetPlanetId)
    .run();

  if (fromPlanetId && row.seed) {
    await env.DB.prepare(
      'INSERT INTO visitors (seed, from_planet_id, at) VALUES (?, ?, ?) ON CONFLICT(seed, from_planet_id) DO UPDATE SET at = excluded.at'
    ).bind(String(row.seed), fromPlanetId, Date.now()).run();
  }

  return {
    status: 200,
    body: {
      ok: true,
      relic: {
        id: relic.id,
        kind: relic.kind || 'amber_bottle',
        name: relic.name,
        note: decryptAtRest(relic.noteEnc),
        fromPlanetId: row.planet_id
      }
    }
  };
}

export async function handleD1LanternExchange(env, body) {
  if (body?.action === 'echo') {
    const toPlanetId = cleanId(body?.toPlanetId);
    const fromPlanetId = cleanId(body?.fromPlanetId);
    const lanternId = cleanId(body?.lanternId, 48);
    const preview = cleanText(body?.preview, 40);
    if (!toPlanetId || !fromPlanetId || toPlanetId === fromPlanetId) {
      return { status: 400, body: { ok: false, error: 'Invalid echo target' } };
    }
    const entry = {
      id: `echo_${crypto.randomBytes(4).toString('hex')}`,
      type: 'echo',
      fromPlanetId,
      lanternId,
      preview,
      at: Date.now()
    };
    await env.DB.prepare(
      'INSERT INTO inbox (id, to_planet_id, type, from_planet_id, lantern_id, preview, at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(entry.id, toPlanetId, entry.type, entry.fromPlanetId, entry.lanternId, entry.preview, entry.at).run();
    return { status: 200, body: { ok: true, echoed: true, entry } };
  }

  const fromPlanetId = cleanId(body?.fromPlanetId);
  const cleanBody = cleanText(body?.text, 140);
  if (!fromPlanetId || !cleanBody) return { status: 400, body: { ok: false, error: 'Missing lantern content' } };

  // 优先匹配真人灯笺，真人池为空时再回退机器人灯笺
  let picked = await env.DB.prepare(
    'SELECT * FROM lanterns WHERE is_bot = 0 AND from_planet_id != ? ORDER BY RANDOM() LIMIT 1'
  ).bind(fromPlanetId).first();
  let source = 'd1';

  if (!picked) {
    picked = await env.DB.prepare(
      'SELECT * FROM lanterns WHERE is_bot = 1 AND from_planet_id != ? ORDER BY RANDOM() LIMIT 1'
    ).bind(fromPlanetId).first();
    source = 'bot';
  }

  const received = picked
    ? { id: picked.id, fromPlanetId: picked.from_planet_id, text: decryptAtRest(picked.text_enc), createdAt: Number(picked.created_at) }
    : pickBotLantern(fromPlanetId);

  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO lanterns (id, from_planet_id, text_enc, is_bot, created_at) VALUES (?, ?, ?, 0, ?)'
  ).bind(`lan_${crypto.randomBytes(4).toString('hex')}`, fromPlanetId, encryptAtRest(cleanBody), now).run();

  return { status: 200, body: { ok: true, source, received } };
}

export async function handleD1Visitors(env, method, seed, body) {
  const seedKey = cleanId(seed);
  if (!seedKey) return { status: 400, body: { ok: false, error: 'Missing seed' } };

  if (method === 'POST') {
    const from = cleanId(body?.fromPlanetId);
    if (!from) return { status: 400, body: { ok: false, error: 'Missing visitor' } };
    const mat = ['frost', 'amber', 'stardust', 'moss'].includes(body?.material) ? body.material : 'frost';
    await env.DB.prepare(
      'INSERT INTO visitors (seed, from_planet_id, material, at) VALUES (?, ?, ?, ?) ON CONFLICT(seed, from_planet_id) DO UPDATE SET material = excluded.material, at = excluded.at'
    ).bind(seedKey, from, mat, Date.now()).run();
  }

  const res = await env.DB.prepare(
    'SELECT from_planet_id AS fromPlanetId, material, at FROM visitors WHERE seed = ? ORDER BY at DESC LIMIT 7'
  ).bind(seedKey).all();
  return { status: 200, body: { ok: true, stones: res.results || [] } };
}

export async function handleD1TwinPulse(env, method, url, body) {
  if (method === 'GET') {
    const twinSeed = cleanId(url.searchParams.get('twinSeed'));
    if (!twinSeed) return { status: 400, body: { ok: false, error: 'Missing twinSeed' } };
    const row = await env.DB.prepare(
      'SELECT id, twin_seed AS twinSeed, from_planet_id AS fromPlanetId, type, note, at FROM twin_pulses WHERE twin_seed = ? ORDER BY at DESC LIMIT 1'
    ).bind(twinSeed).first();
    return { status: 200, body: { ok: true, pulse: row || null } };
  }

  const twinSeed = cleanId(body?.twinSeed);
  const fromPlanetId = cleanId(body?.planetId);
  const type = body?.type === 'guqin' ? 'guqin' : 'meteor';
  const note = cleanText(body?.note, 18);
  if (!twinSeed || !fromPlanetId) return { status: 400, body: { ok: false, error: 'Missing twin payload' } };

  const pulse = {
    id: `tw_${crypto.randomBytes(4).toString('hex')}`,
    twinSeed,
    fromPlanetId,
    type,
    note,
    at: Date.now()
  };
  await env.DB.prepare(
    'INSERT INTO twin_pulses (id, twin_seed, from_planet_id, type, note, at) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(pulse.id, pulse.twinSeed, pulse.fromPlanetId, pulse.type, pulse.note, pulse.at).run();
  return { status: 200, body: { ok: true, pulse } };
}

export async function handleD1LiveFeed(env, url) {
  const now = Date.now();
  if (url.searchParams.get('mode') === 'inbox') {
    const planetId = cleanId(url.searchParams.get('planetId'));
    const seed = cleanId(url.searchParams.get('seed'));
    const twinSeed = cleanId(url.searchParams.get('twinSeed'));
    const since = Math.max(0, Number(url.searchParams.get('since') || 0));
    if (!planetId) return { status: 400, body: { ok: false, error: 'Missing planetId' } };

    const twinSince = Math.max(since, now - 24 * 3600 * 1000);
    const [echoRes, visitRes, twinRes] = await Promise.all([
      env.DB.prepare(
        'SELECT id, type, from_planet_id AS fromPlanetId, lantern_id AS lanternId, preview, at FROM inbox WHERE to_planet_id = ? AND at > ? AND from_planet_id != ? ORDER BY at DESC LIMIT 8'
      ).bind(planetId, since, planetId).all(),
      seed
        ? env.DB.prepare(
            'SELECT from_planet_id AS fromPlanetId, at FROM visitors WHERE seed = ? AND at > ? AND from_planet_id != ? ORDER BY at DESC LIMIT 5'
          ).bind(seed, since, planetId).all()
        : Promise.resolve({ results: [] }),
      twinSeed
        ? env.DB.prepare(
            'SELECT id, twin_seed AS twinSeed, from_planet_id AS fromPlanetId, type, note, at FROM twin_pulses WHERE twin_seed = ? AND at > ? AND from_planet_id != ? ORDER BY at DESC LIMIT 5'
          ).bind(twinSeed, twinSince, planetId).all()
        : Promise.resolve({ results: [] })
    ]);

    return {
      status: 200,
      body: {
        ok: true,
        echoes: echoRes.results || [],
        visitors: visitRes.results || [],
        twinPulses: twinRes.results || [],
        now
      }
    };
  }

  return { status: 200, body: { ok: true, source: 'd1', now, events: [] } };
}

export async function handleD1Analytics(env, method, body) {
  if (method === 'POST') {
    const site = cleanId(body?.site, 32) || 'mountain';
    const event = cleanId(body?.event, 32) || 'visit';
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      'INSERT INTO analytics_daily (day, site, event, count) VALUES (?, ?, ?, 1) ON CONFLICT(day, site, event) DO UPDATE SET count = count + 1'
    ).bind(day, site, event).run();
    return { status: 200, body: { ok: true } };
  }
  const res = await env.DB.prepare(
    'SELECT day, site, event, count FROM analytics_daily ORDER BY day DESC, count DESC LIMIT 100'
  ).all();
  return { status: 200, body: { ok: true, rows: res.results || [] } };
}

export async function runD1ExileSweep(env) {
  const now = Date.now();
  const cutoff = now - EXILE_MS;
  const res = await env.DB.prepare(
    "SELECT planet_id, relics_json FROM planets WHERE exiled = 0 AND kind = 'user' AND last_seen_at <= ? LIMIT 200"
  ).bind(cutoff).all();

  const rows = res.results || [];
  if (!rows.length) return 0;

  const updates = [];
  for (const row of rows) {
    let relics = parseRelics(row.relics_json);
    if (!relics.length) {
      relics = [{
        id: `relic_${crypto.randomBytes(4).toString('hex')}`,
        kind: 'amber_bottle',
        name: '凝结岁物结晶',
        noteEnc: encryptAtRest('这座浮山曾静静陪伴过某段远去的时光。'),
        claimed: false
      }];
    }
    const unclaimed = relics.filter((r) => !r.claimed).length;
    updates.push(
      env.DB.prepare('UPDATE planets SET exiled = 1, exiled_at = ?, relics_json = ?, unclaimed_count = ? WHERE planet_id = ?')
        .bind(now, JSON.stringify(relics), unclaimed, row.planet_id)
    );
  }
  await env.DB.batch(updates);
  return updates.length;
}

export async function handleD1WorldBlueprint(env, authHeader, url) {
  const token = String(authHeader || '').replace(/^Bearer\s+/i, '');
  const ownerHash = token ? verifySessionToken(token) : null;
  const queryPlanetId = cleanId(url.searchParams.get('planetId'), 48);
  const querySeed = Number(url.searchParams.get('seed') || 0) || 0;

  let planetRow = null;
  let isOwner = false;

  if (ownerHash) {
    const owned = await env.DB.prepare('SELECT * FROM planets WHERE owner_hash = ?').bind(ownerHash).first();
    if (owned && (!queryPlanetId || queryPlanetId === owned.planet_id)) {
      planetRow = owned;
      isOwner = true;
    }
  }
  if (!planetRow && queryPlanetId) {
    planetRow = await env.DB.prepare('SELECT * FROM planets WHERE planet_id = ?').bind(queryPlanetId).first();
    if (planetRow && ownerHash && planetRow.owner_hash === ownerHash) isOwner = true;
  } else if (!planetRow && querySeed) {
    planetRow = await env.DB.prepare('SELECT * FROM planets WHERE seed = ? LIMIT 1').bind(querySeed).first();
    if (planetRow && ownerHash && planetRow.owner_hash === ownerHash) isOwner = true;
  }

  const resolvedId = planetRow?.planet_id || queryPlanetId || (querySeed ? `FS-26-${querySeed}` : '');
  const resolvedSeed = Number(planetRow?.seed || querySeed || 0);
  if (!resolvedId) {
    return { status: 400, body: { ok: false, error: 'Missing planetId, seed, or sessionToken' } };
  }

  let bpRow = await env.DB.prepare('SELECT blueprint_json FROM world_blueprints WHERE planet_id = ?')
    .bind(resolvedId)
    .first()
    .catch(() => null);

  let blueprint = null;
  if (bpRow?.blueprint_json) {
    try { blueprint = JSON.parse(bpRow.blueprint_json); } catch {}
  }

  if (!blueprint) {
    const moodText = String(url.searchParams.get('mood') || '').slice(0, 120);
    const moodRes = WORLD_FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE && moodText
      ? resolveMoodBiome({ moodText, seed: resolvedSeed })
      : null;
    blueprint = createDefaultBlueprint({
      planetId: resolvedId,
      seed: resolvedSeed,
      biomeId: moodRes?.biomeId || 'mountain',
      relics: planetRow ? parseRelics(planetRow.relics_json) : []
    });
    if (moodRes?.wonderVariant) blueprint.wonderVariant = moodRes.wonderVariant;
    if (planetRow && isOwner) {
      await env.DB.prepare(
        `INSERT INTO world_blueprints (planet_id, seed, biome_id, version, blueprint_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(planet_id) DO NOTHING`
      ).bind(
        resolvedId,
        resolvedSeed,
        blueprint.biomeId,
        blueprint.version,
        JSON.stringify(blueprint),
        blueprint.updatedAt
      ).run().catch(() => {});
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      source: 'd1',
      isOwner,
      blueprint: sanitizeBlueprintForClient(blueprint, { isOwner })
    }
  };
}

export async function handleD1WorldMutate(env, authHeader, body) {
  const token = String(authHeader || '').replace(/^Bearer\s+/i, '');
  const ownerHash = verifySessionToken(token);
  if (!ownerHash) return { status: 401, body: { ok: false, error: 'Invalid sessionToken' } };

  const planetRow = await env.DB.prepare('SELECT * FROM planets WHERE owner_hash = ?').bind(ownerHash).first();
  if (!planetRow) return { status: 404, body: { ok: false, error: 'Planet not found' } };

  const planetId = planetRow.planet_id;
  const bpRow = await env.DB.prepare('SELECT blueprint_json FROM world_blueprints WHERE planet_id = ?')
    .bind(planetId)
    .first()
    .catch(() => null);

  let current = null;
  if (bpRow?.blueprint_json) {
    try { current = JSON.parse(bpRow.blueprint_json); } catch {}
  }
  if (!current) {
    current = createDefaultBlueprint({
      planetId,
      seed: Number(planetRow.seed || 0),
      relics: parseRelics(planetRow.relics_json)
    });
  }

  const result = applyWorldMutation(current, body || {});
  if (result.status !== 200) {
    return {
      status: result.status,
      body: {
        ok: false,
        conflict: Boolean(result.conflict),
        error: result.error,
        ...(result.blueprint ? { blueprint: sanitizeBlueprintForClient(result.blueprint, { isOwner: true }) } : {})
      }
    };
  }

  if (!result.idempotent) {
    const nextBp = result.blueprint;
    const opId = `op_${nextBp.version}_${crypto.randomBytes(4).toString('hex')}`;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO world_blueprints (planet_id, seed, biome_id, version, blueprint_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(planet_id) DO UPDATE SET
           biome_id = excluded.biome_id,
           version = excluded.version,
           blueprint_json = excluded.blueprint_json,
           updated_at = excluded.updated_at`
      ).bind(
        planetId,
        Number(nextBp.seed || 0),
        nextBp.biomeId,
        nextBp.version,
        JSON.stringify(nextBp),
        nextBp.updatedAt
      ),
      env.DB.prepare(
        'INSERT INTO world_oplog (id, planet_id, version, ops_json, created_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(opId, planetId, nextBp.version, JSON.stringify(result.appliedOps), nextBp.updatedAt)
    ]);
  }

  return {
    status: 200,
    body: {
      ok: true,
      source: 'd1',
      idempotent: Boolean(result.idempotent),
      version: result.blueprint.version,
      blueprint: sanitizeBlueprintForClient(result.blueprint, { isOwner: true })
    }
  };
}

// === Stage B / Milestone 1: D1 六边形云海区块查询、解锁与双峰连桥 ===
export async function handleD1WorldChunks(env, authHeader, url) {
  const token = String(authHeader || '').replace(/^Bearer\s+/i, '');
  const ownerHash = token ? verifySessionToken(token) : null;
  let planetId = cleanId(url.searchParams.get('planetId'), 48);
  const seed = Number(url.searchParams.get('seed') || 0) || 0;
  const centerQ = Number(url.searchParams.get('q') || 0) || 0;
  const centerR = Number(url.searchParams.get('r') || 0) || 0;
  const ring = Number(url.searchParams.get('ring') || 2) || 2;

  if (ownerHash && !planetId) {
    const row = await env.DB.prepare('SELECT planet_id FROM planets WHERE owner_hash = ?').bind(ownerHash).first().catch(() => null);
    if (row?.planet_id) planetId = row.planet_id;
  }
  const resolvedId = planetId || `FS-26-${seed}`;
  const res = await env.DB.prepare(
    'SELECT q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, unlocked_at FROM world_chunks WHERE planet_id = ?'
  ).bind(resolvedId).all().catch(() => ({ results: [] }));

  const viewport = buildViewportChunksResponse({
    planetId: resolvedId,
    seed,
    centerQ,
    centerR,
    ring,
    unlockedRows: res?.results || []
  });
  return { status: 200, body: { ok: true, source: 'd1', planetId: resolvedId, ...viewport } };
}

export async function handleD1ChunkUnlock(env, authHeader, body = {}) {
  const token = String(authHeader || '').replace(/^Bearer\s+/i, '');
  const ownerHash = token ? verifySessionToken(token) : null;
  let planetId = cleanId(body.planetId, 48);
  if (ownerHash) {
    const row = await env.DB.prepare('SELECT planet_id FROM planets WHERE owner_hash = ?').bind(ownerHash).first().catch(() => null);
    if (row?.planet_id) planetId = row.planet_id;
  }
  const seed = Number(body.seed || 0) || 0;
  const resolvedId = planetId || `FS-26-${seed}`;

  const curRes = await env.DB.prepare(
    'SELECT q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, unlocked_at FROM world_chunks WHERE planet_id = ?'
  ).bind(resolvedId).all().catch(() => ({ results: [] }));
  const rows = curRes?.results || [];
  const unlockedSet = new Set(['0,0', ...rows.map((x) => hexKey(x.q, x.r))]);

  const check = validateChunkUnlock({ q: body.q, r: body.r, unlockedSet });
  if (!check.ok) return { status: check.status, body: { ok: false, error: check.error } };

  if (!check.alreadyUnlocked) {
    const spec = deriveHexChunkSpec(resolvedId, seed, check.q, check.r);
    const now = Date.now();
    const stmts = [
      env.DB.prepare(
        `INSERT INTO world_chunks (planet_id, q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, delta_blob, unlocked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)
         ON CONFLICT(planet_id, q, r) DO UPDATE SET bridge_mask = bridge_mask | excluded.bridge_mask`
      ).bind(resolvedId, check.q, check.r, spec.archetypeId, spec.rotStep, spec.biomeBand, spec.poiId, check.bridgeMask, now)
    ];

    for (const nb of check.connectedNeighbors) {
      const nbBit = 1 << nb.oppositeDirIdx;
      const nbSpec = deriveHexChunkSpec(resolvedId, seed, nb.q, nb.r);
      stmts.push(
        env.DB.prepare(
          `INSERT INTO world_chunks (planet_id, q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, delta_blob, unlocked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)
           ON CONFLICT(planet_id, q, r) DO UPDATE SET bridge_mask = bridge_mask | excluded.bridge_mask`
        ).bind(resolvedId, nb.q, nb.r, nbSpec.archetypeId, nbSpec.rotStep, nbSpec.biomeBand, nbSpec.poiId, nbBit, nb.q === 0 && nb.r === 0 ? 0 : now)
      );
    }
    await env.DB.batch(stmts);
  }

  const nextRes = await env.DB.prepare(
    'SELECT q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, unlocked_at FROM world_chunks WHERE planet_id = ?'
  ).bind(resolvedId).all().catch(() => ({ results: [] }));
  const viewport = buildViewportChunksResponse({
    planetId: resolvedId,
    seed,
    centerQ: check.q,
    centerR: check.r,
    ring: 2,
    unlockedRows: nextRes?.results || []
  });
  return { status: 200, body: { ok: true, source: 'd1', planetId: resolvedId, unlockedChunk: { q: check.q, r: check.r }, ...viewport } };
}

export async function handleD1ChunkConnect(env, authHeader, body = {}) {
  const token = String(authHeader || '').replace(/^Bearer\s+/i, '');
  const ownerHash = token ? verifySessionToken(token) : null;
  let planetId = cleanId(body.planetId, 48);
  if (ownerHash) {
    const row = await env.DB.prepare('SELECT planet_id FROM planets WHERE owner_hash = ?').bind(ownerHash).first().catch(() => null);
    if (row?.planet_id) planetId = row.planet_id;
  }
  const seed = Number(body.seed || 0) || 0;
  const resolvedId = planetId || `FS-26-${seed}`;
  const q1 = Math.trunc(Number(body.q1));
  const r1 = Math.trunc(Number(body.r1));
  const q2 = Math.trunc(Number(body.q2));
  const r2 = Math.trunc(Number(body.r2));

  const curRes = await env.DB.prepare('SELECT q, r FROM world_chunks WHERE planet_id = ?').bind(resolvedId).all().catch(() => ({ results: [] }));
  const unlockedSet = new Set(['0,0', ...(curRes?.results || []).map((x) => hexKey(x.q, x.r))]);
  const nb = hexNeighbors(q1, r1).find((n) => n.q === q2 && n.r === r2);
  if (!nb || !unlockedSet.has(hexKey(q1, r1)) || !unlockedSet.has(hexKey(q2, r2))) {
    return { status: 400, body: { ok: false, error: 'Chunks must be adjacent and unlocked to connect' } };
  }

  const now = Date.now();
  const s1 = deriveHexChunkSpec(resolvedId, seed, q1, r1);
  const s2 = deriveHexChunkSpec(resolvedId, seed, q2, r2);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO world_chunks (planet_id, q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, delta_blob, unlocked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)
       ON CONFLICT(planet_id, q, r) DO UPDATE SET bridge_mask = bridge_mask | excluded.bridge_mask`
    ).bind(resolvedId, q1, r1, s1.archetypeId, s1.rotStep, s1.biomeBand, s1.poiId, 1 << nb.dirIdx, now),
    env.DB.prepare(
      `INSERT INTO world_chunks (planet_id, q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, delta_blob, unlocked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)
       ON CONFLICT(planet_id, q, r) DO UPDATE SET bridge_mask = bridge_mask | excluded.bridge_mask`
    ).bind(resolvedId, q2, r2, s2.archetypeId, s2.rotStep, s2.biomeBand, s2.poiId, 1 << nb.oppositeDirIdx, now)
  ]);

  const nextRes = await env.DB.prepare(
    'SELECT q, r, archetype_id, rot_step, biome_band, poi_id, bridge_mask, unlocked_at FROM world_chunks WHERE planet_id = ?'
  ).bind(resolvedId).all().catch(() => ({ results: [] }));
  const viewport = buildViewportChunksResponse({
    planetId: resolvedId,
    seed,
    centerQ: q1,
    centerR: r1,
    ring: 2,
    unlockedRows: nextRes?.results || []
  });
  return { status: 200, body: { ok: true, source: 'd1', planetId: resolvedId, connected: true, ...viewport } };
}

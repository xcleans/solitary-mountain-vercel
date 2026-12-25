import { checkRateLimit, cleanId, KEYS, redis, verifySessionToken, withStore } from '../_lib/vault.js';
import { isAllowedAssetOrigin, MAX_SIGN_BATCH_SIZE, signAssetGrant } from '../_lib/assetVault.js';
import {
  buildViewportChunksResponse,
  deriveHexChunkSpec,
  hexKey,
  hexNeighbors,
  validateChunkUnlock
} from '../_lib/hexRange.js';
import {
  applyWorldMutation,
  collectMountedAssetRefs,
  createDefaultBlueprint,
  DEFAULT_STARTER_ASSETS,
  resolveMoodBiome,
  sanitizeBlueprintForClient,
  WORLD_FEATURE_FLAGS
} from '../_lib/worldBlueprint.js';

const EDGE_STREAM_BASE = (process.env.FUSHAN_ASSET_EDGE_ORIGIN || 'https://api.flowupx.io').replace(/\/+$/, '');

export default async function handler(req, res) {
  const action = String(req.query?.action || '').trim().toLowerCase();

  if (action === 'blueprint') {
    return await withStore(req, res, async () => {
      if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      if (!(await checkRateLimit(req, 60, 'world_bp'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const ownerHash = token ? verifySessionToken(token) : null;
      const queryPlanetId = cleanId(req.query?.planetId, 48);
      const querySeed = Number(req.query?.seed || 0) || 0;

      let planetId = queryPlanetId;
      let isOwner = false;

      if (ownerHash) {
        const boundId = await redis.get(KEYS.owner(ownerHash));
        if (boundId && (!planetId || planetId === boundId)) {
          planetId = boundId;
          isOwner = true;
        }
      }
      if (!planetId && !querySeed) {
        return res.status(400).json({ ok: false, error: 'Missing planetId, seed, or sessionToken' });
      }

      const planet = planetId ? await redis.get(KEYS.planet(planetId)) : null;
      if (planetId && planet && ownerHash && planet.ownerHash === ownerHash) isOwner = true;

      const resolvedId = planet?.planetId || planetId || `FS-26-${querySeed}`;
      const resolvedSeed = Number(planet?.seed || querySeed || 0);

      let blueprint = await redis.get(KEYS.worldBlueprint(resolvedId));
      if (!blueprint) {
        const moodText = String(req.query?.mood || '').slice(0, 120);
        const moodRes = WORLD_FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE && moodText
          ? resolveMoodBiome({ moodText, seed: resolvedSeed })
          : null;
        blueprint = createDefaultBlueprint({
          planetId: resolvedId,
          seed: resolvedSeed,
          biomeId: moodRes?.biomeId || 'mountain',
          relics: Array.isArray(planet?.relics) ? planet.relics : []
        });
        if (moodRes?.wonderVariant) blueprint.wonderVariant = moodRes.wonderVariant;
        if (planet && isOwner) await redis.set(KEYS.worldBlueprint(resolvedId), blueprint);
      }

      return res.status(200).json({
        ok: true,
        source: 'redis',
        isOwner,
        blueprint: sanitizeBlueprintForClient(blueprint, { isOwner })
      });
    });
  }

  if (action === 'mutate') {
    return await withStore(req, res, async () => {
      if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      if (!(await checkRateLimit(req, 30, 'world_mutate'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const ownerHash = verifySessionToken(token);
      if (!ownerHash) return res.status(401).json({ ok: false, error: 'Invalid sessionToken' });

      const planetId = await redis.get(KEYS.owner(ownerHash));
      if (!planetId) return res.status(404).json({ ok: false, error: 'Planet not found' });
      const planet = await redis.get(KEYS.planet(planetId));
      if (!planet) return res.status(404).json({ ok: false, error: 'Planet not found' });

      let current = await redis.get(KEYS.worldBlueprint(planetId));
      if (!current) {
        current = createDefaultBlueprint({
          planetId,
          seed: Number(planet.seed || 0),
          relics: Array.isArray(planet.relics) ? planet.relics : []
        });
      }

      const result = applyWorldMutation(current, req.body || {});
      if (result.status !== 200) {
        return res.status(result.status).json({
          ok: false,
          conflict: Boolean(result.conflict),
          error: result.error,
          ...(result.blueprint ? { blueprint: sanitizeBlueprintForClient(result.blueprint, { isOwner: true }) } : {})
        });
      }

      if (!result.idempotent) {
        const opRecord = { version: result.blueprint.version, at: result.blueprint.updatedAt, ops: result.appliedOps };
        await Promise.all([
          redis.set(KEYS.worldBlueprint(planetId), result.blueprint),
          redis.lpush(KEYS.worldOps(planetId), opRecord).then(() => redis.ltrim(KEYS.worldOps(planetId), 0, 199))
        ]);
      }

      return res.status(200).json({
        ok: true,
        idempotent: Boolean(result.idempotent),
        version: result.blueprint.version,
        blueprint: sanitizeBlueprintForClient(result.blueprint, { isOwner: true })
      });
    });
  }

  if (action === 'asset-sign') {
    return await withStore(req, res, async () => {
      if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      if (!(await checkRateLimit(req, 60, 'asset_sign'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

      const origin = String(req.headers.origin || '').trim();
      if (!isAllowedAssetOrigin(origin, process.env.CORS_ORIGIN)) {
        return res.status(403).json({ ok: false, error: 'Origin not permitted' });
      }

      const rawRefs = Array.isArray(req.body?.assetRefs) ? req.body.assetRefs : [];
      const uniqueRefs = [...new Set(rawRefs.map((r) => String(r || '').trim()).filter(Boolean))].slice(0, MAX_SIGN_BATCH_SIZE);
      if (!uniqueRefs.length) return res.status(400).json({ ok: false, error: 'Missing assetRefs' });

      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const ownerHash = token ? verifySessionToken(token) : null;
      const requestedPlanetId = cleanId(req.body?.planetId, 48);

      let allowedSet = new Set(DEFAULT_STARTER_ASSETS);
      let resolvedPlanetId = requestedPlanetId;

      if (ownerHash) {
        const boundId = await redis.get(KEYS.owner(ownerHash));
        if (boundId && (!requestedPlanetId || requestedPlanetId === boundId)) {
          resolvedPlanetId = boundId;
          const bp = await redis.get(KEYS.worldBlueprint(boundId));
          if (bp) {
            allowedSet = new Set([...DEFAULT_STARTER_ASSETS, ...(bp.unlockedAssetRefs || []), ...collectMountedAssetRefs(bp)]);
          }
        }
      } else if (requestedPlanetId) {
        const bp = await redis.get(KEYS.worldBlueprint(requestedPlanetId));
        if (bp) {
          allowedSet = new Set(collectMountedAssetRefs(bp));
        } else {
          const planet = await redis.get(KEYS.planet(requestedPlanetId));
          if (planet) {
            const fallbackBp = createDefaultBlueprint({
              planetId: requestedPlanetId,
              seed: Number(planet.seed || 0),
              relics: Array.isArray(planet.relics) ? planet.relics : []
            });
            allowedSet = new Set(collectMountedAssetRefs(fallbackBp));
          }
        }
      }

      const grants = {};
      let earliestExp = Infinity;
      for (const ref of uniqueRefs) {
        if (!allowedSet.has(ref)) continue;
        const g = signAssetGrant({ assetRef: ref, planetId: resolvedPlanetId, ownerHash: ownerHash || '', origin });
        if (!g) continue;
        earliestExp = Math.min(earliestExp, g.expiresAt);
        grants[ref] = {
          url: `${EDGE_STREAM_BASE}/asset/stream/${g.token}`,
          decodeKey: g.decodeKey,
          format: g.format,
          expiresAt: g.expiresAt
        };
      }

      return res.status(200).json({
        ok: true,
        expiresAt: Number.isFinite(earliestExp) ? earliestExp : Date.now(),
        grants
      });
    });
  }

  if (action === 'chunks') {
    return await withStore(req, res, async () => {
      if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      if (!(await checkRateLimit(req, 90, 'world_chunks'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const ownerHash = token ? verifySessionToken(token) : null;
      let planetId = cleanId(req.query?.planetId, 48);
      const seed = Number(req.query?.seed || 0) || 0;
      const centerQ = Number(req.query?.q || 0) || 0;
      const centerR = Number(req.query?.r || 0) || 0;
      const ring = Number(req.query?.ring || 2) || 2;

      if (ownerHash && !planetId) {
        planetId = (await redis.get(KEYS.owner(ownerHash))) || '';
      }
      const resolvedId = planetId || `FS-26-${seed}`;
      const rows = (await redis.get(`fushan:world:chunks:${resolvedId}`)) || [];
      const viewport = buildViewportChunksResponse({
        planetId: resolvedId,
        seed,
        centerQ,
        centerR,
        ring,
        unlockedRows: Array.isArray(rows) ? rows : []
      });
      return res.status(200).json({ ok: true, source: 'redis', planetId: resolvedId, ...viewport });
    });
  }

  if (action === 'chunk-unlock' || action === 'chunk-connect') {
    return await withStore(req, res, async () => {
      if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      if (!(await checkRateLimit(req, 40, 'world_chunk_mut'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const ownerHash = token ? verifySessionToken(token) : null;
      const body = req.body || {};
      let planetId = cleanId(body.planetId, 48);
      if (ownerHash) {
        const boundId = await redis.get(KEYS.owner(ownerHash));
        if (boundId) planetId = boundId;
      }
      const seed = Number(body.seed || 0) || 0;
      const resolvedId = planetId || `FS-26-${seed}`;
      const storeKey = `fushan:world:chunks:${resolvedId}`;
      const existing = (await redis.get(storeKey)) || [];
      const rows = Array.isArray(existing) ? existing.slice() : [];
      const unlockedSet = new Set(['0,0', ...rows.map((x) => hexKey(x.q, x.r))]);

      if (action === 'chunk-connect') {
        const q1 = Math.trunc(Number(body.q1));
        const r1 = Math.trunc(Number(body.r1));
        const q2 = Math.trunc(Number(body.q2));
        const r2 = Math.trunc(Number(body.r2));
        const nb = hexNeighbors(q1, r1).find((n) => n.q === q2 && n.r === r2);
        if (!nb || !unlockedSet.has(hexKey(q1, r1)) || !unlockedSet.has(hexKey(q2, r2))) {
          return res.status(400).json({ ok: false, error: 'Chunks must be adjacent and unlocked to connect' });
        }
        const upsertMask = (q, r, bit) => {
          const idx = rows.findIndex((x) => x.q === q && x.r === r);
          if (idx >= 0) rows[idx].bridgeMask = (Number(rows[idx].bridgeMask || 0) | (1 << bit));
          else {
            const sp = deriveHexChunkSpec(resolvedId, seed, q, r);
            rows.push({ q, r, archetypeId: sp.archetypeId, rotStep: sp.rotStep, biomeBand: sp.biomeBand, poiId: sp.poiId, bridgeMask: 1 << bit, unlockedAt: Date.now() });
          }
        };
        upsertMask(q1, r1, nb.dirIdx);
        upsertMask(q2, r2, nb.oppositeDirIdx);
        await redis.set(storeKey, rows);
        const viewport = buildViewportChunksResponse({ planetId: resolvedId, seed, centerQ: q1, centerR: r1, ring: 2, unlockedRows: rows });
        return res.status(200).json({ ok: true, source: 'redis', connected: true, ...viewport });
      }

      const check = validateChunkUnlock({ q: body.q, r: body.r, unlockedSet });
      if (!check.ok) return res.status(check.status).json({ ok: false, error: check.error });

      if (!check.alreadyUnlocked) {
        const spec = deriveHexChunkSpec(resolvedId, seed, check.q, check.r);
        const now = Date.now();
        rows.push({
          q: check.q,
          r: check.r,
          archetypeId: spec.archetypeId,
          rotStep: spec.rotStep,
          biomeBand: spec.biomeBand,
          poiId: spec.poiId,
          bridgeMask: check.bridgeMask,
          unlockedAt: now
        });
        for (const nb of check.connectedNeighbors) {
          const idx = rows.findIndex((x) => x.q === nb.q && x.r === nb.r);
          if (idx >= 0) {
            rows[idx].bridgeMask = (Number(rows[idx].bridgeMask || 0) | (1 << nb.oppositeDirIdx));
          } else if (nb.q === 0 && nb.r === 0) {
            rows.push({ q: 0, r: 0, archetypeId: 'origin_mountain', rotStep: 0, biomeBand: 'origin_peak', poiId: null, bridgeMask: 1 << nb.oppositeDirIdx, unlockedAt: 0 });
          }
        }
        await redis.set(storeKey, rows);
      }

      const viewport = buildViewportChunksResponse({ planetId: resolvedId, seed, centerQ: check.q, centerR: check.r, ring: 2, unlockedRows: rows });
      return res.status(200).json({ ok: true, source: 'redis', unlockedChunk: { q: check.q, r: check.r }, ...viewport });
    });
  }

  return res.status(404).json({ ok: false, error: 'Not Found' });
}

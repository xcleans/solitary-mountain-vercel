import { checkRateLimit, cleanId, KEYS, redis, verifySessionToken, withStore } from '../_lib/vault.js';
import { isAllowedAssetOrigin, MAX_SIGN_BATCH_SIZE, signAssetGrant } from '../_lib/assetVault.js';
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
            allowedSet = new Set([...(bp.unlockedAssetRefs || DEFAULT_STARTER_ASSETS), ...collectMountedAssetRefs(bp)]);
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

  return res.status(404).json({ ok: false, error: 'Not Found' });
}

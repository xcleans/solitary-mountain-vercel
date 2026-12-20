import { checkRateLimit, cleanId, KEYS, redis, verifySessionToken, withStore } from '../_lib/vault.js';
import { isAllowedAssetOrigin, MAX_SIGN_BATCH_SIZE, signAssetGrant } from '../_lib/assetVault.js';
import { collectMountedAssetRefs, createDefaultBlueprint, DEFAULT_STARTER_ASSETS } from '../_lib/worldBlueprint.js';

const EDGE_STREAM_BASE = (process.env.FUSHAN_ASSET_EDGE_ORIGIN || 'https://api.flowupx.io').replace(/\/+$/, '');

export default async function handler(req, res) {
  await withStore(req, res, async () => {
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
          allowedSet = new Set([
            ...(bp.unlockedAssetRefs || DEFAULT_STARTER_ASSETS),
            ...collectMountedAssetRefs(bp)
          ]);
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
      const g = signAssetGrant({
        assetRef: ref,
        planetId: resolvedPlanetId,
        ownerHash: ownerHash || '',
        origin
      });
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

import { checkRateLimit, cleanId, KEYS, redis, verifySessionToken, withStore } from '../_lib/vault.js';
import { createDefaultBlueprint, sanitizeBlueprintForClient } from '../_lib/worldBlueprint.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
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
    if (planetId && planet && ownerHash && planet.ownerHash === ownerHash) {
      isOwner = true;
    }

    const resolvedId = planet?.planetId || planetId || `FS-26-${querySeed}`;
    const resolvedSeed = Number(planet?.seed || querySeed || 0);

    let blueprint = await redis.get(KEYS.worldBlueprint(resolvedId));
    if (!blueprint) {
      blueprint = createDefaultBlueprint({
        planetId: resolvedId,
        seed: resolvedSeed,
        relics: Array.isArray(planet?.relics) ? planet.relics : []
      });
      if (planet && isOwner) {
        await redis.set(KEYS.worldBlueprint(resolvedId), blueprint);
      }
    }

    return res.status(200).json({
      ok: true,
      source: 'redis',
      isOwner,
      blueprint: sanitizeBlueprintForClient(blueprint, { isOwner })
    });
  });
}

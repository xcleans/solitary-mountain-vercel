import { checkRateLimit, KEYS, redis, verifySessionToken, withStore } from '../_lib/vault.js';
import { applyWorldMutation, createDefaultBlueprint, sanitizeBlueprintForClient } from '../_lib/worldBlueprint.js';

export default async function handler(req, res) {
  await withStore(req, res, async () => {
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
      const opRecord = {
        version: result.blueprint.version,
        at: result.blueprint.updatedAt,
        ops: result.appliedOps
      };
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

import { botRelic } from '../_lib/bots.js';
import { applyCors, checkRateLimit, cleanId, decryptAtRest, KEYS, recordVisit, redis, redisConfigured, withStore } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  const targetPlanetId = cleanId(req.body?.targetPlanetId);
  const relicId = cleanId(req.body?.relicId, 64);
  if (!targetPlanetId || !relicId) return res.status(400).json({ ok: false, error: 'Missing target' });
  if (!redisConfigured()) {
    const relic = botRelic(targetPlanetId, relicId);
    if (!relic) return res.status(404).json({ ok: false, error: 'Exiled planet not found' });
    return res.status(200).json({ ok: true, source: 'bot', relic });
  }
  await withStore(req, res, async () => {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req, 30, 'claim'))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const fromPlanetId = cleanId(req.body?.fromPlanetId);
    const lockKey = `fushan:lock:relic:${targetPlanetId}:${relicId}`;
    const acquired = await redis.set(lockKey, '1', { nx: true, ex: 5 });
    if (!acquired) return res.status(409).json({ ok: false, error: 'Relic already claimed' });

    try {
      const planet = await redis.get(KEYS.planet(targetPlanetId));
      if (!planet || !planet.exiled) return res.status(404).json({ ok: false, error: 'Exiled planet not found' });

      const relic = (planet.relics || []).find((r) => r.id === relicId && !r.claimed);
      if (!relic) return res.status(409).json({ ok: false, error: 'Relic already claimed' });

      relic.claimed = true;
      relic.claimedAt = Date.now();
      const remaining = (planet.relics || []).filter((r) => !r.claimed).length;
      const updates = [redis.set(KEYS.planet(targetPlanetId), planet)];
      if (remaining === 0) {
        updates.push(redis.srem(KEYS.exiledIndex, targetPlanetId));
        updates.push(redis.sadd(KEYS.emptyExiledIndex, targetPlanetId));
      }
      await Promise.all(updates);
      if (fromPlanetId && planet.seed) await recordVisit(planet.seed, fromPlanetId);

      return res.status(200).json({
        ok: true,
        relic: { id: relic.id, kind: relic.kind || 'amber_bottle', name: relic.name, note: decryptAtRest(relic.noteEnc), fromPlanetId: planet.planetId }
      });
    } finally {
      await redis.del(lockKey).catch(() => {});
    }
  });
}

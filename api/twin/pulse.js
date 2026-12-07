import { checkRateLimit, cleanId, pushPulse, withStore } from '../_lib/vault.js';

const TYPES = new Set(['meteor', 'lantern', 'fold']);

export default async function handler(req, res) {
  await withStore(req, res, async () => {
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    if (!(await checkRateLimit(req, 30))) return res.status(429).json({ ok: false, error: 'Too many requests' });

    const twinSeed = cleanId(req.body?.twinSeed, 16);
    if (!twinSeed) return res.status(400).json({ ok: false, error: 'Missing twinSeed' });
    const type = TYPES.has(req.body?.type) ? req.body.type : 'meteor';
    const pulse = { fromPlanetId: cleanId(req.body?.planetId) || 'FS-GUEST', type, at: Date.now() };
    const pulses = await pushPulse(twinSeed, pulse);
    return res.status(200).json({ ok: true, echoed: true, pulse, pulses });
  });
}

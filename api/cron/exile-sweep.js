import { redisConfigured, runExileSweep } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  if (!redisConfigured()) return res.status(503).json({ ok: false, error: 'Store unavailable' });
  try {
    const exiledCount = await runExileSweep();
    return res.status(200).json({ ok: true, exiledCount });
  } catch {
    return res.status(503).json({ ok: false, error: 'Store unavailable' });
  }
}

import { runExileSweep } from '../_lib/vault.js';

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  const exiledCount = await runExileSweep();
  return res.status(200).json({ ok: true, exiledCount });
}

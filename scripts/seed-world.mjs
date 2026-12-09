import fs from 'fs';
import path from 'path';

// 自动加载本地 .env.local / .env（不覆盖已设置的环境变量）
function loadLocalEnv() {
  for (const name of ['.env.local', '.env']) {
    const file = path.resolve(process.cwd(), name);
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}

loadLocalEnv();

const { seedWorldBatch } = await import('../api/_lib/seed.js');
const { redisConfigured } = await import('../api/_lib/vault.js');

if (!redisConfigured()) {
  console.error('[seed:world] Missing UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_*)');
  process.exit(1);
}

const BATCH_SIZE = Number(process.env.SEED_BATCH_SIZE || 100);
console.log(`[seed:world] Starting world seed (batch=${BATCH_SIZE})...`);

let loops = 0;
while (loops < 200) {
  loops += 1;
  const res = await seedWorldBatch(BATCH_SIZE);
  if (res.done) {
    console.log('[seed:world] World seeded (world-v2).', res.cursor ? `Final cursor: ${res.cursor}` : 'Already seeded.');
    process.exit(0);
  }
  console.log(`[seed:world] Progress: ${res.cursor} / ${res.total}`);
}

console.error('[seed:world] Exceeded max iterations without finishing.');
process.exit(1);

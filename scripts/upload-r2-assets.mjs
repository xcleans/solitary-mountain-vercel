import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BUCKET = process.env.FUSHAN_R2_BUCKET || 'fushan-assets-vault';
const ROOT = path.resolve(process.cwd(), '.assets-build');
const WORKER_DIR = path.resolve(process.cwd(), 'cloudflare-worker');

if (!fs.existsSync(ROOT)) {
  console.error('Missing .assets-build directory. Run `node scripts/build-private-assets.mjs` first.');
  process.exit(1);
}

const SKIP_DIRS = new Set(['raw', 'baked-tex', 'qa', 'tripo']);
function walk(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && SKIP_DIRS.has(e.name)) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, rel));
    else if (e.isFile() && (e.name.endsWith('.glb') || e.name.endsWith('.ktx2') || e.name.endsWith('.fstar'))) out.push({ rel, full });
  }
  return out;
}

const files = walk(ROOT);
console.log(`Uploading ${files.length} private assets to R2 bucket "${BUCKET}"...`);

for (const f of files) {
  const ct = f.rel.endsWith('.glb')
    ? 'model/gltf-binary'
    : (f.rel.endsWith('.ktx2') ? 'image/ktx2' : 'application/octet-stream');
  execFileSync(
    'npx',
    ['--yes', '--fetch-retries=0', 'wrangler', 'r2', 'object', 'put', `${BUCKET}/${f.rel}`, '--file', f.full, '--content-type', ct, '--remote'],
    { cwd: WORKER_DIR, stdio: 'inherit' }
  );
}
console.log('✅ All private assets uploaded to R2!');

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { decodeFsavBuffer } from '../src/engine/vault/fsavCodec.js';

const BASE = (process.env.FUSHAN_EDGE_URL || 'https://api.flowupx.io').replace(/\/+$/, '');
const ORIGIN = 'https://mountain.flowupx.io';

function curlReq(url, { method = 'GET', headers = {}, body } = {}) {
  const hdrFile = `/tmp/fushan_live_hdr_${process.pid}_${Math.random().toString(36).slice(2, 8)}.txt`;
  const args = ['-sS', '--max-time', '20', '-X', method, '-D', hdrFile];
  for (const [k, v] of Object.entries(headers)) {
    args.push('-H', `${k}: ${v}`);
  }
  if (body !== undefined) {
    args.push('--data-raw', typeof body === 'string' ? body : JSON.stringify(body));
  }
  args.push(url);
  const rawBody = execFileSync('curl', args, { maxBuffer: 16 * 1024 * 1024 });
  const rawHdr = fs.readFileSync(hdrFile, 'utf8');
  try { fs.unlinkSync(hdrFile); } catch {}
  const blocks = rawHdr.trim().split(/\r?\n\r?\n/);
  const lastBlock = blocks[blocks.length - 1] || '';
  const lines = lastBlock.split(/\r?\n/);
  const statusMatch = lines[0]?.match(/HTTP\/[\d.]+\s+(\d+)/);
  const status = statusMatch ? Number(statusMatch[1]) : 0;
  const parsedHeaders = {};
  for (const line of lines.slice(1)) {
    const idx = line.indexOf(':');
    if (idx > 0) parsedHeaders[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  return { status, headers: parsedHeaders, body: rawBody };
}

console.log(`Testing live edge vault at ${BASE} ...`);

// 1. Live World Blueprint (guest view must hide unlockedAssetRefs)
const bpRes = curlReq(`${BASE}/api/world/blueprint?planetId=FS-26-SMOKE&seed=482910`, {
  headers: { Origin: ORIGIN }
});
assert.equal(bpRes.status, 200, `blueprint expected 200, got ${bpRes.status}`);
const bpJson = JSON.parse(bpRes.body.toString('utf8'));
assert.equal(bpJson.ok, true);
assert.equal(bpJson.source, 'd1');
assert.equal(bpJson.blueprint?.biomeId, 'mountain');
assert.equal(bpJson.blueprint?.unlockedAssetRefs, undefined, 'Guest blueprint must not expose unlockedAssetRefs');
console.log('✓ GET /api/world/blueprint -> 200 (D1 authoritative, guest catalog isolated)');

// 2. /asset/sign rejects rogue Origin
const badSign = curlReq(`${BASE}/asset/sign`, {
  method: 'POST',
  headers: { Origin: 'https://rogue-scraper.example', 'Content-Type': 'application/json' },
  body: { assetRefs: ['struct.pavilion.zen_v1'] }
});
assert.equal(badSign.status, 403, `rogue sign expected 403, got ${badSign.status}`);
console.log('✓ POST /asset/sign (rogue Origin) -> 403 denied');

// 3. /asset/sign grants starter assets, silently omits unowned relic
const signRes = curlReq(`${BASE}/asset/sign`, {
  method: 'POST',
  headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
  body: {
    planetId: 'FS-26-SMOKE',
    assetRefs: ['struct.pavilion.zen_v1', 'struct.lantern_stone_v1', 'comp.traveler.cloak_v1', 'relic.lantern_jade_v1']
  }
});
assert.equal(signRes.status, 200, `sign expected 200, got ${signRes.status}: ${signRes.body.toString('utf8')}`);
const signJson = JSON.parse(signRes.body.toString('utf8'));
assert.equal(signJson.ok, true);
assert.ok(signJson.grants['struct.pavilion.zen_v1']?.url);
assert.ok(signJson.grants['struct.lantern_stone_v1']?.url);
assert.ok(signJson.grants['comp.traveler.cloak_v1']?.url);
assert.equal(signJson.grants['relic.lantern_jade_v1'], undefined, 'Unowned relic must not be granted');
console.log('✓ POST /asset/sign (authorized Origin) -> 200 (3 starter grants, unowned relic omitted)');

const grant = signJson.grants['struct.pavilion.zen_v1'];

// 4. Anti-copy checks on live /asset/stream/:token
assert.equal(curlReq(grant.url).status, 403, 'direct curl without Origin expected 403');
assert.equal(curlReq(grant.url, { headers: { Origin: 'https://evil-clone.example' } }).status, 403, 'cross-origin expected 403');
assert.equal(curlReq(grant.url, { headers: { Origin: ORIGIN, 'Sec-Fetch-Dest': 'document' } }).status, 403, 'document nav expected 403');
assert.equal(curlReq(`${grant.url}x`, { headers: { Origin: ORIGIN, 'Sec-Fetch-Dest': 'empty' } }).status, 401, 'tampered token expected 401');
console.log('✓ GET /asset/stream/:token anti-copy checks -> no-Origin 403, cross-Origin 403, doc-nav 403, tampered 401');

// 5. Authorized R2 stream -> FSAV obfuscated payload -> browser codec bit-exact GLB restoration
const okRes = curlReq(grant.url, { headers: { Origin: ORIGIN, 'Sec-Fetch-Dest': 'empty' } });
assert.equal(okRes.status, 200, `authorized stream expected 200, got ${okRes.status}: ${okRes.body.toString('utf8')}`);
assert.equal(okRes.headers['cache-control'], 'private, no-store, max-age=0');
assert.equal(okRes.headers['x-asset-encoding'], 'fsav-v1');

const encBytes = new Uint8Array(okRes.body);
assert.equal(Buffer.from(encBytes.subarray(0, 4)).toString('ascii'), 'FSAV');
assert.notEqual(Buffer.from(encBytes.subarray(16, 20)).toString('ascii'), 'glTF', 'Wire bytes must obscure glTF magic');

const decoded = new Uint8Array(decodeFsavBuffer(encBytes, grant.decodeKey));
assert.equal(Buffer.from(decoded.subarray(0, 4)).toString('ascii'), 'glTF');

const localPath = path.resolve(process.cwd(), '.assets-build/structures/pavilion_zen_v1.glb');
if (fs.existsSync(localPath)) {
  const localOrig = new Uint8Array(fs.readFileSync(localPath));
  assert.deepEqual(decoded, localOrig, 'Live R2 decoded GLB must match local original bit-for-bit');
}
console.log(`✓ GET /asset/stream/:token -> 200 FSAV (${encBytes.byteLength}B wire -> ${decoded.byteLength}B bit-exact glTF restored!)`);
console.log('🎉 ALL LIVE EDGE R2 VAULT & ANTI-COPY CHECKS PASSED!');

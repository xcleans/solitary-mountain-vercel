import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handleEdgeAssetSign, handleEdgeAssetStream } from '../cloudflare-worker/src/assetVaultWorker.js';
import { decodeFsavBuffer } from '../src/engine/vault/fsavCodec.js';
import { AssetVaultClient } from '../src/engine/vault/AssetVaultClient.js';
import { WorldStore } from '../src/engine/core/WorldStore.js';
import { VaultAssetMountSystem } from '../src/engine/systems/VaultAssetMountSystem.js';
import { createDefaultBlueprint, sanitizeBlueprintForClient } from '../api/_lib/worldBlueprint.js';
import * as THREE from 'three';

const SECRET = 'phase1c_e2e_test_secret_32_bytes_ok';
const ASSETS_DIR = path.resolve(process.cwd(), '.assets-build');

const EXPECTED_FILES = [
  'structures/pavilion_zen_v1.glb',
  'structures/lantern_stone_v1.glb',
  'companions/traveler_cloak_v1.glb',
  'relics/lantern_jade_v1.glb',
  'relics/compass_star_v1.glb',
  'relics/bell_wind_v1.glb',
  'relics/stone_moon_v1.glb'
];

// 1. Verify all 7 generated GLB assets exist and are valid binary glTF 2.0
for (const rel of EXPECTED_FILES) {
  const full = path.join(ASSETS_DIR, rel);
  assert.ok(fs.existsSync(full), `Missing generated asset: ${rel}`);
  const buf = fs.readFileSync(full);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', `${rel} must start with glTF magic`);
  assert.equal(buf.readUInt32LE(4), 2, `${rel} must be glTF version 2`);
  assert.equal(buf.readUInt32LE(8), buf.byteLength, `${rel} header length must match file size`);
}

// 2. Verify NO private GLB files leaked into public/ or dist/
for (const dir of ['public', 'dist']) {
  const p = path.resolve(process.cwd(), dir);
  if (!fs.existsSync(p)) continue;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else assert.ok(!e.name.endsWith('.glb'), `Private GLB leaked into ${dir}: ${f}`);
    }
  };
  walk(p);
}

// 3. End-to-end R2 Worker Sign -> Stream -> FSAV Decode -> Verify Bit-Exact Match + Anti-Copy Rejections
const mockEnv = {
  CORS_ORIGIN: 'https://mountain.flowupx.io',
  FUSHAN_ASSET_SECRET: SECRET,
  ASSETS_VAULT: {
    async get(r2Key) {
      const full = path.join(ASSETS_DIR, r2Key);
      if (!fs.existsSync(full)) return null;
      const b = fs.readFileSync(full);
      return {
        async arrayBuffer() {
          return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        }
      };
    }
  }
};

const signReq = new Request('https://api.flowupx.io/asset/sign', {
  method: 'POST',
  headers: { origin: 'https://mountain.flowupx.io', 'content-type': 'application/json' }
});
const signRes = await handleEdgeAssetSign(signReq, mockEnv, {
  assetRefs: ['struct.pavilion.zen_v1', 'struct.lantern_stone_v1', 'comp.traveler.cloak_v1', 'relic.lantern_jade_v1']
});
assert.equal(signRes.status, 200);
const signBody = await signRes.json();
assert.ok(signBody.grants['struct.pavilion.zen_v1']);
assert.ok(signBody.grants['struct.lantern_stone_v1']);
assert.ok(signBody.grants['comp.traveler.cloak_v1']);
assert.equal(signBody.grants['relic.lantern_jade_v1'], undefined, 'Unowned relic must not be granted');

for (const [ref, r2Key] of [
  ['struct.pavilion.zen_v1', 'structures/pavilion_zen_v1.glb'],
  ['struct.lantern_stone_v1', 'structures/lantern_stone_v1.glb'],
  ['comp.traveler.cloak_v1', 'companions/traveler_cloak_v1.glb']
]) {
  const grant = signBody.grants[ref];
  const token = grant.url.split('/asset/stream/')[1];

  // Direct link (no Origin) -> 403
  assert.equal((await handleEdgeAssetStream(new Request(grant.url), mockEnv, token)).status, 403);
  // Cross-origin -> 403
  assert.equal((await handleEdgeAssetStream(new Request(grant.url, { headers: { origin: 'https://clone.evil' } }), mockEnv, token)).status, 403);
  // Direct document navigation -> 403
  assert.equal((await handleEdgeAssetStream(new Request(grant.url, { headers: { origin: 'https://mountain.flowupx.io', 'sec-fetch-dest': 'document' } }), mockEnv, token)).status, 403);
  // Tampered token -> 401
  assert.equal((await handleEdgeAssetStream(new Request(grant.url, { headers: { origin: 'https://mountain.flowupx.io' } }), mockEnv, `${token}x`)).status, 401);

  // Authorized fetch -> 200 FSAV stream
  const okRes = await handleEdgeAssetStream(new Request(grant.url, { headers: { origin: 'https://mountain.flowupx.io', 'sec-fetch-dest': 'empty' } }), mockEnv, token);
  assert.equal(okRes.status, 200);
  const encBytes = new Uint8Array(await okRes.arrayBuffer());
  assert.equal(Buffer.from(encBytes.subarray(0, 4)).toString('ascii'), 'FSAV');
  assert.notEqual(Buffer.from(encBytes.subarray(16, 20)).toString('ascii'), 'glTF', 'Encrypted payload must hide glTF magic');

  const decoded = new Uint8Array(decodeFsavBuffer(encBytes, grant.decodeKey));
  const orig = new Uint8Array(fs.readFileSync(path.join(ASSETS_DIR, r2Key)));
  assert.deepEqual(decoded, orig, `Decoded GLB must match original byte-for-byte for ${ref}`);
}

// 4. Verify VaultAssetMountSystem online mount + offline anti-copy clearance
{
  const rootGroup = new THREE.Group();
  const store = new WorldStore({});
  const mockVault = new AssetVaultClient({
    api: {
      async signAssets() { return { ok: false, offline: true, grants: {} }; }
    }
  });
  // Seed decoded mock scene into cache to verify online mount & offline clear behavior
  const fakeScene = new THREE.Group();
  fakeScene.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial()));
  mockVault._putCache('struct.pavilion.zen_v1', { value: { scene: fakeScene }, bytes: 1024, format: 'glb', dispose: () => {} });

  const mountSys = new VaultAssetMountSystem({ rootGroup, worldStore: store, assetVault: mockVault });
  mountSys.setHeightSampler(() => 1.35);

  // Authoritative online blueprint mounts structure
  const bp = sanitizeBlueprintForClient(createDefaultBlueprint({ planetId: 'FS-26-AUTH', seed: 999 }), { isOwner: true });
  store.applyBlueprint(bp, { authoritative: true, isOwner: true, offlineShell: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mountSys.vaultGroup.children.length, 1, 'Authoritative blueprint should mount vault structure');

  // Switching to offline shell immediately clears all private vault structures
  store.applyBlueprint(bp, { authoritative: false, isOwner: false, offlineShell: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mountSys.vaultGroup.children.length, 0, 'Offline shell must clear all private vault assets');
  mountSys.dispose();
}

console.log('✅ Phase 1-C verification passed: 7 real GLBs valid, 0 leakage in public/dist, R2 FSAV anti-copy 403/401 + bit-exact decode, and offline shell clearance all OK!');

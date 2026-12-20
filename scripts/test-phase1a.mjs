import assert from 'node:assert/strict';
import {
  applyWorldMutation,
  createDefaultBlueprint,
  sanitizeBlueprintForClient
} from '../api/_lib/worldBlueprint.js';
import {
  encodeFsavEnvelope,
  isAllowedAssetOrigin,
  signAssetGrant,
  verifyAssetGrant
} from '../api/_lib/assetVault.js';
import { handleEdgeAssetSign, handleEdgeAssetStream } from '../cloudflare-worker/src/assetVaultWorker.js';
import { decodeFsavBuffer } from '../src/engine/vault/fsavCodec.js';
import { AssetVaultClient } from '../src/engine/vault/AssetVaultClient.js';
import { WorldStore } from '../src/engine/core/WorldStore.js';
import { CommandBus } from '../src/engine/core/CommandBus.js';
import { BiomeRegistry } from '../src/engine/biomes/BiomeRegistry.js';
import { EngineHost } from '../src/engine/core/EngineHost.js';
import { QualityManager } from '../src/engine/core/QualityManager.js';

const TEST_SECRET = 'phase1a_unit_test_secret_32_bytes_ok';

// 1. Authoritative WorldBlueprint + OpLog Mutation Rules
{
  const bp = createDefaultBlueprint({ planetId: 'FS-26-TEST', seed: 482910 });
  assert.equal(bp.version, 1);
  assert.equal(bp.biomeId, 'mountain');

  const ownerView = sanitizeBlueprintForClient(bp, { isOwner: true });
  const guestView = sanitizeBlueprintForClient(bp, { isOwner: false });
  assert.ok(Array.isArray(ownerView.unlockedAssetRefs));
  assert.equal(guestView.unlockedAssetRefs, undefined, 'Guest must not see unlocked catalog');

  // Valid mutation
  const m1 = applyWorldMutation(bp, {
    baseVersion: 1,
    clientTxId: 'tx_001',
    ops: [
      { type: 'terrain.setForm', payload: { form: 'crystal' } },
      { type: 'structure.place', payload: { uid: 'st_lamp1', assetRef: 'struct.lantern_stone_v1', pos: [0.5, 0.9, -0.4], rotY: 1.1 } }
    ]
  });
  assert.equal(m1.status, 200);
  assert.equal(m1.blueprint.version, 2);
  assert.equal(m1.blueprint.terrain.form, 'crystal');
  assert.equal(m1.blueprint.structures.length, 2);

  // Idempotent replay with same clientTxId
  const m1Replay = applyWorldMutation(m1.blueprint, {
    baseVersion: 1,
    clientTxId: 'tx_001',
    ops: [{ type: 'terrain.setForm', payload: { form: 'gold' } }]
  });
  assert.equal(m1Replay.status, 200);
  assert.equal(m1Replay.idempotent, true);
  assert.equal(m1Replay.blueprint.terrain.form, 'crystal');

  // Optimistic lock conflict (stale baseVersion)
  const mConflict = applyWorldMutation(m1.blueprint, {
    baseVersion: 1,
    clientTxId: 'tx_002',
    ops: [{ type: 'terrain.setForm', payload: { form: 'gold' } }]
  });
  assert.equal(mConflict.status, 409);
  assert.equal(mConflict.conflict, true);

  // Entitlement enforcement: unowned relic must be rejected
  const mDenied = applyWorldMutation(m1.blueprint, {
    baseVersion: 2,
    clientTxId: 'tx_003',
    ops: [{ type: 'structure.place', payload: { uid: 'st_cheat', assetRef: 'relic.lantern_jade_v1', pos: [0, 1, 0] } }]
  });
  assert.equal(mDenied.status, 400);
  assert.match(mDenied.error, /not unlocked/i);
}

// 2. AssetVault HMAC Token + Server/Browser FSAV Bit-Exact Codec + Anti-Copy Checks
{
  assert.equal(isAllowedAssetOrigin('https://mountain.flowupx.io'), true);
  assert.equal(isAllowedAssetOrigin('https://evil-scraper.example.com'), false);

  const grant = signAssetGrant({
    assetRef: 'struct.pavilion.zen_v1',
    planetId: 'FS-26-TEST',
    origin: 'https://mountain.flowupx.io',
    ttlSec: 90,
    secret: TEST_SECRET
  });
  assert.ok(grant?.token && grant?.decodeKey);

  // Verify valid origin
  const ok = verifyAssetGrant(grant.token, { origin: 'https://mountain.flowupx.io', secret: TEST_SECRET });
  assert.equal(ok.ok, true);

  // Reject wrong origin
  const badOrigin = verifyAssetGrant(grant.token, { origin: 'https://evil.example', secret: TEST_SECRET });
  assert.equal(badOrigin.ok, false);

  // Reject expired token
  const expired = verifyAssetGrant(grant.token, { origin: 'https://mountain.flowupx.io', secret: TEST_SECRET, now: grant.expiresAt + 1000 });
  assert.equal(expired.ok, false);

  // Simulated GLB binary (starts with ASCII "glTF")
  const fakeGlb = new Uint8Array(6000);
  fakeGlb.set([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00], 0);
  for (let i = 8; i < fakeGlb.length; i++) fakeGlb[i] = (i * 37) & 0xff;

  const encoded = encodeFsavEnvelope(fakeGlb, ok.nonceHex, ok.decodeKeyBytes);
  // Raw encoded header must NOT leak "glTF" magic
  const gltfSlice = encoded.subarray(16, 20);
  assert.notDeepEqual(Array.from(gltfSlice), [0x67, 0x6c, 0x54, 0x46]);

  // Browser pure decoder restores exact bytes
  const decodedBuf = decodeFsavBuffer(encoded, grant.decodeKey);
  assert.deepEqual(new Uint8Array(decodedBuf), fakeGlb);
}

// 3. Cloudflare Worker R2 Sign + Stream Security End-to-End (Mock R2)
{
  const fakeBin = new Uint8Array(1024);
  fakeBin.set([0x67, 0x6c, 0x54, 0x46], 0);
  for (let i = 4; i < fakeBin.length; i++) fakeBin[i] = i & 0xff;

  const mockEnv = {
    CORS_ORIGIN: 'https://mountain.flowupx.io',
    FUSHAN_ASSET_SECRET: TEST_SECRET,
    ASSETS_VAULT: {
      async get(key) {
        if (key !== 'structures/pavilion_zen_v1.glb') return null;
        return { async arrayBuffer() { return fakeBin.buffer.slice(0); } };
      }
    }
  };

  // Disallowed origin rejected on /asset/sign
  const badSignReq = new Request('https://api.flowupx.io/asset/sign', {
    method: 'POST',
    headers: { origin: 'https://rogue.site', 'content-type': 'application/json' }
  });
  const badSignRes = await handleEdgeAssetSign(badSignReq, mockEnv, { assetRefs: ['struct.pavilion.zen_v1'] });
  assert.equal(badSignRes.status, 403);

  // Allowed origin signs starter asset, silently drops unowned relic
  const goodSignReq = new Request('https://api.flowupx.io/asset/sign', {
    method: 'POST',
    headers: { origin: 'https://mountain.flowupx.io', 'content-type': 'application/json' }
  });
  const goodSignRes = await handleEdgeAssetSign(goodSignReq, mockEnv, {
    assetRefs: ['struct.pavilion.zen_v1', 'relic.lantern_jade_v1']
  });
  assert.equal(goodSignRes.status, 200);
  const signJson = await goodSignRes.json();
  assert.ok(signJson.grants['struct.pavilion.zen_v1']);
  assert.equal(signJson.grants['relic.lantern_jade_v1'], undefined);

  const grant = signJson.grants['struct.pavilion.zen_v1'];
  const token = grant.url.split('/asset/stream/')[1];

  // Direct browser document navigation denied
  const navReq = new Request(grant.url, {
    method: 'GET',
    headers: { origin: 'https://mountain.flowupx.io', 'sec-fetch-dest': 'document' }
  });
  assert.equal((await handleEdgeAssetStream(navReq, mockEnv, token)).status, 403);

  // Missing origin direct curl denied
  const curlReq = new Request(grant.url, { method: 'GET' });
  assert.equal((await handleEdgeAssetStream(curlReq, mockEnv, token)).status, 403);

  // Legitimate fetch returns FSAV stream decoded by browser codec
  const okStreamReq = new Request(grant.url, {
    method: 'GET',
    headers: { origin: 'https://mountain.flowupx.io', 'sec-fetch-dest': 'empty' }
  });
  const okStreamRes = await handleEdgeAssetStream(okStreamReq, mockEnv, token);
  assert.equal(okStreamRes.status, 200);
  assert.equal(okStreamRes.headers.get('cache-control'), 'private, no-store, max-age=0');
  const streamBytes = new Uint8Array(await okStreamRes.arrayBuffer());
  assert.deepEqual(new Uint8Array(decodeFsavBuffer(streamBytes, grant.decodeKey)), fakeBin);
}

// 4. Frontend Core: WorldStore + CommandBus + BiomeRegistry + EngineHost + AssetVaultClient LRU
{
  const legacyState = { mountainForm: 'stone' };
  const store = new WorldStore(legacyState);
  let serverBp = createDefaultBlueprint({ planetId: 'FS-26-CLI', seed: 123456 });

  const mockApi = {
    async getWorldBlueprint() {
      return { ok: true, isOwner: true, blueprint: sanitizeBlueprintForClient(serverBp, { isOwner: true }) };
    },
    async mutateWorld(req) {
      const r = applyWorldMutation(serverBp, req);
      if (r.status === 200) {
        serverBp = r.blueprint;
        return { ok: true, version: serverBp.version, blueprint: sanitizeBlueprintForClient(serverBp, { isOwner: true }) };
      }
      return { ok: false, conflict: Boolean(r.conflict), error: r.error, blueprint: r.blueprint };
    }
  };

  await store.hydrateFromServer(mockApi, { planetId: 'FS-26-CLI', seed: 123456 });
  assert.equal(store.isAuthoritative, true);
  assert.equal(store.version, 1);

  const bus = new CommandBus({ worldStore: store, api: mockApi });
  const r1 = await bus.dispatch(
    { type: 'terrain.setForm', payload: { form: 'gold' } },
    { inverseOp: { type: 'terrain.setForm', payload: { form: 'stone' } } }
  );
  assert.equal(r1.ok, true);
  assert.equal(store.version, 2);
  assert.equal(legacyState.mountainForm, 'gold');

  // Undo restores stone and syncs version 3
  await bus.undo();
  assert.equal(store.version, 3);
  assert.equal(legacyState.mountainForm, 'stone');

  // Rejected mutation rolls back optimistic preview
  const bad = await bus.dispatch({
    type: 'structure.place',
    payload: { uid: 'x', assetRef: 'relic.not_owned', pos: [0, 1, 0] }
  });
  assert.equal(bad.ok, false);
  assert.equal(store.blueprint.structures.length, 1);

  // BiomeRegistry + EngineHost
  const registry = new BiomeRegistry();
  let mounted = false;
  let disposed = false;
  registry.register('mountain', async () => () => ({
    id: 'mountain',
    mount() { mounted = true; },
    update() {},
    sampleHeight() { return 1.0; },
    applyBlueprint() {},
    dispose() { disposed = true; }
  }));

  const qm = new QualityManager({ forcedTier: 'high' });
  const vault = new AssetVaultClient({ api: mockApi, maxBytes: 100 });
  let evictedCount = 0;
  vault._putCache('a', { value: 1, bytes: 60, format: 'bin', dispose: () => { evictedCount++; } });
  vault._putCache('b', { value: 2, bytes: 60, format: 'bin', dispose: () => { evictedCount++; } });
  assert.equal(evictedCount, 1, 'LRU cache must evict oldest asset when exceeding maxBytes');
  assert.equal(vault.has('a'), false);
  assert.equal(vault.has('b'), true);

  const host = new EngineHost({
    container: null,
    qualityManager: qm,
    worldStore: store,
    commandBus: bus,
    biomeRegistry: registry,
    assetVault: vault
  });
  await host.mountBiome('mountain');
  assert.equal(mounted, true);
  host.dispose();
  assert.equal(disposed, true);
}

console.log('✅ Phase 1-A verification passed: WorldBlueprint, Mutate, FSAV Codec, R2 Edge Security, WorldStore/CommandBus, BiomeRegistry, AssetVaultClient LRU all OK!');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildViewportChunksResponse,
  deriveHexChunkSpec,
  hexDistance,
  hexToWorld,
  validateChunkUnlock
} from '../api/_lib/hexRange.js';
import {
  decodeFsavEnvelope,
  encodeFsavEnvelope,
  resolvePrivateAsset,
  signAssetGrant,
  verifyAssetGrant
} from '../api/_lib/assetVault.js';
import { WORLD_FEATURE_FLAGS } from '../api/_lib/worldBlueprint.js';
import { FEATURE_FLAGS } from '../src/engine/core/featureFlags.js';
import {
  buildOriginFoothillSkirtGeometry,
  buildWeldedHexChunkGeometry,
  createRangeWorldField,
  HEX_DIRS
} from '../src/engine/range/RangeHeightField.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function readGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('utf8', 0, 4), 'glTF', `${filePath} must have valid glTF magic`);
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  assert.equal(jsonType, 0x4e4f534a, `${filePath} chunk 0 must be JSON`);
  return JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
}

console.log('=== 《千里浮山》Stage A + Stage B (Milestone 1) 自动化验收 ===');

// 1. 验证 Stage A 真 Blender 4.5 3A 资产（6 个 KTX2 + Draco GLB + QA PNG）
const expectedAssets = [
  { file: 'hex_ridge_spire_v1.glb', ktx2: true, qa: 'hex_ridge_spire_v1.png' },
  { file: 'hex_canyon_falls_v1.glb', ktx2: true, qa: 'hex_canyon_falls_v1.png' },
  { file: 'hex_saddle_cloud_v1.glb', ktx2: true, qa: 'hex_saddle_cloud_v1.png' },
  { file: 'cliff_rock_eastern_kit_v1.glb', ktx2: true, qa: 'cliff_rock_eastern_kit_v1.png' },
  { file: 'poi_cliff_pavilion_3a_v1.glb', ktx2: false, qa: 'poi_cliff_pavilion_3a_v1.png' },
  { file: 'poi_cloud_bridge_3a_v1.glb', ktx2: false, qa: 'poi_cloud_bridge_3a_v1.png' },
  { file: 'tripo_hero_rock_v1.glb', ktx2: true, qa: 'tripo_hero_rock_v1.png' },
  { file: 'tripo_pavilion_v1.glb', ktx2: true, qa: 'tripo_pavilion_v1.png' }
];

for (const item of expectedAssets) {
  const glbPath = path.join(ROOT, '.assets-build', 'range', item.file);
  const qaPath = path.join(ROOT, '.assets-build', 'qa', item.qa);
  assert.ok(fs.existsSync(glbPath), `Missing 3A GLB: ${glbPath}`);
  assert.ok(fs.existsSync(qaPath), `Missing QA render: ${qaPath}`);
  const gltf = readGlbJson(glbPath);
  const used = new Set(gltf.extensionsUsed || []);
  assert.ok(used.has('KHR_draco_mesh_compression'), `${item.file} must use Draco compression`);
  assert.ok(!used.has('EXT_meshopt_compression'), `${item.file} must not require Meshopt decoder`);
  if (item.ktx2) {
    assert.ok(used.has('KHR_texture_basisu'), `${item.file} must embed KTX2 BasisU textures`);
  }
}
console.log('[PASS] 1. 8 个真 Blender/Tripo 3A GLB 资产完整通过 KTX2 + Draco + 无 Meshopt + QA 校验');

// 2. 验证零 .glb 泄漏到 public/ 且自托管 Basis / Draco 解码器就绪
const publicFiles = walkFiles(path.join(ROOT, 'public'));
const leakedGlbs = publicFiles.filter((f) => f.endsWith('.glb') || f.endsWith('.gltf'));
assert.equal(leakedGlbs.length, 0, `Public directory must contain 0 .glb files, found: ${leakedGlbs.join(', ')}`);
assert.ok(fs.existsSync(path.join(ROOT, 'public/basis/basis_transcoder.wasm')), 'Missing self-hosted basis_transcoder.wasm');
assert.ok(fs.existsSync(path.join(ROOT, 'public/draco/draco_decoder.wasm')), 'Missing self-hosted draco_decoder.wasm');
console.log('[PASS] 2. public/ 零 .glb 泄漏 + 自托管 KTX2/Draco 解码器完备');

// 3. 验证 Feature Flag 默认隔离 + Vercel API <= 12 函数红线
assert.equal(FEATURE_FLAGS.ENABLE_INFINITE_RANGE, false, 'ENABLE_INFINITE_RANGE must default to false');
assert.equal(WORLD_FEATURE_FLAGS.ENABLE_INFINITE_RANGE, false, 'Server WORLD_FEATURE_FLAGS.ENABLE_INFINITE_RANGE must default to false');
const apiFunctions = walkFiles(path.join(ROOT, 'api')).filter((f) => f.endsWith('.js') && !f.includes(`${path.sep}_lib${path.sep}`));
assert.ok(apiFunctions.length <= 12, `Vercel Hobby cap exceeded: ${apiFunctions.length} > 12`);
console.log(`[PASS] 3. Feature Flag 默认关闭（主站零污染）+ Vercel api/ 函数数 ${apiFunctions.length}/12 合规`);

// 4. 验证六边形轴向拓扑 + 防跳块解锁校验 + 视野裁剪（ring <= 3）
assert.equal(hexDistance(0, 0, 1, 0), 1);
assert.equal(hexDistance(0, 0, 2, -1), 2);
const wp10 = hexToWorld(1, 0);
assert.ok(wp10.x > 3.5 && wp10.z > 2.0, 'hexToWorld(1,0) axial projection valid');

const unlockedSet = new Set(['0,0']);
const unlockedRows = [{ q: 0, r: 0, archetype_id: 'origin_mountain', bridge_mask: 0, unlocked_at: Date.now() }];
const badUnlock = validateChunkUnlock({ q: 2, r: 0, unlockedSet });
assert.equal(badUnlock.ok, false);
assert.equal(badUnlock.status, 403, 'Non-adjacent jump unlock must be rejected with 403');

const okUnlock = validateChunkUnlock({ q: 1, r: 0, unlockedSet });
assert.equal(okUnlock.ok, true);
assert.ok(okUnlock.bridgeMask > 0, 'Adjacent unlock must auto-connect bridgeMask to (0,0)');
const spec10 = deriveHexChunkSpec('FS-26-TEST', 482910, 1, 0);
unlockedRows.push({ q: 1, r: 0, archetype_id: spec10.archetypeId, bridge_mask: okUnlock.bridgeMask, unlocked_at: Date.now() });

// 验证视野裁剪永远上限 ring <= 3（放入一个超远区块 (5,0) 确认被裁剪）
const farSpec = deriveHexChunkSpec('FS-26-TEST', 482910, 5, 0);
unlockedRows.push({ q: 5, r: 0, archetype_id: farSpec.archetypeId, bridge_mask: 0, unlocked_at: Date.now() });
const vp = buildViewportChunksResponse({
  planetId: 'FS-26-TEST',
  seed: 482910,
  centerQ: 0,
  centerR: 0,
  ring: 99,
  unlockedRows
});
assert.equal(vp.ring, 3, 'Viewport ring must be strictly clamped to <= 3');
assert.ok(vp.unlocked.some((c) => c.key === '1,0'), 'Nearby chunk (1,0) included in viewport');
assert.ok(!vp.unlocked.some((c) => c.key === '5,0'), 'Distant chunk (5,0) culled from viewport');
assert.ok(vp.frontier.length >= 6, 'Frontier gates computed for unlocked ring');
assert.ok(vp.requiredAssetRefs.includes('range.kit.cliff_rock_v1'), 'Required R2 asset refs populated');
console.log('[PASS] 4. 六边形拓扑、防跳块 403 拦截、视野裁剪（ring<=3）与自动云桥联结通过');

// 5. 验证私有 R2 资产目录注册 + FSAV 流式混淆往返解密（真 3A GLB）
for (const ref of [
  'range.hex.ridge_spire_v1',
  'range.hex.canyon_falls_v1',
  'range.hex.saddle_cloud_v1',
  'range.kit.cliff_rock_v1',
  'range.kit.tripo_hero_rock_v1',
  'range.poi.cliff_pavilion_v1',
  'range.poi.tripo_pavilion_v1',
  'range.poi.cloud_bridge_v1'
]) {
  const meta = resolvePrivateAsset(ref);
  assert.ok(meta && meta.r2Key?.startsWith('range/'), `Missing or invalid vault ref: ${ref}`);
}

const grant = signAssetGrant({
  planetId: 'FS-26-TEST',
  assetRef: 'range.hex.ridge_spire_v1',
  origin: 'https://mountain.flowupx.io'
});
const verified = verifyAssetGrant(grant.token, { origin: 'https://mountain.flowupx.io' });
assert.equal(verified.ok, true);
const rawGlb = fs.readFileSync(path.join(ROOT, '.assets-build/range/hex_ridge_spire_v1.glb'));
const protectedBuf = encodeFsavEnvelope(rawGlb, verified.nonceHex, verified.decodeKeyBytes);
assert.notEqual(Buffer.from(protectedBuf.subarray(0, 4)).toString('utf8'), 'glTF', 'Protected stream must hide glTF magic');
assert.equal(Buffer.from(protectedBuf.subarray(0, 4)).toString('utf8'), 'FSAV', 'Protected stream must carry FSAV header');
const decodedBuf = decodeFsavEnvelope(protectedBuf, grant.decodeKey);
assert.equal(Buffer.compare(rawGlb, Buffer.from(decodedBuf)), 0, 'FSAV decode round-trip must be byte-exact');
console.log('[PASS] 5. 私有 R2 资产目录与 FSAV 流式混淆解密（byte-exact）通过');

// 6. 验证方案 A「一脉相连 · 无缝自然山系拼接」数学不变量（共享边 0 接缝 + 鞍部不归零 + 原点余脉裙边 + 稀疏点睛云桥）
const sevenCluster = [
  { q: 0, r: 0, archetypeId: 'origin_mountain' },
  ...HEX_DIRS.map(([q, r], i) => ({
    q,
    r,
    archetypeId: i % 3 === 0 ? 'ridge_spire' : (i % 3 === 1 ? 'canyon_falls' : 'saddle_cloud'),
    macroScaleY: 1.0
  }))
];
const rangeField = createRangeWorldField({ seed: 482910, unlockedChunks: sevenCluster });

// 6a) 7 峰 12 条邻边中，深渊裂谷桥必须严格克制（砍掉至少 60% 以上蜘蛛网桥）
assert.ok(rangeField.chasmEdges.length <= 5, `Chasm bridges must be sparse (<= 5 out of 12), got ${rangeField.chasmEdges.length}`);

// 6b) 验证相邻两块 (1,0) 与 (0,1) 共享边上世界顶点高度与法线 0 接缝（< 1e-4）
const geoA = buildWeldedHexChunkGeometry(1, 0, rangeField, { subdiv: 12 });
const geoB = buildWeldedHexChunkGeometry(0, 1, rangeField, { subdiv: 12 });
const cA = hexToWorld(1, 0);
const cB = hexToWorld(0, 1);
const posA = geoA.attributes.position;
const normA = geoA.attributes.normal;
const posB = geoB.attributes.position;
const normB = geoB.attributes.normal;
let sharedMatched = 0;
for (let i = 0; i < posA.count; i++) {
  const ax = cA.x + posA.getX(i);
  const ay = posA.getY(i);
  const az = cA.z + posA.getZ(i);
  if (ay < -0.15) continue;
  for (let j = 0; j < posB.count; j++) {
    const bx = cB.x + posB.getX(j);
    const by = posB.getY(j);
    const bz = cB.z + posB.getZ(j);
    if (by < -0.15) continue;
    if (Math.hypot(ax - bx, az - bz) < 1e-3) {
      assert.ok(Math.abs(ay - by) < 1e-4, `Seam height mismatch: ${ay} vs ${by}`);
      assert.ok(Math.abs(normA.getY(i) - normB.getY(j)) < 1e-4, `Seam normal mismatch: ${normA.getY(i)} vs ${normB.getY(j)}`);
      sharedMatched++;
      break;
    }
  }
}
assert.ok(sharedMatched >= 10, `Expected >= 10 seamlessly welded shared-edge vertices, got ${sharedMatched}`);

// 6c) 非裂谷邻边中点必须保持连绵山梁海拔（>= 0.35，严禁归零）
const chasmKeys = new Set(rangeField.chasmEdges.map((e) => e.key));
let ridgeEdgesChecked = 0;
for (const [q, r] of HEX_DIRS) {
  const ek = `0,0|${q},${r}` < `${q},${r}|0,0` ? `0,0|${q},${r}` : `${q},${r}|0,0`;
  if (chasmKeys.has(ek)) continue;
  const wp = hexToWorld(q, r);
  const midY = rangeField.sampleHeight(wp.x * 0.5, wp.z * 0.5);
  assert.ok(midY >= 0.35, `Non-chasm saddle midpoint (${q},${r}) dropped too low: ${midY}`);
  ridgeEdgesChecked++;
}
assert.ok(ridgeEdgesChecked >= 3, 'At least 3 non-chasm welded saddles must exist around Origin');

// 6d) 原点 (0,0) 余脉融合裙边生成校验 + 水密底部岩根校验（杜绝底部视角看空）
const skirtGeo = buildOriginFoothillSkirtGeometry(rangeField, { subdiv: 12 });
assert.ok(skirtGeo && skirtGeo.index.count > 100, 'Origin foothill saddle skirt geometry must be non-empty');

let chunkBottomVerts = 0;
let chunkDeepestY = 0;
for (let i = 0; i < posA.count; i++) {
  if (normA.getY(i) < -0.25) chunkBottomVerts++;
  if (posA.getY(i) < chunkDeepestY) chunkDeepestY = posA.getY(i);
}
assert.ok(chunkBottomVerts >= 100, `Chunk must have solid downward-facing underside shell, got ${chunkBottomVerts}`);
assert.ok(chunkDeepestY <= -1.0, `Chunk floating underside rock root must descend <= -1.0, got ${chunkDeepestY}`);

const skirtNorm = skirtGeo.attributes.normal;
let skirtBottomVerts = 0;
for (let i = 0; i < skirtNorm.count; i++) {
  if (skirtNorm.getY(i) < -0.25) skirtBottomVerts++;
}
assert.ok(skirtBottomVerts >= 60, `Origin foothill skirt must have solid underside shell, got ${skirtBottomVerts}`);

geoA.dispose();
geoB.dispose();
skirtGeo.dispose();
console.log(`[PASS] 6. 方案 A 无缝山系+水密底壳校验通过（共享边焊接顶点=${sharedMatched}, 稀疏云桥=${rangeField.chasmEdges.length}/12, 底壳深度=${chunkDeepestY.toFixed(2)}）`);

console.log('=== ALL RANGE MILESTONE 1 CHECKS PASSED ===');

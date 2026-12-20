import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolvePrivateAsset, signAssetGrant, verifyAssetGrant } from '../api/_lib/assetVault.js';
import {
  applyWorldMutation,
  classifyPathBridges,
  createDefaultBlueprint,
  DEFAULT_STARTER_ASSETS,
  sanitizeBlueprintForClient
} from '../api/_lib/worldBlueprint.js';
import { classifyPathBridgesLocal, sampleSlopeTilt } from '../src/engine/systems/BuilderSystem.js';
import { CameraRigSystem } from '../src/engine/systems/CameraRigSystem.js';
import { buildTravelerWaypoints, pickAutonomousGoal } from '../src/engine/systems/TravelerAI.js';

console.log('Running Phase 3 unit tests...');

// 1) 校验 6 套新增 3A 诗意建筑私密资产已注册、可签发且本地 .assets-build 均为合法 binary glTF 2.0，且 0 泄漏至 public/ 或 dist/
const newStructs = [
  'struct.teahouse_wood_v1',
  'struct.lighthouse_star_v1',
  'struct.windmill_mini_v1',
  'struct.campfire_warm_v1',
  'struct.dock_boat_v1',
  'struct.windchime_arch_v1'
];
for (const ref of newStructs) {
  assert.ok(DEFAULT_STARTER_ASSETS.includes(ref), `starter asset missing: ${ref}`);
  const meta = resolvePrivateAsset(ref);
  assert.ok(meta && meta.r2Key.endsWith('.glb'), `private catalog missing: ${ref}`);
  const glbPath = path.resolve(process.cwd(), '.assets-build', meta.r2Key);
  assert.ok(fs.existsSync(glbPath), `built glb missing: ${glbPath}`);
  const header = fs.readFileSync(glbPath).subarray(0, 4).toString('ascii');
  assert.equal(header, 'glTF', `invalid glTF magic for ${ref}`);

  const grant = signAssetGrant({
    assetRef: ref,
    planetId: 'FS-26-P3',
    ownerHash: 'owner123',
    origin: 'https://mountain.flowupx.io',
    secret: 'test_secret'
  });
  const verified = verifyAssetGrant(grant.token, { origin: 'https://mountain.flowupx.io', secret: 'test_secret' });
  assert.equal(verified.ok, true, `grant verification failed for ${ref}`);
}

for (const dirName of ['public', 'dist']) {
  const dir = path.resolve(process.cwd(), dirName);
  if (!fs.existsSync(dir)) continue;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else assert.ok(!e.name.endsWith('.glb'), `SECURITY VIOLATION: raw .glb leaked in ${full}`);
    }
  };
  walk(dir);
}
console.log('✓ 6 new private R2 PBR GLB assets valid & 0 .glb leakage');

// 2) 校验服务端权威结构建造（含坡面 tilt）与一笔成路 + 自动生桥（石拱桥 / 悬索吊桥）
const bp = createDefaultBlueprint({ planetId: 'FS-26-BUILD', seed: 123456, biomeId: 'island' });
assert.deepEqual(bp.paths, []);

// 遇水自动生成石拱桥
const waterStroke = [
  [-0.9, 0.32, 0.0, 0.0],
  [-0.4, 0.01, 0.0, 0.92],
  [0.1, -0.02, 0.0, 0.95],
  [0.6, 0.35, 0.0, 0.0]
];
// 跨深谷自动生成悬索吊桥
const valleyStroke = [
  [-1.0, 0.95, 0.5, 0.0],
  [-0.5, 0.52, 0.5, 0.0],
  [0.0, 0.42, 0.5, 0.0],
  [0.6, 0.92, 0.5, 0.0]
];

const mut1 = applyWorldMutation(bp, {
  baseVersion: 1,
  clientTxId: 'tx_p3_1',
  ops: [
    {
      type: 'structure.place',
      payload: {
        uid: 'st_camp_1',
        assetRef: 'struct.campfire_warm_v1',
        pos: [0.42, 0.65, -0.28],
        rotY: 0.7,
        tilt: [0.12, -0.09],
        scale: 1.0
      }
    },
    { type: 'path.add', payload: { uid: 'path_water_1', points: waterStroke } },
    { type: 'path.add', payload: { uid: 'path_valley_1', points: valleyStroke } }
  ]
});
assert.equal(mut1.status, 200);
assert.equal(mut1.blueprint.structures.length, 2);
assert.deepEqual(mut1.blueprint.structures[1].tilt, [0.12, -0.09]);
assert.equal(mut1.blueprint.paths.length, 2);
assert.equal(mut1.blueprint.paths[0].bridges[0]?.kind, 'arch', 'water crossing should produce stone arch bridge');
assert.equal(mut1.blueprint.paths[1].bridges[0]?.kind, 'suspension', 'valley crossing should produce rope suspension bridge');

// 前后端桥梁分类一致性
const localWaterBridges = classifyPathBridgesLocal(
  waterStroke.map((p) => p.slice(0, 3)),
  waterStroke.map((p) => p[3])
);
assert.deepEqual(localWaterBridges, classifyPathBridges(waterStroke.map((p) => p.slice(0, 3)), waterStroke.map((p) => p[3])));

// 访客脱敏视图可见 paths 与 structures，但绝不暴露 unlockedAssetRefs
const guestView = sanitizeBlueprintForClient(mut1.blueprint, { isOwner: false });
assert.equal(guestView.paths.length, 2);
assert.equal(guestView.unlockedAssetRefs, undefined);

// path.remove 验证
const mut2 = applyWorldMutation(mut1.blueprint, {
  baseVersion: mut1.blueprint.version,
  clientTxId: 'tx_p3_2',
  ops: [{ type: 'path.remove', payload: { uid: 'path_valley_1' } }]
});
assert.equal(mut2.status, 200);
assert.equal(mut2.blueprint.paths.length, 1);

// 未解锁遗珍建筑应被拒绝
const rogueMut = applyWorldMutation(mut2.blueprint, {
  baseVersion: mut2.blueprint.version,
  clientTxId: 'tx_p3_rogue',
  ops: [{ type: 'structure.place', payload: { uid: 'st_bad', assetRef: 'relic.compass_star_v1', pos: [0, 0.5, 0] } }]
});
assert.equal(rogueMut.status, 400);
console.log('✓ Authoritative structure tilt, path.add/remove & arch/suspension auto-bridges passed');

// 3) 校验坡面法线倾角采样
const slopeRes = sampleSlopeTilt((x, z) => 0.8 + x * 0.45 - z * 0.25, 0.2, 0.1);
assert.ok(slopeRes.slope > 0.45);
assert.ok(Math.abs(slopeRes.tilt[0]) <= 0.26 && Math.abs(slopeRes.tilt[1]) <= 0.26);
console.log('✓ Slope-normal alignment helper passed');

// 4) 校验 TravelerAI 路径优先过桥寻路 + 闲置烤营火/悬崖观星 POI 决策
const routeWithBridge = buildTravelerWaypoints({
  start: { x: -0.85, z: 0.05 },
  goal: { x: 0.58, z: -0.05 },
  paths: mut1.blueprint.paths
});
assert.ok(routeWithBridge.some((wp) => wp.onPath), 'Traveler should prefer walking across built bridge path');

const campfireGoal = pickAutonomousGoal({
  pois: [{ uid: 'st_camp_1', poiKind: 'warmth', x: 0.42, y: 0.65, z: -0.28 }],
  paths: [],
  currentPos: { x: 0, z: 0 },
  rng: () => 0.2
});
assert.equal(campfireGoal.activity, 'warm_fire');

const cliffGoal = pickAutonomousGoal({
  pois: [],
  paths: [],
  currentPos: { x: 0.2, z: 0.2 },
  rng: () => 0.9
});
assert.equal(cliffGoal.activity, 'gaze_cosmos');
console.log('✓ TravelerAI bridge-preferring pathfinding & autonomous POI selection passed');

// 5) 校验「降落岛心」沉浸相机平滑俯冲与回升
const rig = new CameraRigSystem();
const mockState = { scaleLog: 0, yaw: 0.4, pitch: 0.35, panX: 0, panY: 0, panZ: 0 };
rig.update({ state: mockState, microVis: 0, mountainVis: 1, peakY: 1.8, dt: 0.016 });
const orbitDist = rig.camera.position.length();
assert.ok(orbitDist > 8.5, `expected orbit distance > 8.5, got ${orbitDist}`);

rig.enterImmersion({ x: 0.8, y: 0.5, z: 0.6, yaw: 0.5 });
assert.equal(rig.isImmersionActive(), true);
for (let i = 0; i < 80; i++) {
  rig.update({ state: mockState, microVis: 0, mountainVis: 1, peakY: 1.8, dt: 0.016 });
}
assert.ok(Math.abs(rig.camera.position.x - 0.8) < 0.05, 'camera should dive smoothly to eye-level X');
assert.ok(Math.abs(rig.camera.position.y - 0.84) < 0.05, 'camera should dive smoothly to eye-level Y');
assert.ok(rig.camera.near < 0.06, 'near plane should tighten in island-surface view');

rig.panImmersion(0.5, 0.4);
assert.ok(rig.immersionPitch > 0.5, 'immersion pitch should tilt up toward stars');

rig.exitImmersion();
for (let i = 0; i < 80; i++) {
  rig.update({ state: mockState, microVis: 0, mountainVis: 1, peakY: 1.8, dt: 0.016 });
}
assert.equal(rig.isImmersionActive(), false);
assert.ok(rig.camera.position.length() > 8.5, 'camera should smoothly return to orbit');
console.log('✓ Island-surface immersion camera dive & return passed');

console.log('🎉 ALL PHASE 3 UNIT TESTS PASSED!');

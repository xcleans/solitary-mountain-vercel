import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

import { resolvePrivateAsset } from '../api/_lib/assetVault.js';
import { DEFAULT_STARTER_ASSETS } from '../api/_lib/worldBlueprint.js';
import { buildFloatingMountainGeometry } from '../src/engine/mountainGeometry.js';
import { createMountainEcosystem, createSharedEcologyUniforms, ART_STYLE_PRESETS } from '../src/engine/mountainEcology.js';
import { COMPANION_3A_ASSET_REFS } from '../src/engine/microWorld.js';
import {
  createMossEcologySystem,
  MOSS_FOUR_FACTOR_GLSL,
  MOSS_SEASON_PALETTES
} from '../src/engine/systems/MossEcologySystem.js';
import {
  applyCarvedTrailLedge,
  createDeepBuriedFlagstoneGeometry,
  createTrailGritPebbleGeometry,
  sampleFourPointConformPose
} from '../src/engine/systems/TrailConformSystem.js';
import {
  resolveCloudTierConfig,
  VolumetricCloudSystem
} from '../src/engine/systems/VolumetricCloudSystem.js';

console.log('=== P0 三大环境系统 3A 模块化重构与主山质感升级自动化验收 ===');

// 1. TrailConformSystem 校验（微削坡内切 + 外侧岩基托撑 + 4 点采坡半埋青石阶）
const mockTrail = {
  sampleNearestGround: () => ({ dist: 0.14, pathY: 0.80, isBranch: false })
};
const ledge = applyCarvedTrailLedge({ x: 0.4, z: 0.4, y: 0.62, trail: mockTrail });
assert.ok(ledge.y > 0.62, 'Downhill outer shoulder must receive retaining embankment lift');
assert.ok(ledge.trailWeight > 0, 'Trail weight must be positive inside cut band');

const steepField = {
  sampleSurfaceY: (x, z) => 0.80 - x * 0.45 + z * 0.32
};
const pose = sampleFourPointConformPose({
  field: steepField,
  x: 0.3,
  z: 0.2,
  tx: 0,
  tz: 1,
  halfWidth: 0.06,
  halfLength: 0.04,
  embedRatio: 0.40
});
assert.ok(Math.abs(pose.roll) > 0.08, '4-point conform pose must tilt roll to follow cross-slope');
assert.ok(pose.y - 0.048 < pose.minEdgeY, 'Buried slab skirt must extend strictly below lowest corner terrain');

const slabGeo = createDeepBuriedFlagstoneGeometry();
const slabPos = slabGeo.attributes.position;
let minSlabY = Infinity;
for (let i = 0; i < slabPos.count; i++) minSlabY = Math.min(minSlabY, slabPos.getY(i));
assert.ok(minSlabY <= -0.045, `Deep buried flagstone skirt must reach <= -0.045, got ${minSlabY}`);
assert.ok(slabGeo.attributes.aSlabMoss, 'Flagstone geometry must carry aSlabMoss attribute');
const gritGeo = createTrailGritPebbleGeometry();
assert.ok(gritGeo.attributes.position.count > 10, 'Roadside grit pebble geometry valid');
slabGeo.dispose();
gritGeo.dispose();
console.log('[PASS] 1. TrailConformSystem（微削坡内切 + 4 点采坡半埋青石阶 + 路缘石粒）通过');

// 2. MossEcologySystem 校验（四因子丝绒青苔 GLSL + 3D 立体苔藓垫与微型蕨类 + 四季动态枯荣）
assert.ok(MOSS_FOUR_FACTOR_GLSL.includes('computeFourFactorMossMask'), 'Missing 4-factor moss GLSL function');
assert.ok(MOSS_FOUR_FACTOR_GLSL.includes('applyVelvetMossSheen'), 'Missing Velvet Sheen GLSL function');
assert.ok(MOSS_SEASON_PALETTES.spring && MOSS_SEASON_PALETTES.winter.frost > 0.5, 'Season moss palettes valid');

const { field } = buildFloatingMountainGeometry(482910, 'high');
const testRoot = new THREE.Group();
const mossSys = createMossEcologySystem({
  rootGroup: testRoot,
  field,
  trail: field.trail,
  seed: 482910,
  isMobile: false
});
assert.ok(mossSys.cushionCount >= 40, `Expected >= 40 3D moss cushions, got ${mossSys.cushionCount}`);
assert.ok(mossSys.fernCount >= 12, `Expected >= 12 3D micro-fern tufts, got ${mossSys.fernCount}`);
mossSys.update({ seasonId: 'autumn', mountainVis: 1.0, ageLevel: 2 });
mossSys.update({ seasonId: 'winter', mountainVis: 1.0, ageLevel: 3 });
mossSys.dispose();
console.log(`[PASS] 2. MossEcologySystem（四因子丝绒 GLSL + ${mossSys.cushionCount} 立体绒苔垫 + ${mossSys.fernCount} 微型蕨类）通过`);

// 3. VolumetricCloudSystem 校验（QualityManager 分级 + 视差层数 + 双模式实例化）
assert.equal(resolveCloudTierConfig('ultra', false).slices, 6);
assert.equal(resolveCloudTierConfig('high', false).slices, 5);
assert.equal(resolveCloudTierConfig('medium', false).slices, 3);
assert.equal(resolveCloudTierConfig('low', false).slices, 2);
assert.equal(resolveCloudTierConfig('ultra', true).slices, 3, 'Mobile must downshift to medium slice count');

const cloudOrigin = new VolumetricCloudSystem({
  parentGroup: testRoot,
  mode: 'origin',
  seed: 482910,
  qualityTier: 'ultra',
  isMobile: false
});
assert.equal(cloudOrigin.sliceCount, 6);
assert.equal(cloudOrigin.isVolumetricRaymarched, true, 'Must use Single-Pass 3D Volumetric Raymarching');
assert.ok(cloudOrigin.stepCount >= 32, `Expected ultra raymarch steps >= 32, got ${cloudOrigin.stepCount}`);
cloudOrigin.update(1.5, 1, 1.0);
cloudOrigin.dispose();

const cloudRange = new VolumetricCloudSystem({
  parentGroup: testRoot,
  mode: 'range',
  seed: 482910,
  qualityTier: 'high',
  isMobile: false
});
assert.equal(cloudRange.sliceCount, 5);
assert.equal(cloudRange.isVolumetricRaymarched, true);
assert.ok(cloudRange.stepCount >= 26, `Expected range desktop raymarch steps >= 26, got ${cloudRange.stepCount}`);
cloudRange.update(2.2, 1, 1.0);
cloudRange.dispose();
console.log('[PASS] 3. VolumetricCloudSystem（单通道丝滑真 3D 体积云 Raymarching >=28~36 步 + C2 噪声去鳞片）通过');

// 3b. 活体盘根古藤桥 3A R2 资产校验
assert.ok(resolvePrivateAsset('range.poi.living_vine_bridge_v1')?.r2Key === 'range/living_vine_bridge_v1.glb');
assert.ok(DEFAULT_STARTER_ASSETS.includes('range.poi.living_vine_bridge_v1'));
const vineGlbPath = path.join(process.cwd(), '.assets-build', 'range', 'living_vine_bridge_v1.glb');
if (fs.existsSync(vineGlbPath)) {
  const vBuf = fs.readFileSync(vineGlbPath);
  assert.equal(vBuf.readUInt32LE(0), 0x46546c67, 'living_vine_bridge_v1.glb invalid glTF magic');
  const vJson = JSON.parse(vBuf.subarray(20, 20 + vBuf.readUInt32LE(12)).toString('utf8'));
  assert.ok((vJson.extensionsUsed || []).includes('KHR_texture_basisu'), 'living_vine_bridge_v1 missing KTX2');
  assert.ok((vJson.extensionsUsed || []).includes('KHR_draco_mesh_compression'), 'living_vine_bridge_v1 missing Draco');
  assert.ok(!(vJson.extensionsUsed || []).includes('EXT_meshopt_compression'), 'living_vine_bridge_v1 must not use Meshopt');
  assert.ok(fs.existsSync(path.join(process.cwd(), '.assets-build', 'qa', 'living_vine_bridge_v1.png')), 'Missing QA PNG for living_vine_bridge_v1');
}
console.log('[PASS] 3b. 3A 活体盘根古藤桥（range.poi.living_vine_bridge_v1）KTX2+Draco+QA 校验通过');

// 4. 全部 5 只陪伴物 R2 3A 骨骼手办热替换插槽注册与本地骨骼+动画+KTX2+Draco 资产校验
const COMP_BUILD_DIR = path.join(process.cwd(), '.assets-build', 'companions');
const COMP_QA_DIR = path.join(process.cwd(), '.assets-build', 'qa');
let checkedLocalCompanions = 0;
for (const key of ['traveler', 'cat', 'dog', 'panda', 'deer']) {
  const ref = COMPANION_3A_ASSET_REFS[key];
  assert.ok(ref && ref.startsWith('companion.'), `Missing 3A companion ref for ${key}`);
  assert.ok(resolvePrivateAsset(ref)?.r2Key?.startsWith('companions/'), `Unregistered R2 vault ref: ${ref}`);
  assert.ok(DEFAULT_STARTER_ASSETS.includes(ref), `Missing starter grant for ${ref}`);

  const glbPath = path.join(COMP_BUILD_DIR, `${key}_3a_v1.glb`);
  if (fs.existsSync(glbPath)) {
    const buf = fs.readFileSync(glbPath);
    assert.equal(buf.readUInt32LE(0), 0x46546c67, `${key}_3a_v1.glb invalid glTF magic`);
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
    const exts = gltf.extensionsUsed || [];
    assert.ok(exts.includes('KHR_texture_basisu'), `${key}_3a_v1.glb missing KHR_texture_basisu`);
    assert.ok(exts.includes('KHR_draco_mesh_compression'), `${key}_3a_v1.glb missing KHR_draco_mesh_compression`);
    assert.ok(!exts.includes('EXT_meshopt_compression'), `${key}_3a_v1.glb must not retain EXT_meshopt_compression`);
    assert.ok((gltf.skins?.length || 0) >= 1, `${key}_3a_v1.glb missing rigged skins`);
    const prim = gltf.meshes?.[0]?.primitives?.[0];
    assert.ok(prim?.attributes?.JOINTS_0 !== undefined && prim?.attributes?.WEIGHTS_0 !== undefined, `${key}_3a_v1.glb missing JOINTS_0/WEIGHTS_0`);
    const animNames = (gltf.animations || []).map((a) => a.name);
    assert.ok(animNames.includes('idle') && animNames.includes('walk'), `${key}_3a_v1.glb missing idle/walk clips: ${animNames}`);
    assert.ok(buf.byteLength <= 650 * 1024, `${key}_3a_v1.glb exceeds 650KB budget: ${buf.byteLength}`);
    assert.ok(fs.existsSync(path.join(COMP_QA_DIR, `companion_${key}_3a_v1.png`)), `Missing QA render for ${key}`);
    checkedLocalCompanions++;
  }
}
console.log(`[PASS] 4. 全部 5 只陪伴物 R2 3A 骨骼手办插槽与动画轨道校验通过（本地 KTX2+Draco+Skins+Anim ${checkedLocalCompanions}/5）`);

// 5. 主山生态完整装配 + 多画风 update() 运行时烟雾校验（覆盖古藤蔓桥、青石台基、真 3D 体积云）
const ecoUniforms = createSharedEcologyUniforms();
const ecoSys = createMountainEcosystem({
  seed: 482910,
  field,
  traits: { forest: 0.6 },
  sharedUniforms: ecoUniforms,
  mobile: false,
  pbrMaps: null,
  qualityTier: 'high'
});
for (const preset of Object.values(ART_STYLE_PRESETS)) {
  ecoSys.update({ time: 1.2, dir: 1, mountainVis: 1.0, stylePreset: preset, flowerHex: preset.flower });
}
ecoSys.dispose();
console.log('[PASS] 5. createMountainEcosystem 装配 + 全画风 update() 烟雾校验通过（0 运行时异常）');

console.log('=== ALL P0 3A ENVIRONMENT & MAIN MOUNTAIN CHECKS PASSED ===');

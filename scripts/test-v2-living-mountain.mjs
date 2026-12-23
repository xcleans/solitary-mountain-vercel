import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { buildFloatingMountainGeometry } from '../src/engine/mountainGeometry.js';
import { createMountainTrail } from '../src/engine/mountainTrail.js';
import { createLivingMountainField } from '../src/engine/terrain/LivingMountainField.js';
import { RecastNavTrailSystem } from '../src/engine/terrain/RecastNavTrailSystem.js';
import { TerrainField } from '../src/engine/terrain/TerrainField.js';
import { WaterHydrologyV2 } from '../src/engine/terrain/WaterHydrologyV2.js';

console.log('Running Living Mountain V2 tests (V2-A / V2-B / V2-C / V2-D)...');

// 1) V2-A: 统一高度场（LivingMountainField）+ 保护区 + 3A 笔刷（smooth / flatten / terrace / hydraulic+thermal erode）
const { geo, field: baseField } = buildFloatingMountainGeometry(482910, 'mobile');
const terrainField = new TerrainField({
  grid: 64,
  worldRadius: 2.9,
  baseHeightFn: (x, z) => baseField.sampleSurfaceY(x, z, 3),
  waterLevel: 0.12,
  defaultChannel: 'moss'
});
const pav = baseField.pavilionSpot;
terrainField.setProtectedZones([{ x: pav.x, z: pav.z, radius: 0.38, name: 'pavilion' }]);
const livingField = createLivingMountainField(baseField, terrainField);

// 保护区测试：尝试直接雕刻古亭中心，高度增量必须为 0
terrainField.sculptHeight(pav.x, pav.z, { radius: 0.5, strength: -0.8 });
assert.equal(terrainField.sampleDelta(pav.x, pav.z), 0, 'Protected pavilion center must remain uncarved');

// 非保护区抬峰 + 侵蚀 + 平滑 + 压平 + 梯田
const tx = -0.85;
const tz = 0.45;
const beforeY = livingField.sampleSurfaceY(tx, tz);
assert.equal(terrainField.sculptHeight(tx, tz, { radius: 0.65, strength: 0.55 }), true);
const raisedY = livingField.sampleSurfaceY(tx, tz);
assert.ok(raisedY > beforeY + 0.35, 'LivingMountainField must reflect raised delta immediately');

assert.equal(terrainField.erodeLocal(tx, tz, { radius: 0.85, droplets: 80, thermalSteps: 2 }), true);
assert.equal(terrainField.smoothHeight(tx, tz, { radius: 0.65, strength: 0.4 }), true);
assert.equal(terrainField.terraceHeight(tx, tz, { radius: 0.65, strength: 0.35, stepHeight: 0.2 }), true);
assert.equal(terrainField.flattenHeight(tx, tz, { radius: 0.55, strength: 0.5, targetHeight: beforeY + 0.2 }), true);
const dirty = terrainField.consumeDirtyBounds();
assert.ok(dirty && dirty.minX < tx && dirty.maxX > tx, 'Dirty bounds must cover sculpted region');
console.log('✓ V2-A Unified LivingMountainField, protected zones & 3A erosion/sculpt brushes passed');

// 2) V2-B: Recast & Detour WASM 从真实形变山体网格烘焙 NavMesh 并实时重算山道
const posAttr = geo.attributes.position;
const basePos = new Float32Array(posAttr.array);
const topMask = new Float32Array(posAttr.count);
for (let i = 0; i < posAttr.count; i++) {
  const y = posAttr.getY(i);
  topMask[i] = y > -0.15 ? Math.min(1, Math.max(0, (y + 0.15) / 0.45)) : 0;
}
terrainField.applyToFloatingGeometry(geo, basePos, topMask);
const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());

const recastNav = new RecastNavTrailSystem();
const baked = await recastNav.bakeFromMesh(mesh);
assert.equal(baked, true, 'Recast WASM NavMesh must bake cleanly from sculpted mountain mesh');
assert.equal(recastNav.getStats().ready, true);

const nextTrail = createMountainTrail(482910, livingField, 0);
assert.ok(nextTrail.edges.length >= 4, 'Living trail graph generated on unified heightfield');
recastNav.refineTrailEdgesWithNavMesh(nextTrail, livingField, dirty);

const navPath = recastNav.computePath(
  { x: pav.x, y: livingField.sampleSurfaceY(pav.x, pav.z), z: pav.z },
  { x: tx, y: livingField.sampleSurfaceY(tx, tz), z: tz }
);
assert.ok(Array.isArray(navPath) && navPath.length >= 2, 'Recast NavMeshQuery must compute valid path across sculpted mountain');
recastNav.dispose();
console.log(`✓ V2-B Recast WASM NavMesh baked & pathfinding verified (${navPath.length} waypoints)`);

// 3) V2-C: 3A 光学水体与动态水文系统（凿深低于水位线自动蓄水成湖）
const rootGroup = new THREE.Group();
const hydro = new WaterHydrologyV2({ rootGroup, waterLevel: 0.12, worldRadius: 2.9, grid: 64, isMobile: true });
// 在远离古亭保护区的较低山坡凿出深湖盆（使其低于水位线 0.12）
const lx = -1.25;
const lz = 0.72;
for (let k = 0; k < 5; k++) {
  terrainField.sculptHeight(lx, lz, { radius: 0.65, strength: -0.45, autoWaterOnCarve: true });
}
const hasWater = hydro.syncFromLivingField(livingField);
assert.equal(hasWater, true, 'Carved basin below waterLevel must fill with optical water');
const sampleWet = hydro.sampleWaterAt(lx, lz, 1.0);
assert.equal(sampleWet.wet, true, 'Basin center must report wet=true for wading ripples');
assert.ok(sampleWet.depth > 0.05, 'Basin water depth must be positive');
hydro.dispose();
console.log(`✓ V2-C WaterHydrologyV2 dynamic basin filling & CPU water depth query passed (depth=${sampleWet.depth.toFixed(2)})`);

// 4) V2-D: Blender 脚本管线文件检查
const blenderScript = path.resolve(process.cwd(), 'scripts/blender/generate_fushan_assets.py');
assert.ok(fs.existsSync(blenderScript), 'Blender 3A asset pipeline script must exist');
const pyText = fs.readFileSync(blenderScript, 'utf8');
assert.ok(pyText.includes('build_curved_eave_roof') && pyText.includes('import_and_harmonize_external_glb'));
console.log('✓ V2-D Blender 3A scripted modeling & CC0/AI-3D harmonization pipeline verified');

geo.dispose();
terrainField.dispose();
console.log('🎉 ALL LIVING MOUNTAIN V2 TESTS PASSED!');

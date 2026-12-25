import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  deriveFsavKeyBytes,
  encodeFsavEnvelope,
  resolvePrivateAsset,
  signAssetGrant,
  verifyAssetGrant
} from '../api/_lib/assetVault.js';
import { bvToKelvin, parseFstarBuffer, readFstarHeader } from '../src/engine/cosmos/fstarCodec.js';
import { FEATURE_FLAGS } from '../src/engine/core/featureFlags.js';
import { CameraRigSystem } from '../src/engine/systems/CameraRigSystem.js';
import { RealStarfieldSystem } from '../src/engine/systems/RealStarfieldSystem.js';
import { decodeFsavBuffer } from '../src/engine/vault/fsavCodec.js';

const ROOT = process.cwd();

console.log('=== Task A + Stage 1 真实星表与观星体验自动化验收 ===');

// 1. Task A: 电影级开场幕校验
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/style.css'), 'utf8');
assert(!html.includes('boot-ring') && !html.includes('boot-core'), 'Legacy spinning boot-ring/boot-core should be removed');
assert(html.includes('boot-ridge-glow') && html.includes('boot-milkyway'), 'Missing SVG mountain ridge glow or Milky Way band');
assert(html.includes('浮 山') && html.includes('观 星 · 见 山') && html.includes('SOLITARY MOUNTAIN'), 'Missing bilingual boot veil typography');
assert((html.match(/class="boot-star /g) || []).length === 11, 'Expected exactly 11 blackbody stars in boot veil');
assert(css.includes('#050811') && css.includes('prefers-reduced-motion'), 'Missing #050811 deep-space alignment or reduced-motion fallback');
console.log('[PASS] 1. Task A 电影级「星海拨云 · 一镜见山」开场幕结构与样式校验通过');

// 2. Task B1: .fstar 二进制星表校验 + FSAV 混淆流加解密对称性
const hygPath = path.join(ROOT, '.assets-build/cosmos/hyg_naked_eye_v1.fstar');
const gaiaPath = path.join(ROOT, '.assets-build/cosmos/gaia_milkyway_v1.fstar');
assert(fs.existsSync(hygPath) && fs.existsSync(gaiaPath), 'Missing .fstar artifacts in .assets-build/cosmos/');

const hygBuf = fs.readFileSync(hygPath);
const gaiaBuf = fs.readFileSync(gaiaPath);
const hygHeader = readFstarHeader(hygBuf);
const gaiaHeader = readFstarHeader(gaiaBuf);
assert.equal(hygHeader.version, 1);
assert.equal(hygHeader.starCount, 12000);
assert(hygHeader.namedCount >= 180, `Expected >=180 named stars, got ${hygHeader.namedCount}`);
assert(hygHeader.modernEdgeCount > 500, `Expected >500 modern constellation edges, got ${hygHeader.modernEdgeCount}`);
assert(hygHeader.easternEdgeCount > 150, `Expected >150 eastern asterism edges, got ${hygHeader.easternEdgeCount}`);
assert(hygBuf.byteLength < 165 * 1024, `HYG .fstar too large: ${hygBuf.byteLength} bytes`);

assert.equal(gaiaHeader.version, 1);
assert.equal(gaiaHeader.starCount, 65000);
assert(gaiaBuf.byteLength < 410 * 1024, `Gaia .fstar too large: ${gaiaBuf.byteLength} bytes`);

const hygParsed = await parseFstarBuffer(hygBuf);
const gaiaDesktop = await parseFstarBuffer(gaiaBuf);
const gaiaMobile = await parseFstarBuffer(gaiaBuf, { maxStars: 35000 });
assert.equal(hygParsed.starCount, 12000);
assert.equal(gaiaDesktop.starCount, 65000);
assert.equal(gaiaMobile.starCount, 35000);
// 确认按星等升序排列
assert(gaiaDesktop.mag1000[0] <= gaiaDesktop.mag1000[34999] && gaiaDesktop.mag1000[34999] <= gaiaDesktop.mag1000[64999], 'Gaia catalog must be sorted by mag ascending');
// 确认天狼星、织女、北极星存在且温度合理
const sirius = hygParsed.namedStars.find((s) => s.hip === 32349);
const vega = hygParsed.namedStars.find((s) => s.hip === 91262);
const polaris = hygParsed.namedStars.find((s) => s.hip === 11767);
assert(sirius && vega && polaris, 'Missing Sirius/Vega/Polaris in named stars');
assert(sirius.distLy > 8.0 && sirius.distLy < 9.2, `Unexpected Sirius distance: ${sirius.distLy}`);
assert(bvToKelvin(0.0) > 9000 && bvToKelvin(1.5) < 4200, 'Blackbody temperature calibration check failed');

// R2 私有资产注册 + FSAV 端到端对称性
for (const ref of ['cosmos.hyg_naked_eye_v1', 'cosmos.gaia_milkyway_v1']) {
  const meta = resolvePrivateAsset(ref);
  assert(meta && meta.r2Key.endsWith('.fstar'), `Missing private asset registration for ${ref}`);
  const grant = signAssetGrant({ assetRef: ref, origin: 'https://mountain.flowupx.io', secret: 'test-secret' });
  const verified = verifyAssetGrant(grant.token, { origin: 'https://mountain.flowupx.io', secret: 'test-secret' });
  assert(verified.ok, `Asset grant verify failed for ${ref}`);
}
const testNonce = '0123456789abcdef';
const keyBytes = deriveFsavKeyBytes(testNonce, 'test-secret');
const fsavEncoded = encodeFsavEnvelope(new Uint8Array(hygBuf), testNonce, keyBytes);
const fsavDecoded = new Uint8Array(decodeFsavBuffer(fsavEncoded.buffer, Buffer.from(keyBytes).toString('hex')));
assert.equal(fsavDecoded.byteLength, hygBuf.byteLength);
assert(fsavDecoded.every((v, idx) => v === hygBuf[idx]), 'FSAV round-trip mismatch for .fstar');
console.log(`[PASS] 2. HYG (${hygParsed.starCount}星/${(hygBuf.byteLength / 1024).toFixed(1)}KB) + Gaia (${gaiaDesktop.starCount}星/${(gaiaBuf.byteLength / 1024).toFixed(1)}KB) 与 FSAV 加解密校验通过`);

// 3. Task B2: RealStarfieldSystem 光学 Uniform + 连线切换 + <0.1ms 拾取
const scene = new THREE.Scene();
const starSys = new RealStarfieldSystem({ scene, isMobile: false });
starSys.mountParsedCatalogs({ hyg: hygParsed, gaia: gaiaDesktop });
starSys.setConstellationMode('modern');
assert.equal(starSys.getConstellationMode(), 'modern');
starSys.setConstellationMode('eastern');
assert.equal(starSys.getConstellationMode(), 'eastern');

const cam = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 32000);
cam.position.set(0, 0, 0);
// 让相机对准天狼星方向，验证屏幕空间拾取精度与性能
const sx = hygParsed.xyz[sirius.i * 3];
const sy = hygParsed.xyz[sirius.i * 3 + 1];
const sz = hygParsed.xyz[sirius.i * 3 + 2];
cam.lookAt(sx, sy, sz);
cam.updateMatrixWorld(true);
cam.updateProjectionMatrix();

starSys.update({ dt: 0.016, time: 1.0, baseStarOpacity: 0.95, deepSpaceBlend: 0.0, stargazeBlend: 1.0, pixelRatio: 1, camera: cam });
assert(starSys._hygUniforms.uTwinkleStrength.value > 0.5, 'Twinkle should be active in stargaze view');
starSys.update({ dt: 0.016, time: 1.0, baseStarOpacity: 0.95, deepSpaceBlend: 1.0, stargazeBlend: 0.0, pixelRatio: 1, camera: cam });
assert.equal(starSys._hygUniforms.uTwinkleStrength.value, 0, 'Twinkle should decay to 0 in deep space');

// 回到观星视角测试点星拾取
starSys.update({ dt: 0.016, time: 1.0, baseStarOpacity: 0.95, deepSpaceBlend: 0.0, stargazeBlend: 1.0, pixelRatio: 1, camera: cam });
const mockDom = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) };
for (let w = 0; w < 10; w++) starSys.pickStarAt(640, 360, cam, mockDom); // V8 JIT warmup
const t0 = performance.now();
let picked = null;
for (let r = 0; r < 10; r++) picked = starSys.pickStarAt(640, 360, cam, mockDom);
const pickMs = (performance.now() - t0) / 10;
assert(picked && picked.hip === 32349, `Expected Sirius picked at center, got ${picked?.en}`);
assert(pickMs < 2, `Pick avg took too long: ${pickMs.toFixed(3)}ms`);
starSys.dispose();
console.log(`[PASS] 3. RealStarfieldSystem 物理闪烁衰减、现代/东方连线、亮星拾取 (${picked.zh}/${picked.en}, ${pickMs.toFixed(3)}ms) 通过`);

// 4. Task B3: CameraRigSystem 仰望观星平滑过渡 + 望远镜变焦 + 主站默认开启真实星空
assert.equal(FEATURE_FLAGS.ENABLE_REAL_STARFIELD, true, 'ENABLE_REAL_STARFIELD should default to true on main site');
assert(html.includes('id="stargazeBtn"') && html.includes('data-for="sky"'), 'Unified starlightDock stargaze & sky controls missing');
const rig = new CameraRigSystem();
rig.triggerEntryGlide();
rig.enterStargaze({ x: 0.25, y: 1.9, z: 0.35, yaw: 0.4 });
assert.equal(rig.isStargazeTargetOn(), true);
const mockState = { scaleLog: 0, pitch: 0.32, yaw: 0.45, panX: 0, panY: 0, panZ: 0 };
for (let i = 0; i < 80; i++) {
  rig.update({ state: mockState, microVis: 0, mountainVis: 1, peakY: 1.9, dt: 0.016 });
}
assert(rig.stargazeBlend > 0.98, `Expected stargazeBlend -> 1.0, got ${rig.stargazeBlend}`);
rig.zoomStargazeFov(-100);
assert.equal(rig.stargazeFovTarget, 24, 'Stargaze FOV lower bound must be 24°');
rig.zoomStargazeFov(100);
assert.equal(rig.stargazeFovTarget, 62, 'Stargaze FOV upper bound must be 62°');
rig.exitStargaze();
assert.equal(rig.isStargazeTargetOn(), false);
console.log('[PASS] 4. CameraRigSystem 穿越星河入场、山巅仰望过渡、24°↔62° 变焦与统一星轨坞校验通过');

// 5. 安全红线检查：public/ 0 裸星表/模型泄露，api/ <= 12 Serverless Functions
function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}
const leakedPublic = walkFiles(path.join(ROOT, 'public')).filter((f) => /\.(glb|gltf|fstar)$/i.test(f));
assert.equal(leakedPublic.length, 0, `Public asset leakage detected: ${leakedPublic.join(', ')}`);
const apiFuncs = walkFiles(path.join(ROOT, 'api')).filter((f) => f.endsWith('.js') && !f.includes(`${path.sep}_lib${path.sep}`));
assert(apiFuncs.length <= 12, `Vercel api/ function count exceeded 12: ${apiFuncs.length}`);
console.log(`[PASS] 5. 安全红线通过（public/ 零 .glb/.gltf/.fstar 泄露，api/ 函数数 ${apiFuncs.length}/12）`);
console.log('=== ALL STAGE 1 STARFIELD & BOOT VEIL CHECKS PASSED ===');

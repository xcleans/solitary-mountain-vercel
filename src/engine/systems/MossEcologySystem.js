import * as THREE from 'three';
import { mulberry32 } from '../seasons.js';

// =========================================================================
// MossEcologySystem：真实双层立体苔藓生态（P0 3A 重构）
// 1) Shader 四因子丝绒青苔混合函数（背阳阴坡法线 + 溪涧湿度 + 岩缝 AO + 山道石缝）+ Velvet Sheen 丝绒柔光边缘
// 2) 3D 立体绒苔枕 + 微型蕨类 InstancedMesh（替代旧版 36 个悬浮粒子 ageMossPoints）
// 3) 四季动态枯荣（春翠绿 → 夏深碧 → 秋黄褐 → 冬覆薄霜）
// =========================================================================

// 可复用于主山 (naturalAAA / mountainEcology) 与无限山脉 (RangeTerrainMaterial) 的四因子丝绒苔藓 GLSL 核心片段
export const MOSS_FOUR_FACTOR_GLSL = /* glsl */ `
float computeFourFactorMossMask(
  vec3 worldNorm,
  vec3 sunDir,
  float streamMoisture,
  float rockAo,
  float trailSeam,
  float macroNoise,
  float fineNoise,
  float elevationMask
) {
  float up = clamp(worldNorm.y, 0.0, 1.0);
  // 1) 背阳阴坡因子（太阳背光面更潮湿葱郁，杜绝均匀油漆绿）
  vec2 nHoriz = length(worldNorm.xz) > 0.001 ? normalize(worldNorm.xz) : vec2(0.0);
  vec2 sHoriz = length(sunDir.xz) > 0.001 ? normalize(sunDir.xz) : vec2(0.7, 0.7);
  float shadySide = smoothstep(0.55, -0.55, dot(nHoriz, sHoriz));
  float slopeFactor = smoothstep(0.24, 0.72, up + (shadySide - 0.35) * 0.18 + (macroNoise - 0.5) * 0.18);

  // 2) 溪涧湿度因子（近水岩壁高湿生厚苔）
  float wetFactor = smoothstep(0.08, 0.78, streamMoisture) * 0.55;

  // 3) 岩石凹缝 AO 因子（裂隙凹处优先积水生苔）
  float creviceFactor = smoothstep(0.88, 0.34, rockAo) * 0.42;

  // 4) 山道石缝边缘因子（青石阶侧缘与切坡槽长出深翠边苔）
  float trailFactor = smoothstep(0.10, 0.65, trailSeam) * 0.48;

  float combined = slopeFactor * (0.68 + 0.32 * shadySide) + wetFactor + creviceFactor + trailFactor;
  // 高频绒毛微起伏破碎边缘，杜绝塑料边界
  float microFuzz = (fineNoise - 0.5) * 0.24;
  return clamp(smoothstep(0.36, 0.84, combined + microFuzz) * elevationMask, 0.0, 1.0);
}

vec3 applyVelvetMossSheen(vec3 mossAlbedo, vec3 worldNorm, vec3 viewDir, float mossMask, float fineNoise, float snowMask) {
  float ndv = max(dot(normalize(viewDir), normalize(worldNorm)), 0.0);
  // 丝绒苔藓掠射柔光边缘（Velvet Sheen）：光线在细密绒毛尖端发生前向微散射
  float velvetRim = pow(1.0 - ndv, 2.35) * smoothstep(0.15, 0.85, worldNorm.y);
  vec3 sheenCol = mix(mossAlbedo * vec3(1.25, 1.48, 1.05), vec3(0.76, 0.92, 0.64), 0.32);
  float fuzzGrain = 0.88 + 0.24 * fineNoise;
  vec3 enriched = mossAlbedo * fuzzGrain + sheenCol * velvetRim * 0.38 * (1.0 - snowMask * 0.85);
  return mix(mossAlbedo, enriched, mossMask);
}
`;

export const MOSS_SEASON_PALETTES = Object.freeze({
  spring: {
    base: new THREE.Color(0x2e663d),
    tip: new THREE.Color(0x528e50),
    fern: new THREE.Color(0x397345),
    frost: 0.08
  },
  summer: {
    base: new THREE.Color(0x205233),
    tip: new THREE.Color(0x3d7a46),
    fern: new THREE.Color(0x29633a),
    frost: 0.02
  },
  autumn: {
    base: new THREE.Color(0x6b6b32),
    tip: new THREE.Color(0xb29642),
    fern: new THREE.Color(0x8c6d32),
    frost: 0.10
  },
  winter: {
    base: new THREE.Color(0x4b6b58),
    tip: new THREE.Color(0xc5d8d6),
    fern: new THREE.Color(0x5d7a6e),
    frost: 0.78
  }
});

// 3D 低面数立体绒苔垫几何体（半球蓬松团簇 + 底部嵌岩裙边，约 48 tris）
function createMossCushionGeometry() {
  const geo = new THREE.IcosahedronGeometry(0.055, 1);
  const pos = geo.attributes.position;
  const vHeight = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const lump = 0.84 + 0.20 * Math.sin(ang * 3.0 + y * 28.0) + 0.10 * Math.cos(ang * 5.0);
    x *= lump * 1.24;
    z *= lump * 1.06;
    // 顶部饱满圆润、底部微平且向下嵌入岩体 -0.018 防止悬空
    y = y >= 0 ? y * 0.56 * lump : y * 0.32;
    pos.setXYZ(i, x, y, z);
    vHeight[i] = Math.max(0, Math.min(1, (y + 0.015) / 0.048));
  }
  geo.setAttribute('aMossTop', new THREE.BufferAttribute(vHeight, 1));
  geo.computeVertexNormals();
  return geo;
}

// 微型立体蕨类簇（3 片向外舒展弯曲的羽状蕨叶，约 36 tris）
function createMicroFernGeometry() {
  const pos = [];
  const norm = [];
  const topAttr = [];
  const idx = [];
  let vBase = 0;

  for (let f = 0; f < 4; f++) {
    const yaw = (f / 4) * Math.PI * 2 + 0.4;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const segs = 3;
    const len = 0.075 + (f % 2) * 0.016;
    const maxW = 0.022;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * len;
      const archY = Math.sin(t * Math.PI * 0.78) * 0.042 + (1 - t) * 0.005;
      const w = maxW * Math.sin(t * Math.PI * 0.92 + 0.15) * (1 - t * 0.35);
      for (const side of [-1, 1]) {
        const lx = r;
        const lz = side * w;
        const wx = lx * cy - lz * sy;
        const wz = lx * sy + lz * cy;
        pos.push(wx, archY, wz);
        norm.push(cy * 0.25, 0.92, sy * 0.25);
        topAttr.push(t);
      }
      if (s < segs) {
        const b = vBase + s * 2;
        idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    vBase += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aMossTop', new THREE.Float32BufferAttribute(topAttr, 1));
  geo.setIndex(idx);
  return geo;
}

/**
 * 在主山溪涧湿岩、古亭石基、石阶缝隙与树根阴面散布 3D 立体绒苔垫与微型蕨类
 */
export function createMossEcologySystem({
  rootGroup,
  field,
  trail = null,
  seed = 2026,
  sharedUniforms = null,
  isMobile = false
}) {
  const group = new THREE.Group();
  group.name = 'MossEcology3D';
  rootGroup.add(group);

  const rand = mulberry32((Math.abs(Number(seed) || 1) * 919 + 331) >>> 0);
  const cushionPlacements = [];
  const fernPlacements = [];

  const sampleY = (x, z) => (field?.sampleSurfaceY ? field.sampleSurfaceY(x, z, 4) : 0.4);
  const sampleNormal = (x, z) => {
    const eps = 0.05;
    const hL = sampleY(x - eps, z);
    const hR = sampleY(x + eps, z);
    const hD = sampleY(x, z - eps);
    const hU = sampleY(x, z + eps);
    const v = new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize();
    return v;
  };

  const pushCushion = (x, z, scaleMul = 1.0, addFern = false) => {
    const r = Math.hypot(x, z);
    if (r > 1.72) return;
    const y = sampleY(x, z);
    if (!Number.isFinite(y) || y < 0.06 || y > 1.48) return;
    const n = sampleNormal(x, z);
    if (n.y < 0.52) return;
    const sc = (0.68 + rand() * 0.66) * scaleMul;
    cushionPlacements.push({ x, y: y - 0.008 * sc, z, n, yaw: rand() * Math.PI * 2, sc, shade: 0.78 + rand() * 0.34 });
    if (addFern && n.y > 0.56) {
      fernPlacements.push({
        x: x + (rand() - 0.5) * 0.05,
        y: y - 0.004,
        z: z + (rand() - 0.5) * 0.05,
        n,
        yaw: rand() * Math.PI * 2,
        sc: 0.78 + rand() * 0.65,
        shade: 0.80 + rand() * 0.32
      });
    }
  };

  // 1) 溪涧两岸湿岩绒苔与水畔蕨类（最高湿度生态带）
  if (field?.toWorld && Number.isFinite(field.springZ) && Number.isFinite(field.cliffZ)) {
    const streamSamples = isMobile ? 22 : 46;
    for (let i = 0; i < streamSamples; i++) {
      const u = 0.04 + (i / streamSamples) * 0.92;
      const lz = field.springZ + u * (field.cliffZ - field.springZ);
      const scx = field.streamCenterLX(lz);
      const hw = field.streamHalfWidth(lz);
      const side = i % 2 === 0 ? 1 : -1;
      const lx = scx + side * (hw + 0.035 + rand() * 0.14);
      const w = field.toWorld(lx, lz);
      pushCushion(w.x, w.z, 1.15, rand() < 0.48);
    }
  }

  // 2) 古亭石基环绕阴面绒苔
  if (field?.pavilionSpot) {
    const pavCnt = isMobile ? 8 : 16;
    for (let i = 0; i < pavCnt; i++) {
      const a = (i / pavCnt) * Math.PI * 2 + rand() * 0.25;
      const rad = 0.22 + rand() * 0.10;
      pushCushion(field.pavilionSpot.x + Math.cos(a) * rad, field.pavilionSpot.z + Math.sin(a) * rad, 0.92, i % 3 === 0);
    }
  }

  // 3) 山道青石阶缝隙与路肩边苔
  if (trail?.edges?.length) {
    const stoneEdges = trail.edges.filter((e) => e.kind === 'stone_steps' && e.totalLen > 0.1);
    const trailCap = isMobile ? 28 : 68;
    for (let i = 0; i < trailCap && stoneEdges.length > 0; i++) {
      const e = stoneEdges[i % stoneEdges.length];
      const u = 0.05 + rand() * 0.90;
      const p = e.sampleAt(u);
      const side = rand() > 0.5 ? 1 : -1;
      const lat = side * ((e.isBranch ? 0.075 : 0.102) + rand() * 0.055);
      pushCushion(p.x + (-p.tz) * lat, p.z + p.tx * lat, 0.85, rand() < 0.34);
    }
  }

  // 4) 背阳阴坡与树根基部苔藓群落
  const shadeCap = isMobile ? 18 : 42;
  for (let i = 0; i < shadeCap; i++) {
    const a = rand() * Math.PI * 2;
    const rad = 0.35 + Math.sqrt(rand()) * 1.28;
    const wx = Math.cos(a) * rad;
    const wz = Math.sin(a) * rad;
    const n = sampleNormal(wx, wz);
    // 偏好背阳坡（-X / -Z 方向更阴湿）
    if (n.x + n.z > 0.32 && rand() > 0.25) continue;
    pushCushion(wx, wz, 1.05, rand() < 0.30);
  }

  const uniforms = {
    uMossBase: { value: MOSS_SEASON_PALETTES.spring.base.clone() },
    uMossTip: { value: MOSS_SEASON_PALETTES.spring.tip.clone() },
    uFrost: { value: 0.08 },
    uMossBaseB: { value: MOSS_SEASON_PALETTES.winter.base.clone() },
    uMossTipB: { value: MOSS_SEASON_PALETTES.winter.tip.clone() },
    uFrostB: { value: 0.78 },
    uFoldActive: sharedUniforms?.uFoldActive || { value: 0 },
    uTime: sharedUniforms?.uTime || { value: 0 },
    uMountainVis: sharedUniforms?.uMountainVis || { value: 1.0 }
  };

  const makeVelvetMat = (isFern = false) => {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: isFern ? 0.78 : 0.92,
      metalness: 0.01,
      side: isFern ? THREE.DoubleSide : THREE.FrontSide
    });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float aMossTop;\nvarying float vMossTop;\nvarying vec3 vMWPos;\nvarying vec3 vMLPos;\nvarying vec3 vMWNorm;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vMossTop = aMossTop;
           ${isFern ? 'transformed.x += sin(uTime * 2.1 + position.z * 25.0) * 0.004 * aMossTop;' : ''}
           #ifdef USE_INSTANCING
             vec4 mLp = instanceMatrix * vec4(transformed, 1.0);
             vec4 mWp = modelMatrix * mLp;
             vMWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
           #else
             vec4 mLp = vec4(transformed, 1.0);
             vec4 mWp = modelMatrix * mLp;
             vMWNorm = normalize(mat3(modelMatrix) * normal);
           #endif
           vMLPos = mLp.xyz;
           vMWPos = mWp.xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform float uFoldActive;
           uniform vec3 uMossBase;
           uniform vec3 uMossTip;
           uniform float uFrost;
           uniform vec3 uMossBaseB;
           uniform vec3 uMossTipB;
           uniform float uFrostB;
           varying float vMossTop;
           varying vec3 vMWPos;
           varying vec3 vMLPos;
           varying vec3 vMWNorm;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           float mSeam = vMLPos.x + sin(vMLPos.y * 2.2 + uTime * 1.4) * 0.06;
           float mFold = smoothstep(-0.08, 0.08, mSeam) * uFoldActive;
           vec3 effBase = mix(uMossBase, uMossBaseB, mFold);
           vec3 effTip = mix(uMossTip, uMossTipB, mFold);
           float effFrost = mix(uFrost, uFrostB, mFold);
           vec3 mN = normalize(vMWNorm);
           vec3 mV = normalize(cameraPosition - vMWPos);
           float velvet = pow(1.0 - max(dot(mV, mN), 0.0), 2.2) * (0.45 + 0.55 * vMossTop);
           vec3 col = mix(effBase, effTip, smoothstep(0.15, 0.92, vMossTop));
           col += effTip * velvet * 0.42;
           col = mix(col, vec3(0.90, 0.95, 0.98), effFrost * smoothstep(0.35, 0.95, vMossTop) * 0.82);
           diffuseColor.rgb *= col;`
        );
    };
    mat.customProgramCacheKey = () => (isFern ? 'fushan-velvet-fern-v1' : 'fushan-velvet-moss-v1');
    return mat;
  };

  const cushionGeo = createMossCushionGeometry();
  const cushionMat = makeVelvetMat(false);
  const fernGeo = createMicroFernGeometry();
  const fernMat = makeVelvetMat(true);

  const upVec = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  let cushionInst = null;
  if (cushionPlacements.length > 0) {
    cushionInst = new THREE.InstancedMesh(cushionGeo, cushionMat, cushionPlacements.length);
    cushionInst.receiveShadow = !isMobile;
    cushionPlacements.forEach((p, idx) => {
      quat.setFromUnitVectors(upVec, p.n);
      yawQuat.setFromAxisAngle(upVec, p.yaw);
      quat.multiply(yawQuat);
      dummy.position.set(p.x, p.y, p.z);
      dummy.quaternion.copy(quat);
      dummy.scale.set(p.sc, p.sc * (0.85 + (idx % 4) * 0.12), p.sc * 0.94);
      dummy.updateMatrix();
      cushionInst.setMatrixAt(idx, dummy.matrix);
      cTmp.setRGB(p.shade * 0.94, p.shade * 1.04, p.shade * 0.92);
      cushionInst.setColorAt(idx, cTmp);
    });
    cushionInst.instanceMatrix.needsUpdate = true;
    if (cushionInst.instanceColor) cushionInst.instanceColor.needsUpdate = true;
    group.add(cushionInst);
  }

  let fernInst = null;
  if (fernPlacements.length > 0) {
    fernInst = new THREE.InstancedMesh(fernGeo, fernMat, fernPlacements.length);
    fernPlacements.forEach((p, idx) => {
      quat.setFromUnitVectors(upVec, p.n);
      yawQuat.setFromAxisAngle(upVec, p.yaw);
      quat.multiply(yawQuat);
      dummy.position.set(p.x, p.y, p.z);
      dummy.quaternion.copy(quat);
      dummy.scale.setScalar(p.sc);
      dummy.updateMatrix();
      fernInst.setMatrixAt(idx, dummy.matrix);
      cTmp.setRGB(p.shade * 0.90, p.shade * 1.06, p.shade * 0.90);
      fernInst.setColorAt(idx, cTmp);
    });
    fernInst.instanceMatrix.needsUpdate = true;
    if (fernInst.instanceColor) fernInst.instanceColor.needsUpdate = true;
    group.add(fernInst);
  }

  function update({ seasonId = 'spring', seasonIdB = null, mountainVis = 1.0, ageLevel = 0 } = {}) {
    group.visible = mountainVis > 0.04;
    if (!group.visible) return;
    const pal = MOSS_SEASON_PALETTES[seasonId] || MOSS_SEASON_PALETTES.spring;
    const palB = MOSS_SEASON_PALETTES[seasonIdB || seasonId] || pal;
    uniforms.uMossBase.value.lerp(pal.base, 0.08);
    uniforms.uMossTip.value.lerp(pal.tip, 0.08);
    uniforms.uFrost.value += (pal.frost - uniforms.uFrost.value) * 0.08;
    uniforms.uMossBaseB.value.lerp(palB.base, 0.08);
    uniforms.uMossTipB.value.lerp(palB.tip, 0.08);
    uniforms.uFrostB.value += (palB.frost - uniforms.uFrostB.value) * 0.08;
    // 随山龄微幅丰茂
    const ageScale = 0.92 + Math.min(3, Math.max(0, Number(ageLevel) || 0)) * 0.08;
    group.scale.y += (ageScale - group.scale.y) * 0.06;
  }

  function dispose() {
    cushionGeo.dispose();
    cushionMat.dispose();
    fernGeo.dispose();
    fernMat.dispose();
    rootGroup?.remove(group);
  }

  return {
    group,
    cushionCount: cushionPlacements.length,
    fernCount: fernPlacements.length,
    update,
    dispose
  };
}

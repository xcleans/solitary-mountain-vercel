import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { mulberry32 } from './seasons.js';
import { smoothstep } from './mountainGeometry.js';
import { MOSS_FOUR_FACTOR_GLSL } from './systems/MossEcologySystem.js';

const TRAIL_MAP_EXTENT = 3.1;

export const NATURAL_SEASONS = {
  spring: {
    id: 'spring',
    mossTint: new THREE.Color(0x3b7c49),
    lawnTint: new THREE.Color(0x5a964e),
    grassTip: new THREE.Color(0x64a054),
    leafTint: new THREE.Color(0x366d40),
    flowerTint: new THREE.Color(0xf9d8e4),
    cliffTint: new THREE.Color(0xf2fff9),
    snowColor: new THREE.Color(0xf1f5f9),
    snowAmount: 0.08,
    snowLine: 1.28,
    waterDeep: new THREE.Color(0x1b5c63)
  },
  summer: {
    id: 'summer',
    mossTint: new THREE.Color(0x215c36),
    lawnTint: new THREE.Color(0x2f6e38),
    grassTip: new THREE.Color(0x3e8240),
    leafTint: new THREE.Color(0x1f5230),
    flowerTint: new THREE.Color(0xfaf6e6),
    cliffTint: new THREE.Color(0xebf5f0),
    snowColor: new THREE.Color(0xf4f8fb),
    snowAmount: 0.02,
    snowLine: 1.48,
    waterDeep: new THREE.Color(0x16525c)
  },
  autumn: {
    id: 'autumn',
    mossTint: new THREE.Color(0x9c6828),
    lawnTint: new THREE.Color(0xd1862e),
    grassTip: new THREE.Color(0xdc8832),
    leafTint: new THREE.Color(0xc94a1e),
    flowerTint: new THREE.Color(0xf6c982),
    cliffTint: new THREE.Color(0xffe0be),
    snowColor: new THREE.Color(0xf3f5f8),
    snowAmount: 0.04,
    snowLine: 1.36,
    waterDeep: new THREE.Color(0x1e4c54)
  },
  winter: {
    id: 'winter',
    mossTint: new THREE.Color(0x6b868e),
    lawnTint: new THREE.Color(0xbcd0da),
    grassTip: new THREE.Color(0xdbe8f0),
    leafTint: new THREE.Color(0x7ca2ad),
    flowerTint: new THREE.Color(0xeef6fc),
    cliffTint: new THREE.Color(0xd4ecff),
    snowColor: new THREE.Color(0xf4f9ff),
    snowAmount: 0.96,
    snowLine: -0.04,
    waterDeep: new THREE.Color(0x1d4558)
  }
};

const ROCK_LITHOLOGIES = [
  { name: '黄山青灰花岗岩', tint: [0.88, 0.92, 0.96], roughBias: 0.02 },
  { name: '冰岛苍黑玄武岩', tint: [0.54, 0.56, 0.60], roughBias: -0.05 },
  { name: '丹霞暖赭砂岩', tint: [1.06, 0.84, 0.68], roughBias: 0.06 },
  { name: '喀斯特浅灰岩', tint: [0.98, 0.96, 0.90], roughBias: 0.04 }
];

const FLORA_PROFILES = [
  { name: '银芒高山草甸', turfMult: 1.05, plumeMult: 1.45, fernMult: 0.80, bellMult: 0.95, mossMult: 1.35, treeDensity: 0.85 },
  { name: '幽谷青苔卷蕨', turfMult: 0.92, plumeMult: 0.72, fernMult: 1.50, bellMult: 1.05, mossMult: 1.75, treeDensity: 1.05 },
  { name: '铃兰松风古道', turfMult: 0.96, plumeMult: 0.90, fernMult: 0.95, bellMult: 1.45, mossMult: 1.40, treeDensity: 1.15 },
  { name: '高山针叶翠岭', turfMult: 1.22, plumeMult: 1.05, fernMult: 0.88, bellMult: 0.85, mossMult: 1.45, treeDensity: 1.25 }
];

export function deriveMountainBiome(seed) {
  const safeSeed = Math.abs(Number(seed) || 102) >>> 0;
  const rand = mulberry32(safeSeed * 313 + 911);
  const lithology = ROCK_LITHOLOGIES[Math.floor(rand() * ROCK_LITHOLOGIES.length)];
  const floraProfile = FLORA_PROFILES[Math.floor(rand() * FLORA_PROFILES.length)];
  const phaseOffset = new THREE.Vector2((rand() - 0.5) * 18.0, (rand() - 0.5) * 18.0);
  const sunAzimuthOffset = (rand() - 0.5) * 1.15;
  const mossLineBias = (rand() - 0.5) * 0.08;
  return {
    seed: safeSeed,
    lithology,
    floraProfile,
    phaseOffset,
    sunAzimuthOffset,
    mossLineBias
  };
}

let cachedPbrMaps = null;
export function getSharedPbrMaps(mobile = false) {
  if (cachedPbrMaps) return cachedPbrMaps;
  const loader = new THREE.TextureLoader();
  const aniso = mobile ? 4 : 8;
  const loadCol = (url, rep = 1) => {
    const t = loader.load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep, rep);
    t.anisotropy = aniso;
    return t;
  };
  const loadLin = (url, rep = 1) => {
    const t = loader.load(url);
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep, rep);
    t.anisotropy = aniso;
    return t;
  };
  cachedPbrMaps = {
    cliffDiff: loadCol('/textures/pbr/cliff_diff.jpg'),
    cliffNor: loadLin('/textures/pbr/cliff_nor.jpg'),
    cliffArm: loadLin('/textures/pbr/cliff_arm.jpg'),
    mossDiff: loadCol('/textures/pbr/moss_diff.jpg'),
    mossNor: loadLin('/textures/pbr/moss_nor.jpg'),
    mossArm: loadLin('/textures/pbr/moss_arm.jpg'),
    pathDiff: loadCol('/textures/pbr/stone_path_diff.jpg'),
    pathNor: loadLin('/textures/pbr/stone_path_nor.jpg'),
    pathArh: loadLin('/textures/pbr/stone_path_arh.jpg'),
    cobbleDiff: loadCol('/textures/pbr/mossy_cobble_diff.jpg'),
    cobbleNor: loadLin('/textures/pbr/mossy_cobble_nor.jpg'),
    cobbleArh: loadLin('/textures/pbr/mossy_cobble_arh.jpg'),
    slabDiff: loadCol('/textures/pbr/stone_slab_diff.jpg'),
    slabNor: loadLin('/textures/pbr/stone_slab_nor.jpg'),
    slabArm: loadLin('/textures/pbr/stone_slab_arm.jpg'),
    barkDiff: loadCol('/textures/pbr/bark_diff.jpg', 2),
    barkNor: loadLin('/textures/pbr/bark_nor.jpg', 2)
  };
  return cachedPbrMaps;
}

let cachedHdriEnv = null;
let hdriCallbacks = [];
let hdriStarted = false;
export function loadNaturalHdriEnv(renderer, onReady) {
  if (cachedHdriEnv) {
    onReady?.(cachedHdriEnv);
    return;
  }
  if (onReady) hdriCallbacks.push(onReady);
  if (hdriStarted) return;
  hdriStarted = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  new RGBELoader().load(
    '/textures/pbr/solitary_mountain_sky_1k.hdr',
    (hdrTex) => {
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      cachedHdriEnv = pmrem.fromEquirectangular(hdrTex).texture;
      hdrTex.dispose();
      pmrem.dispose();
      const cbs = hdriCallbacks.slice();
      hdriCallbacks = [];
      for (const cb of cbs) cb(cachedHdriEnv);
    },
    undefined,
    () => {
      pmrem.dispose();
      hdriCallbacks = [];
      hdriStarted = false;
    }
  );
}

export function bakeTrailDistanceTexture(trail, mobile = false) {
  const size = mobile ? 320 : 512;
  const data = new Uint8Array(size * size * 4);

  const segs = [];
  if (trail && trail.edges) {
    for (const e of trail.edges) {
      if (e.kind !== 'stone_steps' || !e.samples || e.samples.length < 2) continue;
      let accLen = 0;
      for (let i = 0; i < e.samples.length - 1; i++) {
        const a = e.samples[i];
        const b = e.samples[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        const halfW = e.isBranch ? 0.086 : 0.114;
        const pad = halfW * 2.8;
        segs.push({
          ax: a.x, az: a.z,
          dx, dz, invLen2: 1 / (len * len), len,
          s0: accLen,
          invHalfW: 1 / halfW,
          minX: Math.min(a.x, b.x) - pad,
          maxX: Math.max(a.x, b.x) + pad,
          minZ: Math.min(a.z, b.z) - pad,
          maxZ: Math.max(a.z, b.z) + pad
        });
        accLen += len;
      }
    }
  }

  const pads = [];
  if (trail?.pavEntrance) pads.push({ x: trail.pavEntrance.x, z: trail.pavEntrance.z, invR: 1 / 0.22 });
  if (trail?.overlookDeck) pads.push({ x: trail.overlookDeck.x, z: trail.overlookDeck.z, invR: 1 / 0.18 });
  if (trail?.groveEnd) pads.push({ x: trail.groveEnd.x, z: trail.groveEnd.z, invR: 1 / 0.16 });

  const invSize = 1 / (size - 1);
  for (let py = 0; py < size; py++) {
    const wz = (py * invSize * 2 - 1) * TRAIL_MAP_EXTENT;
    for (let px = 0; px < size; px++) {
      const wx = (px * invSize * 2 - 1) * TRAIL_MAP_EXTENT;

      let bestNormD = 99;
      let bestArc = 0;

      for (let k = 0; k < segs.length; k++) {
        const s = segs[k];
        if (wx < s.minX || wx > s.maxX || wz < s.minZ || wz > s.maxZ) continue;
        let t = ((wx - s.ax) * s.dx + (wz - s.az) * s.dz) * s.invLen2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const d = Math.hypot(wx - (s.ax + s.dx * t), wz - (s.az + s.dz * t));
        const nd = d * s.invHalfW;
        if (nd < bestNormD) {
          bestNormD = nd;
          bestArc = s.s0 + t * s.len;
        }
      }

      for (let p = 0; p < pads.length; p++) {
        const pad = pads[p];
        const d = Math.hypot(wx - pad.x, wz - pad.z);
        const nd = d * pad.invR;
        if (nd < bestNormD) {
          bestNormD = nd;
          bestArc = d * 1.4;
        }
      }

      if (bestNormD > 2.5) continue;

      const bedMask = 1 - smoothstep(0.66, 1.08, bestNormD);
      const cutRim = smoothstep(0.60, 1.00, bestNormD) * (1 - smoothstep(1.00, 1.88, bestNormD));
      const centerWear = 1 - smoothstep(0.14, 0.96, bestNormD);
      const mossVerge = smoothstep(0.80, 1.24, bestNormD) * (1 - smoothstep(1.42, 2.38, bestNormD));

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(Math.max(0, Math.min(1, bedMask)) * 255);
      data[idx + 1] = Math.round(Math.max(0, Math.min(1, cutRim)) * 255);
      data[idx + 2] = Math.round(Math.max(0, Math.min(1, centerWear)) * 255);
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, mossVerge)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createAAATerrainMaterial(trailMapTex, biome, sharedUniforms, mobile = false) {
  const maps = getSharedPbrMaps(mobile);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0
  });

  const terrainUniforms = {
    uCliffDiff: { value: maps.cliffDiff },
    uCliffNor: { value: maps.cliffNor },
    uCliffArm: { value: maps.cliffArm },
    uMossDiff: { value: maps.mossDiff },
    uMossNor: { value: maps.mossNor },
    uMossArm: { value: maps.mossArm },
    uPathDiff: { value: maps.pathDiff },
    uPathNor: { value: maps.pathNor },
    uPathArh: { value: maps.pathArh },
    uCobbleDiff: { value: maps.cobbleDiff },
    uCobbleNor: { value: maps.cobbleNor },
    uCobbleArh: { value: maps.cobbleArh },
    uTrailMap: { value: trailMapTex },
    uTrailExtent: { value: TRAIL_MAP_EXTENT },
    uPhaseOffset: { value: biome.phaseOffset.clone() },
    uLithoTint: { value: new THREE.Vector3(...biome.lithology.tint) },
    uRoughBias: { value: biome.lithology.roughBias },
    uMossLineBias: { value: biome.mossLineBias },
    uMossTint: { value: NATURAL_SEASONS.summer.mossTint.clone() },
    uLawnTint: { value: NATURAL_SEASONS.summer.lawnTint.clone() },
    uCliffTint: { value: NATURAL_SEASONS.summer.cliffTint.clone() },
    uSnowColor: { value: NATURAL_SEASONS.summer.snowColor.clone() },
    uSnowAmount: { value: NATURAL_SEASONS.summer.snowAmount },
    uSnowLine: { value: NATURAL_SEASONS.summer.snowLine },
    uMossTintB: { value: NATURAL_SEASONS.winter.mossTint.clone() },
    uLawnTintB: { value: NATURAL_SEASONS.winter.lawnTint.clone() },
    uCliffTintB: { value: NATURAL_SEASONS.winter.cliffTint.clone() },
    uSnowColorB: { value: NATURAL_SEASONS.winter.snowColor.clone() },
    uSnowAmountB: { value: NATURAL_SEASONS.winter.snowAmount },
    uSnowLineB: { value: NATURAL_SEASONS.winter.snowLine },
    uWaterDeep: { value: NATURAL_SEASONS.summer.waterDeep.clone() },
    uTrailClarity: { value: 1.15 },
    uRainWetness: sharedUniforms.uRainWetness || { value: 0.22 },
    uMountainForm: { value: 0.0 },
    uSunDir: sharedUniforms.uSunDir || { value: new THREE.Vector3(0.52, 0.72, 0.45).normalize() },
    uTime: sharedUniforms.uTime,
    uFoldActive: sharedUniforms.uFoldActive
  };

  mat.userData.terrainUniforms = terrainUniforms;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, terrainUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aHeight;
         attribute float aStream;
         attribute float aTrail;
         varying vec3 vTerrainLPos;
         varying vec3 vTerrainLNorm;
         varying vec3 vTerrainWPos;
         varying vec3 vTerrainWNorm;
         varying float vTerrainHeight;
         varying float vTerrainStream;
         varying float vTerrainTrail;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vTerrainLPos = transformed;
         vTerrainLNorm = normalize(normal);
         vTerrainHeight = aHeight;
         vTerrainStream = aStream;
         vTerrainTrail = aTrail;
         vec4 aaaWp = modelMatrix * vec4(transformed, 1.0);
         vTerrainWPos = aaaWp.xyz;
         vTerrainWNorm = normalize(mat3(modelMatrix) * normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform sampler2D uCliffDiff;
         uniform sampler2D uCliffNor;
         uniform sampler2D uCliffArm;
         uniform sampler2D uMossDiff;
         uniform sampler2D uMossNor;
         uniform sampler2D uMossArm;
         uniform sampler2D uPathDiff;
         uniform sampler2D uPathNor;
         uniform sampler2D uPathArh;
         uniform sampler2D uCobbleDiff;
         uniform sampler2D uCobbleNor;
         uniform sampler2D uCobbleArh;
         uniform sampler2D uTrailMap;
         uniform float uTrailExtent;
         uniform vec2 uPhaseOffset;
         uniform vec3 uLithoTint;
         uniform float uRoughBias;
         uniform float uMossLineBias;
         uniform vec3 uMossTint;
         uniform vec3 uLawnTint;
         uniform vec3 uCliffTint;
         uniform vec3 uSnowColor;
         uniform float uSnowAmount;
         uniform float uSnowLine;
         uniform vec3 uMossTintB;
         uniform vec3 uLawnTintB;
         uniform vec3 uCliffTintB;
         uniform vec3 uSnowColorB;
         uniform float uSnowAmountB;
         uniform float uSnowLineB;
         uniform vec3 uWaterDeep;
         uniform float uTrailClarity;
         uniform float uRainWetness;
         uniform float uMountainForm;
         uniform vec3 uSunDir;
         uniform float uTime;
         uniform float uFoldActive;
         ${MOSS_FOUR_FACTOR_GLSL}

         varying vec3 vTerrainLPos;
         varying vec3 vTerrainLNorm;
         varying vec3 vTerrainWPos;
         varying vec3 vTerrainWNorm;
         varying float vTerrainHeight;
         varying float vTerrainStream;
         varying float vTerrainTrail;

         vec3 triplanarWeights(vec3 n) {
           vec3 w = abs(n);
           w = pow(max(w, vec3(0.0001)), vec3(4.0));
           return w / (w.x + w.y + w.z);
         }

         vec3 triplanarSample(sampler2D tex, vec3 p, vec3 w, float scale) {
           vec3 sx = texture2D(tex, p.zy * scale + uPhaseOffset).rgb;
           vec3 sy = texture2D(tex, p.xz * scale + uPhaseOffset).rgb;
           vec3 sz = texture2D(tex, p.xy * scale + uPhaseOffset).rgb;
           return sx * w.x + sy * w.y + sz * w.z;
         }

         vec3 triplanarNormalWorld(sampler2D norTex, vec3 p, vec3 wN, vec3 w, float scale, float strength) {
           vec3 tnx = texture2D(norTex, p.zy * scale + uPhaseOffset).xyz * 2.0 - 1.0;
           vec3 tny = texture2D(norTex, p.xz * scale + uPhaseOffset).xyz * 2.0 - 1.0;
           vec3 tnz = texture2D(norTex, p.xy * scale + uPhaseOffset).xyz * 2.0 - 1.0;

           tnx.xy *= strength;
           tny.xy *= strength;
           tnz.xy *= strength;

           vec3 nx = vec3(wN.x, tnx.y + wN.y, tnx.x + wN.z);
           vec3 ny = vec3(tny.x + wN.x, wN.y, tny.y + wN.z);
           vec3 nz = vec3(tnz.x + wN.x, tnz.y + wN.y, wN.z);
           return normalize(nx * w.x + ny * w.y + nz * w.z);
         }

         float aaaHash3(vec3 p) {
           p = fract(p * 0.3183099 + 0.1);
           p *= 17.0;
           return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
         }
         float aaaNoise(vec3 x) {
           vec3 i = floor(x);
           vec3 f = fract(x);
           f = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(mix(aaaHash3(i + vec3(0,0,0)), aaaHash3(i + vec3(1,0,0)), f.x),
                 mix(aaaHash3(i + vec3(0,1,0)), aaaHash3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(aaaHash3(i + vec3(0,0,1)), aaaHash3(i + vec3(1,0,1)), f.x),
                 mix(aaaHash3(i + vec3(0,1,1)), aaaHash3(i + vec3(1,1,1)), f.x), f.y),
             f.z
           );
         }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         vec3 aaaLN = normalize(vTerrainLNorm);
         vec3 aaaWN = normalize(vTerrainWNorm);
         vec3 aaaTriW = triplanarWeights(aaaLN);
         float aaaUp = clamp(aaaLN.y, 0.0, 1.0);
         float aaaMacroN = aaaNoise(vTerrainLPos * 1.45 + vec3(uPhaseOffset, 0.0));
         float aaaFineN = aaaNoise(vTerrainLPos * 7.8);

         // 1. 悬崖岩石（多尺度三平面消除平铺感，并随双季双缝自然呈现两侧岩温色差）
         float seamCoord = vTerrainLPos.x + sin(vTerrainLPos.y * 2.2 + uTime * 1.4) * 0.06;
         float foldMask = smoothstep(-0.08, 0.08, seamCoord) * uFoldActive;
         vec3 effCliffTint = mix(uCliffTint, uCliffTintB, foldMask);
         vec3 effMossTint = mix(uMossTint, uMossTintB, foldMask);
         vec3 effLawnTint = mix(uLawnTint, uLawnTintB, foldMask);
         vec3 effSnowColor = mix(uSnowColor, uSnowColorB, foldMask);
         float effSnowAmount = mix(uSnowAmount, uSnowAmountB, foldMask);
         float effSnowLine = mix(uSnowLine, uSnowLineB, foldMask);

         vec3 cliffC1 = triplanarSample(uCliffDiff, vTerrainLPos, aaaTriW, 0.55);
         vec3 cliffC2 = triplanarSample(uCliffDiff, vTerrainLPos, aaaTriW, 0.21);
         vec3 cliffAlb = mix(cliffC1, cliffC2, 0.42) * uLithoTint * effCliffTint;
         vec3 cliffArm = mix(
           triplanarSample(uCliffArm, vTerrainLPos, aaaTriW, 0.55),
           triplanarSample(uCliffArm, vTerrainLPos, aaaTriW, 0.21),
           0.42
         );
         vec3 cliffNW = triplanarNormalWorld(uCliffNor, vTerrainLPos, aaaWN, aaaTriW, 0.55, 1.15);

         // 2. 浓润翡翠绿苔 + 高山草甸（支持双季双缝：右侧自然过渡为对季苔色、秋金草甸与冬雪线）
         vec3 mossC1 = triplanarSample(uMossDiff, vTerrainLPos, aaaTriW, 0.88);
         vec3 mossC2 = triplanarSample(uMossDiff, vTerrainLPos, aaaTriW, 0.34);
         vec3 mossRaw = mix(mossC1, mossC2, 0.44);
         float mossLuma = max(0.08, dot(mossRaw, vec3(0.299, 0.587, 0.114)));
         // 去除原贴图偏绿底色，让秋金/冬霜/春翠等季节色板能够忠实显色
         vec3 mossNeutral = mix(mossRaw, vec3(mossLuma), 0.52);
         vec3 mossSeasonTint = mix(effMossTint, effLawnTint, smoothstep(0.50, 0.84, aaaUp + (aaaMacroN - 0.5) * 0.16));
         vec3 mossAlb = mossNeutral * mossSeasonTint * 1.85;
         vec3 mossArm = triplanarSample(uMossArm, vTerrainLPos, aaaTriW, 0.88);
         vec3 mossNW = triplanarNormalWorld(uMossNor, vTerrainLPos, aaaWN, aaaTriW, 0.88, 0.96);

         // 2. 四因子丝绒青苔生态层（背阳阴坡法线 + 溪涧湿度 + 岩石凹缝 AO + 山道石缝）+ Velvet Sheen 柔光
         float aboveRim = smoothstep(-0.24, 0.04, vTerrainHeight);
         float cliffMossDrip = smoothstep(0.24, 0.46, aaaUp + (aaaMacroN - 0.42) * 0.22) * smoothstep(-0.36, 0.08, vTerrainHeight);
         float vegMask = computeFourFactorMossMask(
           aaaWN,
           uSunDir,
           vTerrainStream,
           cliffArm.r,
           vTerrainTrail,
           aaaMacroN,
           aaaFineN,
           aboveRim
         );
         vec3 velvetMossAlb = applyVelvetMossSheen(mossAlb, aaaWN, normalize(cameraPosition - vTerrainWPos), vegMask, aaaFineN, 0.0);

         vec3 dripMossAlb = velvetMossAlb * vec3(0.74, 1.08, 0.76);
         vec3 aaaAlb = mix(cliffAlb, dripMossAlb, cliffMossDrip * 0.56);
         vec3 aaaArm = mix(cliffArm, mossArm, cliffMossDrip * 0.48);
         vec3 aaaWorldN = normalize(mix(cliffNW, mossNW, cliffMossDrip * 0.48));

         aaaAlb = mix(aaaAlb, velvetMossAlb, vegMask);
         aaaArm = mix(aaaArm, mossArm, vegMask);
         aaaWorldN = normalize(mix(aaaWorldN, mossNW, vegMask));

         // 3. 冬季积雪与高海拔微霜（含双季双缝两侧独立积雪，冬侧连同坡面柔和覆雪）
         float snowNoise = aaaMacroN * 0.26 + aaaFineN * 0.08;
         float snowUpMin = mix(0.50, 0.28, clamp(effSnowAmount, 0.0, 1.0));
         float snowMask = smoothstep(effSnowLine, effSnowLine + 0.42, vTerrainHeight + snowNoise)
                        * smoothstep(snowUpMin, 0.78, aaaUp) * effSnowAmount;
         aaaAlb = mix(aaaAlb, effSnowColor, snowMask);
         aaaArm.g = mix(aaaArm.g, 0.72, snowMask * 0.8);
         aaaWorldN = normalize(mix(aaaWorldN, aaaWN, snowMask * 0.78));

         // 4. 溪流湿岸暗化与低粗糙度反光过渡带（消除水体与岩石的贴片感）
         float wetBankBand = smoothstep(0.05, 0.52, vTerrainStream);
         float streamWet = smoothstep(0.18, 0.76, vTerrainStream);
         aaaAlb = mix(aaaAlb, aaaAlb * vec3(0.56, 0.62, 0.66), wetBankBand * 0.62);
         aaaAlb = mix(aaaAlb, aaaAlb * uWaterDeep * 1.55, streamWet * 0.78);
         aaaArm.g = mix(aaaArm.g, 0.16, wetBankBand * 0.78);
         aaaArm.g = mix(aaaArm.g, 0.09, streamWet * 0.92);

         // 5. 3A 写实青石古道（Poly Haven 不规则青石板 + 湿润青苔卵石高度混合 + 缝隙生苔 + 微湿反光）
         vec2 tUv = (vTerrainLPos.xz / uTrailExtent) * 0.5 + 0.5;
         vec4 tMap = vec4(0.0);
         if (tUv.x > 0.005 && tUv.x < 0.995 && tUv.y > 0.005 && tUv.y < 0.995 && vTerrainHeight > -0.24) {
           tMap = texture2D(uTrailMap, tUv);
         }
         float centerWear = tMap.b;
         float mossVerge = tMap.a * aboveRim;

         // 主材：Poly Haven 不规则青石板（stone_tiles_02），R=AO G=Rough B=Height
         float flagScale = 2.55;
         vec3 flagAlb = triplanarSample(uPathDiff, vTerrainLPos, aaaTriW, flagScale);
         vec3 flagArh = triplanarSample(uPathArh, vTerrainLPos, aaaTriW, flagScale);
         vec3 flagNW  = triplanarNormalWorld(uPathNor, vTerrainLPos, aaaWN, aaaTriW, flagScale, 1.52);

         // 辅材：Poly Haven 湿润青苔古石（cobblestone_floor_04），在阴湿转角、路缘与溪畔自然高度互嵌
         float cobScale = 1.85;
         vec3 cobAlb = triplanarSample(uCobbleDiff, vTerrainLPos, aaaTriW, cobScale);
         vec3 cobArh = triplanarSample(uCobbleArh, vTerrainLPos, aaaTriW, cobScale);
         vec3 cobNW  = triplanarNormalWorld(uCobbleNor, vTerrainLPos, aaaWN, aaaTriW, cobScale, 1.44);

         float cobBias = smoothstep(0.42, 0.78, aaaMacroN * 0.68 + (1.0 - centerWear) * 0.34 + streamWet * 0.32);
         float cobHeightDiff = (cobArh.b + cobBias * 0.58) - (flagArh.b + (1.0 - cobBias) * 0.58);
         float cobMix = smoothstep(-0.14, 0.14, cobHeightDiff) * smoothstep(0.15, 0.44, cobBias);

         vec3 pathC = mix(flagAlb, cobAlb, cobMix);
         vec3 pathArh = mix(flagArh, cobArh, cobMix);
         vec3 pathNW = normalize(mix(flagNW, cobNW, cobMix));
         float stoneH = pathArh.b;

         // 高度感知的石缘过渡（收窄约 22%，让原生山岩与暗翠青苔自然穿过阶缝，远看隐入山势）
         float edgeHeight = (stoneH - 0.46) * 0.28 + (aaaFineN - 0.5) * 0.10 + (aaaMacroN - 0.5) * 0.04;
         float bedMask = smoothstep(0.32, 0.66, tMap.r + edgeHeight) * (1.0 - streamWet * 0.86);
         float cutRimShadow = tMap.g * (1.0 - bedMask * 0.74) * (1.0 - streamWet * 0.80);

         // 彻底同源岩石配色：直接从脚下悬崖山岩 cliffAlb 派生石道色，明度差严格收敛在 ±6%~10%
         float pathLuma = max(0.08, dot(pathC, vec3(0.299, 0.587, 0.114)));
         vec3 pathGrain = mix(vec3(1.0), pathC / pathLuma, 0.22);
         float stepLumaShift = mix(0.93, 1.08, stoneH * 0.62 + aaaMacroN * 0.38);
         vec3 roadFinalAlb = cliffAlb * pathGrain * stepLumaShift;

         // 3A 缝隙生苔：依据真实石缝高度图，在石块间隙与路肩边缘自然蔓生深翠细苔
         float creviceMask = smoothstep(0.58, 0.22, stoneH);
         float edgeMossDrive = (1.0 - centerWear) * 0.85 + (aaaMacroN - 0.35) * 0.36;
         float roadMoss = clamp(creviceMask * (0.48 + edgeMossDrive) * aboveRim, 0.0, 0.92);
         vec3 creviceMossAlb = mossAlb * vec3(0.46, 0.78, 0.46);
         roadFinalAlb = mix(roadFinalAlb, creviceMossAlb, roadMoss);
         vec3 roadFinalNW = normalize(mix(pathNW, mossNW, roadMoss * 0.75));

         // 石缝深腔 AO + 微湿石面光泽
         float cavityAo = mix(0.42, 1.0, smoothstep(0.10, 0.58, stoneH));
         float roadAo = clamp(pathArh.r * cavityAo, 0.28, 1.0);
         float stoneCap = smoothstep(0.42, 0.72, stoneH);
         float stoneWet = clamp(
           uRainWetness * (0.62 + 0.38 * aaaFineN) + streamWet * 0.72 + (1.0 - stoneCap) * 0.18 * uRainWetness,
           0.0,
           1.0
         ) * (1.0 - roadMoss * 0.82) * (1.0 - snowMask * 0.85);

         roadFinalAlb *= mix(1.0, 0.66, stoneWet * 0.80);
         float baseRoadRough = mix(pathArh.g, mossArm.g, roadMoss);
         float wornRough = clamp(baseRoadRough - centerWear * 0.14 * stoneCap, 0.36, 0.94);
         float roadRough = mix(wornRough, mix(0.24, 0.14, stoneCap), stoneWet * 0.84);

         // 冬季石缝先积雪、石顶留霜（遵循双季双缝分侧雪色）
         float roadSnow = snowMask * mix(0.78, 0.40, stoneCap);
         roadFinalAlb = mix(roadFinalAlb, effSnowColor * 0.96, roadSnow);
         roadRough = mix(roadRough, 0.74, roadSnow * 0.8);
         roadFinalNW = normalize(mix(roadFinalNW, aaaWN, roadSnow * 0.55));

         // 路肩浓绿青苔与柔和切坡阴影
         aaaAlb = mix(aaaAlb, mossAlb * vec3(0.56, 0.90, 0.58), mossVerge * (1.0 - bedMask) * 0.68);
         aaaArm.r *= (1.0 - cutRimShadow * 0.42 * uTrailClarity);
         aaaAlb *= (1.0 - cutRimShadow * 0.24 * uTrailClarity);

         float roadMix = clamp(bedMask * 0.74, 0.0, 0.76);
         aaaAlb = mix(aaaAlb, roadFinalAlb, roadMix);
         aaaArm = mix(aaaArm, vec3(roadAo, roadRough, 0.0), roadMix);
         aaaWorldN = normalize(mix(aaaWorldN, roadFinalNW, roadMix));

         // 6. 山体特殊材质形态（1=冰晶琉璃 / 2=黄土丹霞 / 3=青铜古鼎 / 4=鎏金星岩 / 5=秘银月铁）
         float aaaMetal = 0.0;
         float aaaRoughOverride = -1.0;
         vec3 aaaFormEmissive = vec3(0.0);
         vec3 aaaViewDir = normalize(cameraPosition - vTerrainWPos);
         float aaaFres = pow(1.0 - max(dot(aaaViewDir, aaaWorldN), 0.0), 3.0);

         if (uMountainForm > 0.5 && uMountainForm < 1.5) {
           // 冰晶琉璃山：棱面晶体折射 + 紫青冰蓝通透光泽 + 晶脉自发光
           float crysFacet = smoothstep(0.28, 0.78, sin(vTerrainLPos.x * 12.0 + vTerrainLPos.y * 10.0 + aaaMacroN * 5.0) * 0.5 + 0.5);
           vec3 crysCore = mix(vec3(0.16, 0.52, 0.82), vec3(0.70, 0.94, 1.0), crysFacet * 0.65 + aaaFres * 0.35);
           vec3 crysAmethyst = vec3(0.52, 0.36, 0.86);
           vec3 crysAlb = mix(crysCore, crysAmethyst, smoothstep(0.42, 0.88, aaaMacroN) * 0.45);
           aaaAlb = mix(crysAlb, roadFinalAlb * vec3(0.86, 0.96, 1.08), roadMix * 0.82);
           aaaMetal = 0.22;
           aaaRoughOverride = mix(0.12, 0.28, roadMix);
           aaaFormEmissive = mix(vec3(0.26, 0.76, 1.0), vec3(0.72, 0.48, 1.0), crysFacet) * (aaaFres * 0.85 + 0.12);
         } else if (uMountainForm > 1.5 && uMountainForm < 2.5) {
           // 黄土丹霞山：层状赤赭陶土与风蚀黄土、哑光沙尘质感
           float strataBand = sin(vTerrainLPos.y * 18.0 + aaaMacroN * 4.2) * 0.5 + 0.5;
           vec3 clayDeep = vec3(0.54, 0.28, 0.16);
           vec3 clayLoess = vec3(0.82, 0.58, 0.35);
           vec3 claySand = vec3(0.90, 0.72, 0.48);
           vec3 earthAlb = mix(clayDeep, mix(clayLoess, claySand, aaaFineN * 0.55), strataBand * 0.72 + aaaMacroN * 0.28);
           earthAlb = mix(earthAlb, mossAlb * vec3(0.88, 0.84, 0.58), vegMask * 0.30);
           aaaAlb = mix(earthAlb, roadFinalAlb * vec3(1.06, 0.94, 0.76), roadMix * 0.88);
           aaaMetal = 0.0;
           aaaRoughOverride = mix(0.92, 0.82, roadMix);
         } else if (uMountainForm > 2.5 && uMountainForm < 3.5) {
           // 青铜古鼎山：厚重氧化青铜金属 + 缝隙铜绿包浆
           vec3 bronzeDark = vec3(0.32, 0.24, 0.14);
           vec3 bronzeLit = vec3(0.76, 0.58, 0.32);
           vec3 patina = vec3(0.24, 0.58, 0.50);
           float patinaMask = smoothstep(0.42, 0.78, vegMask * 0.75 + (1.0 - aaaArm.r) * 0.55);
           vec3 bronzeAlb = mix(mix(bronzeDark, bronzeLit, aaaMacroN * 0.55 + aaaFineN * 0.45), patina, patinaMask * 0.68);
           aaaAlb = mix(bronzeAlb, roadFinalAlb * vec3(0.95, 0.86, 0.68), roadMix * 0.80);
           aaaMetal = mix(0.80, 0.25, patinaMask * 0.7 + roadMix * 0.6);
           aaaRoughOverride = mix(0.34, 0.68, patinaMask * 0.75 + roadMix * 0.4);
           aaaFormEmissive = vec3(0.86, 0.66, 0.34) * aaaFres * 0.18;
         } else if (uMountainForm > 3.5 && uMountainForm < 4.5) {
           // 鎏金星岩山：玄黑陨岩 + 耀眼真金矿脉与金辉崖面
           vec3 obsRock = vec3(0.14, 0.13, 0.16);
           vec3 goldCol = mix(vec3(0.76, 0.54, 0.16), vec3(1.0, 0.84, 0.36), aaaFineN * 0.5 + aaaMacroN * 0.5);
           float goldVein = smoothstep(0.34, 0.68, aaaMacroN * 0.65 + aaaUp * 0.35);
           vec3 goldAlb = mix(obsRock, goldCol, goldVein);
           aaaAlb = mix(goldAlb, vec3(0.96, 0.84, 0.52) * pathC, roadMix * 0.84);
           aaaMetal = mix(0.35, 0.90, goldVein) * (1.0 - roadMix * 0.35);
           aaaRoughOverride = mix(0.55, 0.22, goldVein);
           aaaFormEmissive = vec3(1.0, 0.80, 0.30) * aaaFres * 0.26 * goldVein;
         } else if (uMountainForm > 4.5) {
           // 秘银月铁山：冷冽液态秘银与陨铁，高反射星芒
           vec3 silverAlb = mix(vec3(0.56, 0.62, 0.72), vec3(0.94, 0.97, 1.0), aaaMacroN * 0.55 + aaaFineN * 0.45);
           aaaAlb = mix(silverAlb, roadFinalAlb * vec3(0.84, 0.90, 0.98), roadMix * 0.75);
           aaaMetal = mix(0.92, 0.45, roadMix);
           aaaRoughOverride = mix(0.18, 0.46, roadMix);
           aaaFormEmissive = vec3(0.68, 0.86, 1.0) * aaaFres * 0.30;
         }

         diffuseColor.rgb *= aaaAlb;
         float seamCore = exp(-abs(seamCoord) * 18.0) * uFoldActive;
         float seamAura = exp(-abs(seamCoord) * 6.5) * uFoldActive;
         totalEmissiveRadiance += aaaFormEmissive + vec3(1.0, 0.86, 0.52) * seamCore * 1.45 + vec3(0.55, 0.88, 1.0) * seamAura * 0.28;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = aaaRoughOverride >= 0.0
           ? clamp(aaaRoughOverride, 0.08, 0.96)
           : clamp(aaaArm.g + uRoughBias * (1.0 - vegMask), 0.10, 0.98);`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
         metalnessFactor = clamp(aaaMetal, 0.0, 0.96);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         normal = normalize((viewMatrix * vec4(aaaWorldN, 0.0)).xyz);`
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
         float aaaAo = mix(0.45, 1.0, clamp(aaaArm.r, 0.0, 1.0));
         reflectedLight.indirectDiffuse *= aaaAo;
         #if defined( USE_ENVMAP ) && defined( STANDARD )
           float aaaDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
           reflectedLight.indirectSpecular *= computeSpecularOcclusion( aaaDotNV, aaaAo, material.roughness );
         #endif`
      );
  };

  return mat;
}

function mergeIndexedBuffers(parts, uvOpts = null) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const p of parts) {
    totalVerts += p.pos.length / 3;
    totalIdx += p.idx.length;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  const bend = new Float32Array(totalVerts);
  const uvs = uvOpts?.withUv ? new Float32Array(totalVerts * 2) : null;
  const idx = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi];
    pos.set(p.pos, vOff * 3);
    norm.set(p.norm, vOff * 3);
    col.set(p.col, vOff * 3);
    bend.set(p.bend, vOff);
    if (uvs && uvOpts.srcGeoms[pi]?.attributes?.uv) {
      uvs.set(uvOpts.srcGeoms[pi].attributes.uv.array, vOff * 2);
    }
    for (let k = 0; k < p.idx.length; k++) idx[iOff + k] = p.idx[k] + vOff;
    vOff += p.pos.length / 3;
    iOff += p.idx.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aBend', new THREE.BufferAttribute(bend, 1));
  if (uvs) g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

function makeCurvedRibbon({ height, width, arch, yaw, tilt, segs = 3, baseCol, tipCol, offset = [0, 0, 0], taperPower = 0.8 }) {
  const pos = [];
  const norm = [];
  const col = [];
  const bend = [];
  const idx = [];
  const cy = Math.cos(yaw), sy = Math.sin(yaw);

  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const w = width * Math.pow(1 - t * 0.92, taperPower) * (0.76 + Math.sin(t * Math.PI) * 0.34);
    const out = (tilt * t + arch * t * t) * height;
    const y = Math.sin(t * Math.PI * 0.5) * height * 1.05 - arch * t * t * height * 0.22;

    const cR = baseCol[0] + (tipCol[0] - baseCol[0]) * t;
    const cG = baseCol[1] + (tipCol[1] - baseCol[1]) * t;
    const cB = baseCol[2] + (tipCol[2] - baseCol[2]) * t;

    for (const side of [-1, 1]) {
      const lx = out;
      const lz = side * w * 0.5;
      const rx = lx * cy - lz * sy + offset[0];
      const rz = lx * sy + lz * cy + offset[2];
      pos.push(rx, y + offset[1], rz);
      norm.push(cy * 0.35, 0.9, sy * 0.35);
      col.push(cR, cG, cB);
      bend.push(t * t);
    }
    if (s < segs) {
      const b = s * 2;
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
  return { pos, norm, col, bend, idx };
}

function geomToPart(g, colorRgb, bendVal = 0.5, scale = [1, 1, 1], offset = [0, 0, 0], rot = [0, 0, 0]) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...offset),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
    new THREE.Vector3(...scale)
  );
  const clone = g.clone();
  clone.applyMatrix4(m);
  const pAttr = clone.attributes.position;
  const nAttr = clone.attributes.normal;
  const count = pAttr.count;
  const pos = new Float32Array(pAttr.array);
  const norm = nAttr ? new Float32Array(nAttr.array) : new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const bend = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    col[i * 3] = colorRgb[0];
    col[i * 3 + 1] = colorRgb[1];
    col[i * 3 + 2] = colorRgb[2];
    bend[i] = typeof bendVal === 'function' ? bendVal(pos[i * 3 + 1]) : bendVal;
  }
  const idx = clone.index
    ? Array.from(clone.index.array)
    : Array.from({ length: count }, (_, i) => i);
  clone.dispose();
  return { pos, norm, col, bend, idx };
}

let cachedFoliageTex = null;
function getRealisticFoliageTexture() {
  if (cachedFoliageTex) return cachedFoliageTex;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const rand = mulberry32(99103);
  const cx = size * 0.5;
  const cy = size * 0.54;

  ctx.strokeStyle = '#3a2d20';
  ctx.lineCap = 'round';
  for (let b = 0; b < 7; b++) {
    const a = -Math.PI * 0.88 + (b / 6) * Math.PI * 0.76 + (rand() - 0.5) * 0.12;
    const len = 115 + rand() * 75;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 70);
    ctx.quadraticCurveTo(cx + Math.cos(a) * len * 0.45, cy + Math.sin(a) * len * 0.4, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.stroke();
  }

  for (let i = 0; i < 420; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.65) * 188;
    const x = cx + Math.cos(ang) * rad;
    const y = cy - 15 + Math.sin(ang) * rad * 0.85;
    const light = 0.65 + (1 - y / size) * 0.48 + (rand() - 0.5) * 0.22;
    const g = Math.min(255, Math.max(95, Math.round(178 * light)));
    const r = Math.min(255, Math.max(65, Math.round(135 * light)));
    const b = Math.min(255, Math.max(55, Math.round(98 * light)));

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang + (rand() - 0.5) * 0.8);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.ellipse(k * 3.5, Math.abs(k) * 1.4, 3.2, 16 + rand() * 10, k * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedFoliageTex = tex;
  return tex;
}

function createCrossCardClusterGeometry() {
  const plane = new THREE.PlaneGeometry(0.32, 0.32);
  const parts = [];
  const configs = [
    [0, 0, 0, 1.0],
    [0.24, Math.PI * 0.34, 0.12, 0.94],
    [-0.22, -Math.PI * 0.34, -0.10, 0.94],
    [Math.PI * 0.46, 0.2, 0, 0.88]
  ];
  for (const [rx, ry, rz, sc] of configs) {
    const p = plane.clone();
    p.scale(sc, sc, sc);
    p.rotateX(rx);
    p.rotateY(ry);
    p.rotateZ(rz);
    parts.push(p);
  }
  plane.dispose();

  const merged = mergeIndexedBuffers(
    parts.map((g) => geomToPart(g, [1, 1, 1], 0.65)),
    { withUv: true, srcGeoms: parts }
  );
  parts.forEach((p) => p.dispose());
  return merged;
}

export function buildRealisticBranchingTrees(seed, field, trail, biome, sharedUniforms, mobile = false) {
  const maps = getSharedPbrMaps(mobile);
  const rand = mulberry32(Math.floor(seed * 179 + 409));
  const group = new THREE.Group();

  const trunkMat = new THREE.MeshStandardMaterial({
    map: maps.barkDiff,
    normalMap: maps.barkNor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.90,
    metalness: 0.02
  });

  const foliageTex = getRealisticFoliageTexture();
  const foliageMat = new THREE.MeshStandardMaterial({
    map: foliageTex,
    color: 0xffffff,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.72,
    metalness: 0.0
  });
  const treeUniforms = {
    uTime: sharedUniforms.uTime,
    uFoldActive: sharedUniforms.uFoldActive,
    uLeafTintA: { value: NATURAL_SEASONS.summer.leafTint.clone() },
    uLeafTintB: { value: NATURAL_SEASONS.winter.leafTint.clone() },
    uSnowAmountA: { value: NATURAL_SEASONS.summer.snowAmount },
    uSnowAmountB: { value: NATURAL_SEASONS.winter.snowAmount }
  };
  foliageMat.userData.treeUniforms = treeUniforms;
  foliageMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, treeUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vTreeLPos;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           vec4 fWp = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
           float sw = sin(uTime * 1.45 + fWp.x * 2.5 + fWp.z * 2.0) * 0.016;
           transformed.x += sw * clamp(position.y + 0.16, 0.0, 0.4);
           transformed.z += cos(uTime * 1.2 + fWp.z * 2.8) * 0.011 * clamp(position.y + 0.16, 0.0, 0.4);
           vTreeLPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
         #else
           vTreeLPos = transformed;
         #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         uniform float uFoldActive;
         uniform vec3 uLeafTintA;
         uniform vec3 uLeafTintB;
         uniform float uSnowAmountA;
         uniform float uSnowAmountB;
         varying vec3 vTreeLPos;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float tSeam = vTreeLPos.x + sin(vTreeLPos.y * 2.2 + uTime * 1.4) * 0.06;
         float tFold = smoothstep(-0.08, 0.08, tSeam) * uFoldActive;
         vec3 effLeaf = mix(uLeafTintA, uLeafTintB, tFold);
         float effTreeSnow = mix(uSnowAmountA, uSnowAmountB, tFold);
         diffuseColor.rgb *= effLeaf * 1.38;
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.97, 1.0), effTreeSnow * 0.46);`
      );
  };

  const trunkGeos = [];
  const treeSlots = [];
  const clusterTransforms = [];
  const baseCount = mobile ? 8 : 14;
  const targetCount = Math.round(baseCount * (biome.floraProfile.treeDensity || 1.0));
  const slopeFn = field.sampleSlopeUp || ((x, z) => {
    const eps = 0.055;
    const nx = field.sampleSurfaceY(x - eps, z, 3) - field.sampleSurfaceY(x + eps, z, 3);
    const nz = field.sampleSurfaceY(x, z - eps, 3) - field.sampleSurfaceY(x, z + eps, 3);
    return (2 * eps) / Math.hypot(nx, 2 * eps, nz);
  });

  for (let attempt = 0; attempt < 260 && treeSlots.length < targetCount; attempt++) {
    const a = rand() * Math.PI * 2;
    const rad = 0.25 + Math.sqrt(rand()) * (field.maxRadius * 0.76);
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const y = field.sampleSurfaceY(x, z);
    if (y < 0.06 || y > 1.35) continue;
    const up = slopeFn(x, z);
    if (up < 0.58) continue;
    const { lz } = field.toLocal(x, z);
    if (field.distanceToStream(x, z) < field.streamHalfWidth(lz) + 0.16) continue;
    if (trail && trail.distanceToTrail(x, z) < 0.20) continue;
    if (Math.hypot(x - field.pavilionSpot.x, z - field.pavilionSpot.z) < 0.40) continue;
    if (treeSlots.some((t) => Math.hypot(t.x - x, t.z - z) < 0.34)) continue;

    const h = 0.42 + rand() * 0.30;
    const yaw = rand() * Math.PI * 2;
    const leanX = (rand() - 0.5) * 0.14;
    const leanZ = (rand() - 0.5) * 0.14;
    treeSlots.push({ x, y, z, h, yaw });

    const trunkPts = [
      new THREE.Vector3(0, -0.03, 0),
      new THREE.Vector3(leanX * 0.4, h * 0.35, leanZ * 0.4),
      new THREE.Vector3(leanX * 0.9, h * 0.72, leanZ * 0.8),
      new THREE.Vector3(leanX * 1.15, h, leanZ * 1.1)
    ];
    const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
    const trunkTube = new THREE.TubeGeometry(trunkCurve, 6, 0.022 + (h - 0.4) * 0.02, 6, false);
    const pos = trunkTube.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const py = Math.max(0, pos.getY(k));
      const t = Math.min(1, py / h);
      const pt = trunkCurve.getPoint(t);
      const taper = 1 - t * 0.68;
      pos.setX(k, pt.x + (pos.getX(k) - pt.x) * taper);
      pos.setZ(k, pt.z + (pos.getZ(k) - pt.z) * taper);
    }
    trunkTube.computeVertexNormals();

    const treeMat4 = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
      new THREE.Vector3(1, 1, 1)
    );
    trunkTube.applyMatrix4(treeMat4);
    trunkGeos.push(trunkTube);

    const branchCount = 3 + Math.floor(rand() * 2);
    for (let b = 0; b < branchCount; b++) {
      const bt = 0.44 + (b / branchCount) * 0.42;
      const bOrigin = trunkCurve.getPoint(bt);
      const bAng = (b / branchCount) * Math.PI * 2 + rand() * 0.7;
      const bLen = 0.14 + rand() * 0.14;
      const bTip = new THREE.Vector3(
        bOrigin.x + Math.cos(bAng) * bLen,
        bOrigin.y + 0.05 + rand() * 0.07,
        bOrigin.z + Math.sin(bAng) * bLen
      );
      const bCurve = new THREE.CatmullRomCurve3([
        bOrigin,
        bOrigin.clone().lerp(bTip, 0.55).add(new THREE.Vector3(0, 0.025, 0)),
        bTip
      ]);
      const bGeo = new THREE.TubeGeometry(bCurve, 4, 0.0085, 5, false);
      bGeo.applyMatrix4(treeMat4);
      trunkGeos.push(bGeo);

      const worldTip = bTip.clone().applyMatrix4(treeMat4);
      clusterTransforms.push({
        pos: worldTip,
        scale: (0.76 + rand() * 0.34) * (h / 0.52),
        ry: rand() * Math.PI * 2
      });
    }
    const topTip = trunkPts[3].clone().applyMatrix4(treeMat4);
    clusterTransforms.push({
      pos: topTip.add(new THREE.Vector3(0, 0.04, 0)),
      scale: (0.95 + rand() * 0.25) * (h / 0.52),
      ry: rand() * Math.PI * 2
    });
  }

  for (const tg of trunkGeos) {
    const m = new THREE.Mesh(tg, trunkMat);
    m.castShadow = !mobile;
    m.receiveShadow = !mobile;
    group.add(m);
  }

  const clusterGeo = createCrossCardClusterGeometry();
  const clusterInst = new THREE.InstancedMesh(clusterGeo, foliageMat, Math.max(1, clusterTransforms.length));
  clusterInst.castShadow = !mobile;
  clusterInst.receiveShadow = !mobile;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < clusterTransforms.length; i++) {
    const c = clusterTransforms[i];
    dummy.position.copy(c.pos);
    dummy.rotation.set((rand() - 0.5) * 0.2, c.ry, (rand() - 0.5) * 0.2);
    dummy.scale.setScalar(c.scale);
    dummy.updateMatrix();
    clusterInst.setMatrixAt(i, dummy.matrix);
  }
  clusterInst.instanceMatrix.needsUpdate = true;
  group.add(clusterInst);

  return {
    group,
    foliageMat,
    applySeason(sPal, sPalB = null, snowBoostA = 0, snowBoostB = 0) {
      const bPal = sPalB || sPal;
      if (sPal?.leafTint) treeUniforms.uLeafTintA.value.copy(sPal.leafTint);
      if (bPal?.leafTint) treeUniforms.uLeafTintB.value.copy(bPal.leafTint);
      treeUniforms.uSnowAmountA.value = Math.max(sPal?.snowAmount || 0, snowBoostA);
      treeUniforms.uSnowAmountB.value = Math.max(bPal?.snowAmount || 0, snowBoostB);
    },
    dispose() {
      trunkGeos.forEach((g) => g.dispose());
      clusterGeo.dispose();
      trunkMat.dispose();
      foliageMat.dispose();
    }
  };
}

function createSilverPlumeGeometry() {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const yaw = (i / 4) * Math.PI * 2 + 0.25;
    parts.push(makeCurvedRibbon({
      height: 0.15 + (i % 2) * 0.03,
      width: 0.025,
      arch: 0.48 + (i % 2) * 0.14,
      tilt: 0.18,
      yaw,
      segs: 3,
      baseCol: [0.22, 0.38, 0.22],
      tipCol: [0.56, 0.74, 0.44]
    }));
  }
  const plumeCone = new THREE.ConeGeometry(0.026, 0.098, 5, 1);
  for (let p = 0; p < 2; p++) {
    const yaw = p * 2.5 + 0.5;
    const h = p === 0 ? 0.26 : 0.21;
    parts.push(makeCurvedRibbon({
      height: h,
      width: 0.013,
      arch: 0.28,
      tilt: 0.12,
      yaw,
      segs: 3,
      baseCol: [0.28, 0.44, 0.26],
      tipCol: [0.76, 0.80, 0.66]
    }));
    const tipOut = (0.12 + 0.28) * h;
    const tipY = h * 0.98;
    parts.push(geomToPart(
      plumeCone,
      [0.98, 0.96, 0.88],
      0.95,
      [1.0, 1.0, 0.75],
      [Math.cos(yaw) * tipOut, tipY, Math.sin(yaw) * tipOut],
      [Math.sin(yaw) * 0.42, yaw, -Math.cos(yaw) * 0.42]
    ));
  }
  plumeCone.dispose();
  return mergeIndexedBuffers(parts);
}

function createFiddleheadFernGeometry() {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const yaw = (i / 4) * Math.PI * 2 + 0.35;
    parts.push(makeCurvedRibbon({
      height: 0.135 + (i % 2) * 0.02,
      width: 0.056,
      arch: 0.60,
      tilt: 0.32,
      yaw,
      segs: 3,
      taperPower: 0.65,
      baseCol: [0.14, 0.34, 0.16],
      tipCol: [0.44, 0.76, 0.38]
    }));
  }
  const spiralPts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const y = t < 0.55
      ? t * 0.18
      : 0.10 + Math.sin((t - 0.55) * Math.PI * 3.0) * (0.028 * (1 - (t - 0.55) * 1.4));
    const x = t < 0.55
      ? t * 0.016
      : 0.008 + Math.cos((t - 0.55) * Math.PI * 3.0) * (0.028 * (1 - (t - 0.55) * 1.4));
    spiralPts.push(new THREE.Vector3(x, y, 0));
  }
  const spiralCurve = new THREE.CatmullRomCurve3(spiralPts);
  const spiralGeo = new THREE.TubeGeometry(spiralCurve, 8, 0.009, 4, false);
  parts.push(geomToPart(spiralGeo, [0.52, 0.82, 0.42], (y) => Math.min(1, y * 7.5)));
  spiralGeo.dispose();
  return mergeIndexedBuffers(parts);
}

function createStarBellDewgrassGeometry() {
  const parts = [];
  for (let i = 0; i < 2; i++) {
    const yaw = i * Math.PI + 0.4;
    parts.push(makeCurvedRibbon({
      height: 0.125,
      width: 0.050,
      arch: 0.38,
      tilt: 0.22,
      yaw,
      segs: 3,
      taperPower: 0.55,
      baseCol: [0.18, 0.38, 0.22],
      tipCol: [0.42, 0.72, 0.44]
    }));
  }
  const stalkPts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.020, 0.095, 0.005),
    new THREE.Vector3(0.068, 0.165, 0.01),
    new THREE.Vector3(0.118, 0.148, 0.012)
  ];
  const stalkCurve = new THREE.CatmullRomCurve3(stalkPts);
  const stalkGeo = new THREE.TubeGeometry(stalkCurve, 7, 0.005, 4, false);
  parts.push(geomToPart(stalkGeo, [0.38, 0.64, 0.40], (y) => Math.min(1, y * 6.0)));
  stalkGeo.dispose();

  const bellGeo = new THREE.OctahedronGeometry(0.020, 1);
  for (const [k, bt] of [0.56, 0.78, 0.98].entries()) {
    const pt = stalkCurve.getPoint(bt);
    const s = 1.0 - k * 0.15;
    parts.push(geomToPart(
      bellGeo,
      [1.0, 0.96, 0.86],
      0.95,
      [s * 0.86, s * 1.18, s * 0.86],
      [pt.x, pt.y - 0.020 * s, pt.z]
    ));
  }
  bellGeo.dispose();
  return mergeIndexedBuffers(parts);
}

// 绒苔三叶簇：沉稳东方石绿丝绒苔枕（5 簇组合苔丘 + 三叶嫩芽，与 3A 岩壁/古亭统一色阶）
function createVelvetMossCloverGeometry() {
  const parts = [];
  const domeGeo = new THREE.SphereGeometry(0.082, 6, 4, 0, Math.PI * 2, 0, Math.PI * 0.64);
  parts.push(geomToPart(domeGeo, [0.15, 0.39, 0.21], 0.18, [1.14, 0.56, 1.04], [0, -0.005, 0]));
  parts.push(geomToPart(domeGeo, [0.20, 0.46, 0.24], 0.24, [0.82, 0.48, 0.84], [0.056, -0.006, 0.028]));
  parts.push(geomToPart(domeGeo, [0.13, 0.34, 0.19], 0.14, [0.74, 0.45, 0.72], [-0.048, -0.006, 0.036]));
  parts.push(geomToPart(domeGeo, [0.18, 0.43, 0.22], 0.20, [0.68, 0.44, 0.68], [0.015, -0.006, -0.050]));
  domeGeo.dispose();

  const leafGeo = new THREE.CircleGeometry(0.021, 5);
  leafGeo.rotateX(-Math.PI * 0.44);
  for (let c = 0; c < 2; c++) {
    const ox = c === 0 ? 0.012 : -0.028;
    const oz = c === 0 ? -0.012 : 0.022;
    const oy = c === 0 ? 0.056 : 0.045;
    for (let l = 0; l < 3; l++) {
      const a = (l / 3) * Math.PI * 2 + c * 0.9;
      parts.push(geomToPart(leafGeo, [0.28, 0.60, 0.28], 0.42, [1, 1, 1], [ox + Math.cos(a) * 0.015, oy, oz + Math.sin(a) * 0.015], [0, -a, 0]));
    }
  }
  leafGeo.dispose();
  return mergeIndexedBuffers(parts);
}

function createMeadowTurfGeometry() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const yaw = (i / 3) * Math.PI * 2 + (i % 2) * 0.35;
    parts.push(makeCurvedRibbon({
      height: 0.105 + (i % 2) * 0.024,
      width: 0.022,
      arch: 0.44 + (i % 2) * 0.16,
      tilt: 0.18,
      yaw,
      segs: 3,
      baseCol: [0.16, 0.36, 0.16],
      tipCol: [0.50, 0.80, 0.36],
      offset: [Math.cos(yaw) * 0.015, 0, Math.sin(yaw) * 0.015]
    }));
  }
  return mergeIndexedBuffers(parts);
}

function createAAAFloraMaterial(sharedUniforms, { swayAmp = 0.048, tintMode = 'grass' } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: tintMode === 'moss' ? 0.90 : 0.76,
    metalness: 0.0
  });

  const floraUniforms = {
    uTime: sharedUniforms.uTime,
    uSwayAmp: { value: swayAmp },
    uSeasonTip: { value: NATURAL_SEASONS.summer.grassTip.clone() },
    uMossTint: { value: NATURAL_SEASONS.summer.mossTint.clone() },
    uFlowerTint: { value: NATURAL_SEASONS.summer.flowerTint.clone() },
    uSnowColor: { value: NATURAL_SEASONS.summer.snowColor.clone() },
    uSnowAmount: { value: NATURAL_SEASONS.summer.snowAmount },
    uSeasonTipB: { value: NATURAL_SEASONS.winter.grassTip.clone() },
    uMossTintB: { value: NATURAL_SEASONS.winter.mossTint.clone() },
    uFlowerTintB: { value: NATURAL_SEASONS.winter.flowerTint.clone() },
    uSnowAmountB: { value: NATURAL_SEASONS.winter.snowAmount },
    uFoldActive: sharedUniforms.uFoldActive,
    uTintMode: { value: tintMode === 'plume' ? 1.0 : tintMode === 'bell' ? 2.0 : tintMode === 'moss' ? 3.0 : 0.0 },
    uSunDir: sharedUniforms.uSunDir
  };
  mat.userData.floraUniforms = floraUniforms;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, floraUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aBend;
         varying float vBend;
         varying vec3 vFloraWPos;
         uniform float uTime;
         uniform float uSwayAmp;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vBend = aBend;
         #ifdef USE_INSTANCING
           vec4 instOrigin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
           float w = sin(uTime * 1.9 + instOrigin.x * 2.4 + instOrigin.z * 1.9) * 0.65
                   + sin(uTime * 3.1 - instOrigin.z * 3.4) * 0.35;
           transformed.x += w * uSwayAmp * aBend;
           transformed.z += cos(uTime * 1.6 + instOrigin.x * 2.1) * uSwayAmp * 0.55 * aBend;
           vFloraWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
         #else
           vFloraWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         #endif`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vBend;
         varying vec3 vFloraWPos;
         uniform float uTime;
         uniform vec3 uSeasonTip;
         uniform vec3 uMossTint;
         uniform vec3 uFlowerTint;
         uniform vec3 uSnowColor;
         uniform float uSnowAmount;
         uniform vec3 uSeasonTipB;
         uniform vec3 uMossTintB;
         uniform vec3 uFlowerTintB;
         uniform float uSnowAmountB;
         uniform float uFoldActive;
         uniform float uTintMode;
         uniform vec3 uSunDir;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float fSeam = vFloraWPos.x + sin(vFloraWPos.y * 2.2 + uTime * 1.4) * 0.06;
         float fFold = smoothstep(-0.08, 0.08, fSeam) * uFoldActive;
         vec3 effTip = mix(uSeasonTip, uSeasonTipB, fFold);
         vec3 effMoss = mix(uMossTint, uMossTintB, fFold);
         vec3 effFlower = mix(uFlowerTint, uFlowerTintB, fFold);
         float effSnow = mix(uSnowAmount, uSnowAmountB, fFold);
         float rootAo = mix(0.46, 1.0, smoothstep(0.0, 0.55, vBend));
         if (uTintMode > 0.5 && uTintMode < 1.5) {
           float isPlume = smoothstep(0.84, 0.94, diffuseColor.r);
           vec3 bladeCol = diffuseColor.rgb * effTip * 1.18;
           vec3 plumeCol = mix(vec3(0.95, 0.93, 0.86), uSnowColor, 0.25);
           diffuseColor.rgb = mix(bladeCol, plumeCol, isPlume) * rootAo;
         } else if (uTintMode > 1.5 && uTintMode < 2.5) {
           float isBell = smoothstep(0.86, 0.96, diffuseColor.r);
           vec3 bladeCol = diffuseColor.rgb * effTip * 1.16;
           diffuseColor.rgb = mix(bladeCol, effFlower, isBell) * mix(0.66, 1.0, rootAo);
         } else if (uTintMode > 2.5) {
           // 绒苔三叶簇：沉稳苍绿苔枕 + 底部 AO 暗化，杜绝荧光亮绿拼贴感
           float cushionAo = mix(0.54, 1.0, smoothstep(0.0, 0.42, vBend));
           diffuseColor.rgb = diffuseColor.rgb * mix(effMoss, effTip, 0.28) * 1.02 * cushionAo;
         } else {
           diffuseColor.rgb = diffuseColor.rgb * effTip * 1.18 * rootAo;
         }
         diffuseColor.rgb = mix(diffuseColor.rgb, uSnowColor, effSnow * (0.28 + vBend * 0.42));`
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
         vec3 fViewDir = normalize(cameraPosition - vFloraWPos);
         float trans = pow(clamp(dot(fViewDir, -normalize(uSunDir)), 0.0, 1.0), 3.2) * (0.25 + vBend * 0.75);
         reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.15, 1.05, 0.62) * trans * 0.55;`
      );
  };

  return mat;
}

export function buildUniqueFloraSystem(seed, field, trail, biome, sharedUniforms, mobile = false) {
  const rand = mulberry32(Math.floor(seed * 211 + 77));
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();
  const fp = biome.floraProfile;

  const placements = { turf: [], plume: [], fern: [], bell: [], moss: [] };
  const maxR = field.maxRadius * 0.88;

  const capTurf = mobile ? 280 : Math.round(680 * fp.turfMult);
  const capPlume = mobile ? 70 : Math.round(165 * fp.plumeMult);
  const capFern = mobile ? 65 : Math.round(145 * fp.fernMult);
  const capBell = mobile ? 65 : Math.round(135 * fp.bellMult);
  const capMoss = mobile ? 170 : Math.round(440 * Math.max(1.25, fp.mossMult));

  const slopeFn = field.sampleSlopeUp || ((x, z) => {
    const eps = 0.055;
    const nx = field.sampleSurfaceY(x - eps, z, 3) - field.sampleSurfaceY(x + eps, z, 3);
    const nz = field.sampleSurfaceY(x, z - eps, 3) - field.sampleSurfaceY(x, z + eps, 3);
    return (2 * eps) / Math.hypot(nx, 2 * eps, nz);
  });

  const sampleIter = mobile ? 1200 : 2600;
  for (let i = 0; i < sampleIter; i++) {
    const a = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * maxR;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const y = field.sampleSurfaceY(x, z);
    if (y < -0.06 || y > 1.44) continue;

    const up = slopeFn(x, z);
    const { lz } = field.toLocal(x, z);
    const sd = field.distanceToStream(x, z);
    const hw = field.streamHalfWidth(lz);
    const td = trail ? trail.distanceToTrail(x, z) : 99;

    // 悬崖边缘 + 溪畔 + 阴坡大量生长肥厚深绿绒苔枕
    if (up >= 0.38 && up <= 0.72 && td > 0.155 && sd > hw + 0.04 && placements.moss.length < capMoss * 0.72 && rand() < 0.56) {
      placements.moss.push({ x, y: y - 0.008, z, s: 0.90 + rand() * 0.82, ry: rand() * Math.PI * 2 });
      continue;
    }

    if (up < 0.52) continue;
    if (td < 0.172) continue;
    if (sd < hw + 0.05) continue;

    if ((sd < hw + 0.32 || (up < 0.72 && rand() < 0.24)) && placements.fern.length < capFern && rand() < 0.44 * fp.fernMult) {
      placements.fern.push({ x, y: y - 0.004, z, s: 0.86 + rand() * 0.62, ry: rand() * Math.PI * 2 });
    } else if (rad > 0.32 && placements.plume.length < capPlume && rand() < 0.24 * fp.plumeMult) {
      placements.plume.push({ x, y: y - 0.004, z, s: 0.88 + rand() * 0.62, ry: rand() * Math.PI * 2 });
    } else if (up < 0.80 && placements.moss.length < capMoss * 0.85 && rand() < 0.30) {
      placements.moss.push({ x, y: y - 0.008, z, s: 0.88 + rand() * 0.72, ry: rand() * Math.PI * 2 });
    } else if (placements.turf.length < capTurf) {
      placements.turf.push({ x, y: y - 0.004, z, s: 0.82 + rand() * 0.80, ry: rand() * Math.PI * 2 });
    }
  }

  if (trail && trail.edges) {
    for (const e of trail.edges) {
      if (e.kind !== 'stone_steps' || !e.samples) continue;
      for (let i = 2; i < e.samples.length - 2; i += 2) {
        const s = e.samples[i];
        const prev = e.samples[Math.max(0, i - 1)];
        const next = e.samples[Math.min(e.samples.length - 1, i + 1)];
        const tx = next.x - prev.x;
        const tz = next.z - prev.z;
        const len = Math.hypot(tx, tz) || 1;
        const nx = -tz / len;
        const nz = tx / len;

        for (const side of [-1, 1]) {
          const offset = (e.isBranch ? 0.155 : 0.185) + rand() * 0.055;
          const bx = s.x + nx * side * offset;
          const bz = s.z + nz * side * offset;
          const by = field.sampleSurfaceY(bx, bz);
          const up = slopeFn(bx, bz);
          if (by < 0.0 || up < 0.42) continue;
          const sd = field.distanceToStream(bx, bz);
          if (sd < 0.12) continue;

          if (rand() < 0.62 && placements.bell.length < capBell) {
            placements.bell.push({ x: bx, y: by - 0.004, z: bz, s: 0.92 + rand() * 0.48, ry: Math.atan2(-nz * side, -nx * side) + (rand() - 0.5) * 0.8 });
          } else if (placements.moss.length < capMoss) {
            placements.moss.push({ x: bx, y: by - 0.008, z: bz, s: 0.86 + rand() * 0.62, ry: rand() * Math.PI * 2 });
          }
        }
      }
    }
  }

  function makeInstanced(key, geo, mat, list, castShadow) {
    const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    inst.receiveShadow = !mobile;
    inst.castShadow = !mobile && castShadow;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set((rand() - 0.5) * 0.14, p.ry, (rand() - 0.5) * 0.14);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    return inst;
  }

  const layers = {
    turf: makeInstanced('turf', createMeadowTurfGeometry(), createAAAFloraMaterial(sharedUniforms, { swayAmp: 0.045, tintMode: 'grass' }), placements.turf, false),
    plume: makeInstanced('plume', createSilverPlumeGeometry(), createAAAFloraMaterial(sharedUniforms, { swayAmp: 0.082, tintMode: 'plume' }), placements.plume, true),
    fern: makeInstanced('fern', createFiddleheadFernGeometry(), createAAAFloraMaterial(sharedUniforms, { swayAmp: 0.036, tintMode: 'grass' }), placements.fern, true),
    bell: makeInstanced('bell', createStarBellDewgrassGeometry(), createAAAFloraMaterial(sharedUniforms, { swayAmp: 0.048, tintMode: 'bell' }), placements.bell, false),
    moss: makeInstanced('moss', createVelvetMossCloverGeometry(), createAAAFloraMaterial(sharedUniforms, { swayAmp: 0.012, tintMode: 'moss' }), placements.moss, false)
  };

  return {
    group,
    layers,
    counts: {
      turf: placements.turf.length,
      plume: placements.plume.length,
      fern: placements.fern.length,
      bell: placements.bell.length,
      moss: placements.moss.length
    },
    applySeason(sPal, sPalB = null, snowBoostA = 0, snowBoostB = 0) {
      const bPal = sPalB || sPal;
      Object.values(layers).forEach((inst) => {
        const u = inst.material.userData?.floraUniforms;
        if (!u) return;
        u.uSeasonTip.value.copy(sPal.grassTip);
        u.uMossTint.value.copy(sPal.mossTint);
        u.uFlowerTint.value.copy(sPal.flowerTint);
        u.uSnowColor.value.copy(sPal.snowColor);
        u.uSnowAmount.value = Math.max(sPal.snowAmount, snowBoostA);
        if (u.uSeasonTipB) u.uSeasonTipB.value.copy(bPal.grassTip);
        if (u.uMossTintB) u.uMossTintB.value.copy(bPal.mossTint);
        if (u.uFlowerTintB) u.uFlowerTintB.value.copy(bPal.flowerTint);
        if (u.uSnowAmountB) u.uSnowAmountB.value = Math.max(bPal.snowAmount, snowBoostB);
      });
    },
    dispose() {
      Object.values(layers).forEach((m) => {
        m.geometry.dispose();
        m.material.dispose();
      });
    }
  };
}

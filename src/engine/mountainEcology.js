import * as THREE from 'three';
import { fbm3 } from './mountainGeometry.js';
import { mulberry32 } from './seasons.js';

export const ART_STYLE_LIST = [
  { id: 'ethereal', mode: 0.0 },
  { id: 'inkWash', mode: 1.0 },
  { id: 'animeScenic', mode: 2.0 }
];

export const ART_STYLE_PRESETS = {
  ethereal: {
    id: 'ethereal',
    mode: 0.0,
    additiveWater: true,
    bloomStrength: 0.34,
    exposure: 1.12
  },
  inkWash: {
    id: 'inkWash',
    mode: 1.0,
    additiveWater: false,
    bloomStrength: 0.08,
    exposure: 0.98,
    zenith: 0xc2ccc4,
    mid: 0xe3dccb,
    horizon: 0xdcd5c3,
    fogCol: 0xdfd8c6,
    waterDeep: 0x1c4552,
    waterFoam: 0xf2eee2,
    mistA: 0xf3efe4,
    mistB: 0x8f9d9e,
    meadow: 0x205447,
    grassTip: 0x4d8268,
    flower: 0xc4413a
  },
  animeScenic: {
    id: 'animeScenic',
    mode: 2.0,
    additiveWater: false,
    bloomStrength: 0.14,
    exposure: 0.98,
    zenith: 0x0b3d82,
    mid: 0x2583d8,
    horizon: 0x9bd8f7,
    fogCol: 0x4a9de0,
    waterDeep: 0x0977b8,
    waterFoam: 0xffffff,
    mistA: 0xffffff,
    mistB: 0x99b8e8,
    meadow: 0x1f8f38,
    grassTip: 0x76d642,
    flower: 0xff7da6
  }
};

// 四季 × 三大画风色板映射（保证无论在哪套画风下，切换春/夏/秋/冬都有鲜明视觉蜕变）
export function getStyleSeasonPalette(styleKey, seasonId = 'spring') {
  const snowOffsetMap = { spring: 0.10, summer: 0.48, autumn: 0.06, winter: -0.92 };
  const snowLineOffset = snowOffsetMap[seasonId] ?? 0.08;

  if (styleKey === 'inkWash') {
    const bySeason = {
      spring: {
        zenith: 0xc4d2cc, mid: 0xe7e1d1, horizon: 0xded8c7, fogCol: 0xe0d9c8,
        meadow: 0x245d4d, grassTip: 0x589476, treeA: 0x153d38, treeB: 0x357d66, flower: 0xd96b78,
        mistA: 0xf5f1e6, mistB: 0x92a8a4, waterDeep: 0x1f5260, waterFoam: 0xf4f0e4
      },
      summer: {
        zenith: 0xb6c7c2, mid: 0xddd9c9, horizon: 0xd2cebe, fogCol: 0xd6d2c2,
        meadow: 0x174d3d, grassTip: 0x387858, treeA: 0x0d2f2b, treeB: 0x22664e, flower: 0x76b89a,
        mistA: 0xedf0e6, mistB: 0x77918d, waterDeep: 0x134452, waterFoam: 0xedf2eb
      },
      autumn: {
        zenith: 0xd4c6b2, mid: 0xe8dac2, horizon: 0xdfceb2, fogCol: 0xe0cfb4,
        meadow: 0x785130, grassTip: 0xb57b42, treeA: 0x4f261b, treeB: 0xb84a2d, flower: 0xd98434,
        mistA: 0xf5ebd8, mistB: 0xa68e74, waterDeep: 0x2f4d57, waterFoam: 0xf5ecd9
      },
      winter: {
        zenith: 0xc9d2da, mid: 0xe6eaee, horizon: 0xdde2e8, fogCol: 0xe0e5ea,
        meadow: 0x5f707d, grassTip: 0xb4c2cc, treeA: 0x1b242c, treeB: 0x9fb0bd, flower: 0xc43b3b,
        mistA: 0xf7f9fb, mistB: 0x9aa8b5, waterDeep: 0x264457, waterFoam: 0xf5f8fa
      }
    };
    return { ...(bySeason[seasonId] || bySeason.spring), snowLineOffset };
  }

  if (styleKey === 'animeScenic') {
    const bySeason = {
      spring: {
        zenith: 0x0d4a96, mid: 0x3293e3, horizon: 0xb5e2fa, fogCol: 0x6ab4eb,
        meadow: 0x229942, grassTip: 0x82e64c, treeA: 0x175c48, treeB: 0x36a854, flower: 0xff85b0,
        mistA: 0xffffff, mistB: 0xa4c4f0, waterDeep: 0x0b7ec2, waterFoam: 0xffffff
      },
      summer: {
        zenith: 0x073478, mid: 0x1a78d6, horizon: 0x88cff5, fogCol: 0x3b94e0,
        meadow: 0x148236, grassTip: 0x54cf48, treeA: 0x0c4a38, treeB: 0x1e8f44, flower: 0xfff07a,
        mistA: 0xffffff, mistB: 0x84ade8, waterDeep: 0x076cb5, waterFoam: 0xffffff
      },
      autumn: {
        zenith: 0x2a3b75, mid: 0xb55d5c, horizon: 0xffc68a, fogCol: 0xd98e6c,
        meadow: 0x9c6826, grassTip: 0xe3a83b, treeA: 0x6e2b20, treeB: 0xe05a2b, flower: 0xffc845,
        mistA: 0xffe6cc, mistB: 0xc4828a, waterDeep: 0x1b5c7a, waterFoam: 0xfff3e0
      },
      winter: {
        zenith: 0x11366e, mid: 0x4c89c9, horizon: 0xd4ecff, fogCol: 0x8abbe6,
        meadow: 0x7393b3, grassTip: 0xd6e8f7, treeA: 0x1f4059, treeB: 0xc4ddf2, flower: 0x9ee6ff,
        mistA: 0xf5fbff, mistB: 0x9ec0e0, waterDeep: 0x1a6899, waterFoam: 0xffffff
      }
    };
    return { ...(bySeason[seasonId] || bySeason.spring), snowLineOffset };
  }

  return { snowLineOffset };
}

export function createSharedEcologyUniforms() {
  return {
    uTime: { value: 0 },
    uBreath: { value: 0 },
    uWindStrength: { value: 1.0 },
    uFoldActive: { value: 0 },
    uStyleMode: { value: 0.0 },
    uSnowLineOffset: { value: 0.10 },
    uMobile: { value: 0.0 },
    uMountainVis: { value: 1.0 },
    uDeepSpaceBlend: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(0.52, 0.72, 0.45).normalize() },
    uSkyZenith: { value: new THREE.Color(0x050b18) },
    uSkyMid: { value: new THREE.Color(0x0a162b) },
    uSkyHorizon: { value: new THREE.Color(0x10223e) },
    uTopColorA: { value: new THREE.Color(0xe6f2ff) },
    uMidColorA: { value: new THREE.Color(0x2e7d67) },
    uRockColorA: { value: new THREE.Color(0x1d2b3f) },
    uTopColorB: { value: new THREE.Color(0xffeef2) },
    uMidColorB: { value: new THREE.Color(0x4ca87a) },
    uRockColorB: { value: new THREE.Color(0x2d3c52) },
    uGrassTipCol: { value: new THREE.Color(0x66d4a2) },
    uFlowerCol: { value: new THREE.Color(0x9bf6ff) },
    uTreeColA: { value: new THREE.Color(0x19524a) },
    uTreeColB: { value: new THREE.Color(0x3a8f7c) },
    uVeinCol: { value: new THREE.Color(0x7be3f6) },
    uRimCol: { value: new THREE.Color(0x68d9ff) },
    uWaterDeepCol: { value: new THREE.Color(0x0e5269) },
    uWaterFoamCol: { value: new THREE.Color(0xc6f6ff) },
    uMistColA: { value: new THREE.Color(0x9be0ff) },
    uMistColB: { value: new THREE.Color(0x1a3b63) }
  };
}

// 全景画风天幕穹顶（水墨宣纸远山 / 唯美日系晴空积雨云，随星海拉远平滑淡出回宇宙星空）
export function createStyleSkyDome(sharedUniforms) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uStyleMode: sharedUniforms.uStyleMode,
      uDeepSpaceBlend: sharedUniforms.uDeepSpaceBlend,
      uZenith: sharedUniforms.uSkyZenith,
      uMid: sharedUniforms.uSkyMid,
      uHorizon: sharedUniforms.uSkyHorizon
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime;
      uniform float uStyleMode;
      uniform float uDeepSpaceBlend;
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.06 + vec2(1.9, 7.3); a *= 0.5; }
        return v;
      }

      void main() {
        float y = clamp(vDir.y, -1.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(-0.48, -0.08, y));
        col = mix(col, uZenith, smoothstep(-0.08, 0.28, y));

        if (uStyleMode > 0.5 && uStyleMode < 1.5) {
          vec2 paperUv = vDir.xz / (abs(vDir.y) + 0.65) * 8.0;
          float fiber = noise(paperUv * 18.0) * 0.036 + noise(paperUv * 46.0) * 0.02;
          col -= vec3(fiber);
          float ang = atan(vDir.z, vDir.x);
          float far1 = sin(ang * 3.0) * 0.05 + fbm(vec2(ang * 2.4, 1.2)) * 0.12 - 0.10;
          float far2 = cos(ang * 4.0 + 1.0) * 0.04 + fbm(vec2(ang * 3.5, 4.5)) * 0.10 - 0.22;
          float m1 = smoothstep(far1 + 0.02, far1 - 0.08, y) * smoothstep(-0.48, -0.08, y);
          float m2 = smoothstep(far2 + 0.015, far2 - 0.07, y) * smoothstep(-0.52, -0.14, y);
          col = mix(col, vec3(0.46, 0.55, 0.57), m1 * 0.34);
          col = mix(col, vec3(0.32, 0.42, 0.46), m2 * 0.42);
        } else if (uStyleMode > 1.5) {
          float ang = atan(vDir.z, vDir.x);
          vec2 cuv = vec2(ang * 1.5 + uTime * 0.007, (y + 0.22) * 3.0);
          float c1 = fbm(cuv * 1.9);
          float c2 = fbm(cuv * 3.8 + vec2(2.1, -1.4));
          float cloudBand = smoothstep(-0.46, -0.24, y) * (1.0 - smoothstep(-0.04, 0.20, y));
          float density = c1 * 0.68 + c2 * 0.36;
          float cumulus = smoothstep(0.44, 0.66, density) * cloudBand;
          float topLit = smoothstep(0.50, 0.78, c1 + (y + 0.22) * 0.85);
          vec3 animeCloud = mix(vec3(0.54, 0.68, 0.90), vec3(1.0, 0.98, 0.95), topLit);
          float rimEdge = smoothstep(0.43, 0.52, density) * (1.0 - smoothstep(0.52, 0.64, density)) * cloudBand;
          animeCloud += vec3(1.0, 0.88, 0.65) * rimEdge * 0.55;
          col = mix(col, animeCloud, cumulus * 0.94);
        }

        vec3 deepSpace = mix(vec3(0.012, 0.022, 0.052), vec3(0.004, 0.007, 0.020), smoothstep(-0.4, 0.5, y));
        col = mix(col, deepSpace, clamp(uDeepSpaceBlend, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(12000, 48, 32), mat);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  return mesh;
}

// 多画风 + 屏幕空间偏导数微凹凸真石山体材质（兼容折叠时空金缝）
export function createEtherealMountainMaterial(sharedUniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.05,
    flatShading: false
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aStream;
         varying vec3 vLocalPos;
         varying vec3 vWorldPos;
         varying vec3 vWorldNorm;
         varying vec3 vMvPos;
         varying float vStream;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vLocalPos = position;
         vStream = aStream;
         vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
         vWorldNorm = normalize(mat3(modelMatrix) * normal);
         vMvPos = (modelViewMatrix * vec4(position, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vLocalPos;
         varying vec3 vWorldPos;
         varying vec3 vWorldNorm;
         varying vec3 vMvPos;
         varying float vStream;
         uniform float uTime;
         uniform float uBreath;
         uniform float uFoldActive;
         uniform float uStyleMode;
         uniform float uSnowLineOffset;
         uniform float uMobile;
         uniform vec3 uSunDir;
         uniform vec3 uSkyHorizon;
         uniform vec3 uTopColorA;
         uniform vec3 uMidColorA;
         uniform vec3 uRockColorA;
         uniform vec3 uTopColorB;
         uniform vec3 uMidColorB;
         uniform vec3 uRockColorB;
         uniform vec3 uGrassTipCol;
         uniform vec3 uVeinCol;
         uniform vec3 uRimCol;

         float hash31(vec3 p) {
           p = fract(p * vec3(0.1031, 0.1030, 0.0973));
           p += dot(p, p.yxz + 33.33);
           return fract((p.x + p.y) * p.z);
         }
         float vnoise3(vec3 x) {
           vec3 i = floor(x), f = fract(x);
           f = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
                 mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
                 mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
             f.z
           );
         }
         float rockFbm(vec3 p) {
           float v = 0.0, a = 0.52;
           for (int i = 0; i < 3; i++) {
             v += a * vnoise3(p);
             p = p * 2.15 + vec3(1.7, 3.1, 2.3);
             a *= 0.48;
           }
           return v;
         }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float h = vLocalPos.y;
         vec3 nrm = normalize(vWorldNorm);
         float upness = clamp(nrm.y, -1.0, 1.0);
         float flatSlope = smoothstep(0.36, 0.78, upness);

         float detailN = rockFbm(vLocalPos * 5.2);
         float strata = sin(h * 20.0 + detailN * 4.5) * 0.5 + 0.5;
         float cragDark = smoothstep(0.25, 0.78, detailN);

         float seamCoord = vLocalPos.x + sin(vLocalPos.y * 2.2 + uTime * 1.4) * 0.06;
         float foldMask = smoothstep(-0.04, 0.04, seamCoord) * uFoldActive;
         vec3 rockCol = mix(uRockColorA, uRockColorB, foldMask);
         vec3 midCol = mix(uMidColorA, uMidColorB, foldMask);
         vec3 topCol = mix(uTopColorA, uTopColorB, foldMask);

         vec3 cliffBase = rockCol * mix(0.62, 1.25, strata * 0.6 + cragDark * 0.4);
         float grassMask = smoothstep(-0.14, 0.24, h) * flatSlope * (1.0 - smoothstep(1.32, 1.92, h));
         vec3 meadowRich = mix(midCol * 0.78, mix(midCol, uGrassTipCol, 0.42), detailN);

         float snowNoise = detailN * 0.35 - (1.0 - flatSlope) * 0.26;
         float snowLine = smoothstep(1.16 + uSnowLineOffset, 1.78 + uSnowLineOffset, h + snowNoise) * smoothstep(0.16, 0.66, upness);

         vec3 surf = mix(cliffBase, meadowRich, grassMask * 0.94);
         surf = mix(surf, rockCol * 0.52, smoothstep(0.28, 0.88, vStream) * 0.82);
         surf = mix(surf, topCol, snowLine * 0.94);

         float bottomAO = smoothstep(-3.4, 0.25, h) * 0.62 + 0.38;
         surf *= bottomAO * (0.97 + uBreath * 0.07);

         float waistMistHug = exp(-pow((h + 0.12) / 0.52, 2.0)) * 0.18;
         surf = mix(surf, topCol * 0.92, waistMistHug);

         vec3 viewDir = normalize(cameraPosition - vWorldPos);
         float fresnel = pow(1.0 - max(dot(viewDir, nrm), 0.0), 3.4);
         vec3 rimGlow = uRimCol * (fresnel * 0.45);

         float veinWave = abs(sin(vLocalPos.x * 5.2 + vLocalPos.z * 4.6 + vLocalPos.y * 2.5 + detailN * 2.8));
         float veinMask = exp(-veinWave * 25.0) * smoothstep(0.15, -2.6, h);
         float pulse = 0.68 + 0.32 * sin(uTime * 1.7 - h * 2.0);
         vec3 veins = uVeinCol * veinMask * 1.55 * pulse;

         float seamGlow = exp(-abs(seamCoord) * 26.0) * uFoldActive;
         vec3 foldLight = vec3(1.0, 0.84, 0.48) * seamGlow * 1.35;

         vec3 finalAlbedo = surf;
         vec3 finalEmissive = rimGlow + veins + foldLight;

         if (uStyleMode > 0.5 && uStyleMode < 1.5) {
           // 水墨意境动漫（随四季变化：春青绿 / 夏浓翠 / 秋浅绛红枫 / 冬寒雪留白）
           float cunNoise = detailN;
           float dryBrush = smoothstep(0.28, 0.76, cunNoise);
           float ndl = dot(nrm, normalize(uSunDir)) * 0.5 + 0.5;
           float inkBand = floor(clamp(ndl + (cunNoise - 0.5) * 0.26, 0.0, 0.999) * 3.0) / 2.0;

           vec3 sumiDark = vec3(0.07, 0.10, 0.13);
           vec3 ochreWarm = mix(vec3(0.54, 0.36, 0.21), midCol * 0.85, 0.35);
           vec3 xuanPaper = vec3(0.90, 0.88, 0.82);

           vec3 rockInk = mix(sumiDark, mix(ochreWarm, xuanPaper * 0.92, 0.42), inkBand * 0.82 + dryBrush * 0.18);
           vec3 slopeInk = mix(midCol * 0.75, mix(midCol, uGrassTipCol, 0.52), smoothstep(0.1, 0.85, grassMask + detailN * 0.25));
           vec3 shanShui = mix(rockInk, slopeInk, clamp(grassMask * 0.92 + smoothstep(0.35, 1.15, h) * 0.32, 0.0, 1.0));
           shanShui = mix(shanShui, xuanPaper, snowLine * 0.88);
           shanShui = mix(shanShui, sumiDark, smoothstep(0.3, 0.88, vStream) * 0.72);

           float edgeDot = max(0.0, dot(viewDir, nrm));
           float inkOutline = (1.0 - smoothstep(0.15, 0.36 + (cunNoise - 0.5) * 0.12, edgeDot)) * smoothstep(-2.2, 1.8, h);
           shanShui = mix(shanShui, sumiDark * 0.65, inkOutline * 0.92);

           float paperFade = smoothstep(-0.15, -2.75, h);
           shanShui = mix(shanShui, uSkyHorizon, paperFade * 0.82);

           finalAlbedo = shanShui * 0.48;
           finalEmissive = shanShui * 0.26 + foldLight;
         } else if (uStyleMode > 1.5) {
           // 唯美日系动漫山水（随四季变化：春樱 / 夏翠 / 秋枫 / 冬雪）
           float ndl = dot(nrm, normalize(uSunDir));
           float toonStep = smoothstep(-0.06, 0.16, ndl + (detailN - 0.5) * 0.18);

           vec3 animeRockLit = vec3(0.38, 0.44, 0.56);
           vec3 animeRockShadow = vec3(0.14, 0.24, 0.46);
           vec3 animeGrassLit = mix(midCol * 0.95, uGrassTipCol * 1.05, detailN);
           vec3 animeGrassShadow = mix(midCol * 0.48, vec3(0.12, 0.28, 0.44), 0.35);
           vec3 animeSnowLit = vec3(0.96, 0.98, 1.0);
           vec3 animeSnowShadow = vec3(0.50, 0.68, 0.92);

           vec3 rockCel = mix(animeRockShadow, animeRockLit, toonStep);
           vec3 grassCel = mix(animeGrassShadow, animeGrassLit, toonStep);
           vec3 snowCel = mix(animeSnowShadow, animeSnowLit, toonStep);

           vec3 celCol = mix(rockCel, grassCel, grassMask * 0.96);
           celCol = mix(celCol, vec3(0.08, 0.38, 0.56), smoothstep(0.28, 0.88, vStream) * 0.82);
           celCol = mix(celCol, snowCel, snowLine * 0.94);

           float sunRim = pow(1.0 - max(0.0, dot(viewDir, nrm)), 3.4) * smoothstep(-0.2, 0.8, ndl + 0.4);
           float aerialFade = smoothstep(-0.6, -3.1, h);
           celCol = mix(celCol, uSkyHorizon * 0.72, aerialFade * 0.45);

           finalAlbedo = celCol * 0.62;
           finalEmissive = celCol * 0.12 + vec3(1.0, 0.86, 0.52) * sunRim * 0.24 + foldLight;
         }

         diffuseColor.rgb = finalAlbedo;
         totalEmissiveRadiance += finalEmissive;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         if (uMobile < 0.5) {
           float bumpStyleScale = uStyleMode > 0.5 ? 0.22 : 1.0;
           float bumpAmp = mix(0.32, 0.08, smoothstep(0.45, 0.85, clamp(vWorldNorm.y, 0.0, 1.0))) * bumpStyleScale;
           float bH = detailN + sin(vLocalPos.y * 22.0) * 0.08;
           vec3 dpdx = dFdx(vMvPos);
           vec3 dpdy = dFdy(vMvPos);
           vec3 r1 = cross(dpdy, normal);
           vec3 r2 = cross(normal, dpdx);
           float det = dot(dpdx, r1);
           if (abs(det) > 1e-6) {
             vec3 grad = sign(det) * (dFdx(bH) * r1 + dFdy(bH) * r2);
             normal = normalize(abs(det) * normal - bumpAmp * grad);
           }
         }`
      );
  };

  return mat;
}

export function buildErodedIsletGeometry(seedVal, radius) {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position;
  const sw = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
    const n = fbm3(vx * 2.9, vy * 2.3, vz * 2.9, seedVal, 3);
    const topFlat = vy > 0 ? 0.62 : 1.55;
    const scale = 0.85 + n * 0.42;
    pos.setXYZ(i, vx * scale, vy * scale * topFlat, vz * scale);
    sw[i] = 0;
  }
  geo.setAttribute('aStream', new THREE.BufferAttribute(sw, 1));
  geo.computeVertexNormals();
  return geo;
}

// 缓存静态基础几何体，避免换山/重绘时重复生成网格模板
let cachedGeos = null;
function getBaseEcologyGeos() {
  if (cachedGeos) return cachedGeos;

  // 1) 四叶立体草丛
  const gPos = [], gHeights = [];
  const blades = [
    { ox: 0, oz: 0, h: 0.125, w: 0.018, rot: 0 },
    { ox: -0.02, oz: 0.014, h: 0.098, w: 0.015, rot: 0.85 },
    { ox: 0.021, oz: -0.013, h: 0.108, w: 0.016, rot: -0.9 },
    { ox: 0.006, oz: 0.021, h: 0.088, w: 0.014, rot: 1.6 }
  ];
  for (const b of blades) {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    gPos.push(
      b.ox - b.w * c, 0, b.oz - b.w * s,
      b.ox + b.w * c, 0, b.oz + b.w * s,
      b.ox + 0.022 * s, b.h, b.oz - 0.022 * c
    );
    gHeights.push(0, 0, 1);
  }
  const grassGeo = new THREE.BufferGeometry();
  grassGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  grassGeo.setAttribute('aBladeH', new THREE.Float32BufferAttribute(gHeights, 1));

  // 2) 东方虬曲迎客松干
  const mainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.02, 0.09, 0.01),
    new THREE.Vector3(-0.025, 0.19, 0.02),
    new THREE.Vector3(0.045, 0.29, 0.03),
    new THREE.Vector3(0.085, 0.35, 0.02)
  ]);
  const branchCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.015, 0.18, 0.015),
    new THREE.Vector3(-0.08, 0.23, 0.03),
    new THREE.Vector3(-0.14, 0.25, -0.01)
  ]);
  const g1 = new THREE.TubeGeometry(mainCurve, 9, 0.021, 6, false);
  const p1 = g1.attributes.position;
  for (let i = 0; i < p1.count; i++) {
    const y = p1.getY(i);
    const taper = Math.max(0.38, 1.15 - y * 2.1);
    const ringIdx = Math.floor(i / 7);
    const c = mainCurve.getPoint(Math.min(1, ringIdx / 9));
    p1.setXYZ(i, c.x + (p1.getX(i) - c.x) * taper, y, c.z + (p1.getZ(i) - c.z) * taper);
  }
  const g2 = new THREE.TubeGeometry(branchCurve, 5, 0.011, 5, false);
  const tPos = [], tNorm = [];
  for (const g of [g1, g2]) {
    const ni = g.toNonIndexed();
    ni.computeVertexNormals();
    const pa = ni.attributes.position.array;
    const na = ni.attributes.normal.array;
    for (let k = 0; k < pa.length; k++) tPos.push(pa[k]);
    for (let k = 0; k < na.length; k++) tNorm.push(na[k]);
    g.dispose();
    ni.dispose();
  }
  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(tNorm, 3));

  function applySphericalNormals(geo, centerY, blend = 0.72) {
    geo.computeVertexNormals();
    const pos = geo.attributes.position;
    const nrm = geo.attributes.normal;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.set(pos.getX(i), pos.getY(i) - centerY, pos.getZ(i)).normalize();
      n.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i)).lerp(v, blend).normalize();
      nrm.setXYZ(i, n.x, n.y, n.z);
    }
  }

  function mergeSpeciesParts(parts) {
    let total = 0;
    for (const p of parts) total += p.attributes.position.count;
    const pos = new Float32Array(total * 3);
    const nrm = new Float32Array(total * 3);
    const hasTier = Boolean(parts[0].attributes.aTier);
    const tiers = hasTier ? new Float32Array(total) : null;
    let off = 0;
    for (const p of parts) {
      const c = p.attributes.position.count;
      pos.set(p.attributes.position.array, off * 3);
      nrm.set(p.attributes.normal.array, off * 3);
      if (hasTier && p.attributes.aTier) tiers.set(p.attributes.aTier.array, off);
      off += c;
      p.dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    if (hasTier) g.setAttribute('aTier', new THREE.BufferAttribute(tiers, 1));
    return g;
  }

  // 3) 5 层扁平飘逸云片松冠（球面柔和法线）
  const pads = [
    { x: 0.09, y: 0.36, z: 0.02, rx: 0.155, ry: 0.066, rz: 0.135, tier: 1.0 },
    { x: -0.14, y: 0.26, z: -0.01, rx: 0.135, ry: 0.056, rz: 0.12, tier: 0.55 },
    { x: 0.01, y: 0.30, z: 0.08, rx: 0.125, ry: 0.054, rz: 0.115, tier: 0.75 },
    { x: 0.16, y: 0.31, z: -0.05, rx: 0.105, ry: 0.046, rz: 0.095, tier: 0.65 },
    { x: -0.03, y: 0.41, z: -0.02, rx: 0.11, ry: 0.05, rz: 0.105, tier: 1.0 }
  ];
  const pineParts = pads.map((pd, pi) => {
    const ico = new THREE.IcosahedronGeometry(1, 2);
    const pa = ico.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const vx = pa.getX(i), vy = pa.getY(i), vz = pa.getZ(i);
      const n = fbm3(vx * 2.4 + pi, vy * 2.4, vz * 2.4, 91 + pi * 13, 3);
      const domeY = vy > 0 ? vy * 1.15 : vy * 0.55;
      const s = 0.86 + n * 0.32;
      pa.setXYZ(i, pd.x + vx * pd.rx * s, pd.y + domeY * pd.ry * s, pd.z + vz * pd.rz * s);
    }
    const ni = ico.toNonIndexed();
    ico.dispose();
    applySphericalNormals(ni, pd.y - 0.02, 0.72);
    ni.setAttribute('aTier', new THREE.BufferAttribute(new Float32Array(ni.attributes.position.count).fill(pd.tier), 1));
    return ni;
  });
  const canopyGeo = mergeSpeciesParts(pineParts);

  // 3b) 高海拔雪岭冷杉/翠柏
  const firTrunkGeo = new THREE.CylinderGeometry(0.008, 0.022, 0.42, 6).toNonIndexed();
  firTrunkGeo.translate(0, 0.21, 0);
  firTrunkGeo.computeVertexNormals();
  const firCanopyGeo = mergeSpeciesParts([
    { y: 0.20, r: 0.132, h: 0.20, tier: 0.35 },
    { y: 0.32, r: 0.105, h: 0.18, tier: 0.68 },
    { y: 0.43, r: 0.074, h: 0.16, tier: 1.0 }
  ].map((c) => {
    const g = new THREE.ConeGeometry(c.r, c.h, 7).toNonIndexed();
    g.translate(0, c.y, 0);
    applySphericalNormals(g, c.y - 0.04, 0.64);
    g.setAttribute('aTier', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(c.tier), 1));
    return g;
  }));

  // 3c) 溪畔伞冠花树/红枫
  const mapleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-0.02, 0.12, 0.02),
    new THREE.Vector3(0.03, 0.26, 0.0)
  ]);
  const mapleTrunkGeo = new THREE.TubeGeometry(mapleCurve, 7, 0.019, 6, false).toNonIndexed();
  mapleTrunkGeo.computeVertexNormals();
  const mapleCanopyGeo = mergeSpeciesParts([
    { x: 0.02, y: 0.30, z: 0.01, r: 0.145, tier: 0.92 },
    { x: -0.09, y: 0.26, z: 0.05, r: 0.11, tier: 0.62 },
    { x: 0.11, y: 0.25, z: -0.05, r: 0.105, tier: 0.55 },
    { x: 0.0, y: 0.34, z: -0.05, r: 0.10, tier: 1.0 }
  ].map((b) => {
    const g = new THREE.IcosahedronGeometry(b.r, 1).toNonIndexed();
    g.scale(1.18, 0.72, 1.15);
    g.translate(b.x, b.y, b.z);
    applySphericalNormals(g, 0.25, 0.84);
    g.setAttribute('aTier', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(b.tier), 1));
    return g;
  }));

  // 4) 振翅仙鹤
  const cranePositions = [
    0, 0, 0.11, -0.016, 0.008, -0.02, 0.016, 0.008, -0.02,
    0, 0, -0.10, 0.016, 0.008, -0.02, -0.016, 0.008, -0.02,
    -0.012, 0.006, 0.03, -0.16, 0.02, -0.02, -0.012, 0.004, -0.04,
    0.012, 0.006, 0.03, 0.012, 0.004, -0.04, 0.16, 0.02, -0.02
  ];
  const craneGeo = new THREE.BufferGeometry();
  craneGeo.setAttribute('position', new THREE.Float32BufferAttribute(cranePositions, 3));
  craneGeo.computeVertexNormals();

  const boulderGeo = buildErodedIsletGeometry(303, 0.052);
  const flowerGeo = new THREE.OctahedronGeometry(0.021, 0);

  cachedGeos = {
    grassGeo,
    trunkGeo,
    canopyGeo,
    firTrunkGeo,
    firCanopyGeo,
    mapleTrunkGeo,
    mapleCanopyGeo,
    craneGeo,
    boulderGeo,
    flowerGeo
  };
  return cachedGeos;
}

function buildEasternPavilion() {
  const grp = new THREE.Group();
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x2c1d18, roughness: 0.85 });
  const roofTile = new THREE.MeshStandardMaterial({ color: 0x1d2838, roughness: 0.65, metalness: 0.15 });
  const stoneBase = new THREE.MeshStandardMaterial({ color: 0x384354, roughness: 0.9 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.042, 6), stoneBase);
  base.position.y = 0.021;
  grp.add(base);

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, 0.145, 5), darkWood);
    col.position.set(Math.cos(a) * 0.12, 0.11, Math.sin(a) * 0.12);
    grp.add(col);
  }

  function makeCurvedEave(rBot, rTop, height, yPos) {
    const segR = 6, segH = 5;
    const pos = [], idx = [];
    for (let j = 0; j <= segH; j++) {
      const t = j / segH;
      const rad = rBot * (1 - t) + rTop * t;
      const curveY = Math.pow(t, 1.55) * height;
      for (let i = 0; i < segR; i++) {
        const a = (i / segR) * Math.PI * 2;
        pos.push(Math.cos(a) * rad, yPos + curveY + (1 - t) * 0.02, Math.sin(a) * rad);
      }
    }
    for (let j = 0; j < segH; j++) {
      for (let i = 0; i < segR; i++) {
        const i2 = (i + 1) % segR;
        const a = j * segR + i, b = j * segR + i2;
        const c = (j + 1) * segR + i, d = (j + 1) * segR + i2;
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return new THREE.Mesh(g, roofTile);
  }

  grp.add(makeCurvedEave(0.21, 0.075, 0.08, 0.175));
  grp.add(makeCurvedEave(0.145, 0.005, 0.09, 0.238));

  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf6d58e }));
  finial.position.y = 0.34;
  grp.add(finial);

  const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffbb55 }));
  lantern.position.set(0.015, 0.125, 0.015);
  grp.add(lantern);

  return grp;
}

// 为当前浮山种子创建完整山水云林生态（山腰云海 + 穿林山岚 + 碧潭小溪 + 奇石叠瀑 + 风吹草地 + 虬曲迎客松 + 观云古亭 + 绕峰飞鹤）
export function createMountainEcosystem({ seed, field, traits, sharedUniforms, mobile = false }) {
  const group = new THREE.Group();
  const baseGeos = getBaseEcologyGeos();
  const rand = mulberry32((Math.abs(Number(seed) || 1) + 777) >>> 0);
  const forestVal = traits && Number.isFinite(Number(traits.forest)) ? Math.max(0, Math.min(1, Number(traits.forest))) : 0.5;
  const disposableGeos = [];
  const disposableMats = [];

  // 1) 蜿蜒小溪与碧水潭（2D Flowmap 法线扰动碎金波光 + 天空菲涅耳反射 + 分画风定制水纹）
  const brookMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uDeepCol: sharedUniforms.uWaterDeepCol,
      uFoamCol: sharedUniforms.uWaterFoamCol,
      uSkyHorizon: sharedUniforms.uSkyHorizon,
      uSunDir: sharedUniforms.uSunDir,
      uStyleMode: sharedUniforms.uStyleMode,
      uVis: sharedUniforms.uMountainVis
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.y += sin(uv.y * 22.0 - uTime * 3.6 + uv.x * 7.0) * 0.005;
        vWorldPos = (modelMatrix * vec4(p, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform vec3 uDeepCol;
      uniform vec3 uFoamCol;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSunDir;
      uniform float uStyleMode;
      uniform float uVis;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
      }
      float waterH(vec2 p) {
        float h1 = noise(p * vec2(6.5, 16.0) + vec2(0.0, -uTime * 2.1));
        float h2 = noise(p * vec2(14.0, 28.0) + vec2(3.1, -uTime * 3.2));
        return h1 * 0.58 + h2 * 0.42;
      }
      void main() {
        float centerDist = abs(vUv.x - 0.5) * 2.0;
        float hC = waterH(vUv);
        float e = 0.012;
        float hx = waterH(vUv + vec2(e, 0.0)) - hC;
        float hy = waterH(vUv + vec2(0.0, e)) - hC;
        vec3 flowN = normalize(vec3(-hx * 5.0, 1.0, -hy * 5.0));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 halfV = normalize(normalize(uSunDir) + viewDir);
        float fresnel = pow(1.0 - max(0.0, dot(viewDir, flowN)), 3.2);
        float sparkle = pow(max(0.0, dot(flowN, halfV)), 68.0) * 1.4;

        float caustic = smoothstep(0.45, 0.88, hC);
        float cliffRush = smoothstep(0.82, 1.0, vUv.y) * 0.58;
        float bankFoam = smoothstep(0.58, 0.88, centerDist + hC * 0.16) * 0.66;
        vec3 waterBase = mix(uDeepCol, uSkyHorizon * 1.12, fresnel * 0.65);
        vec3 col = mix(waterBase, uFoamCol * 1.20, clamp(caustic * 0.52 + bankFoam + cliffRush, 0.0, 1.0));
        col += mix(uFoamCol, vec3(1.0, 0.96, 0.84), 0.55) * sparkle;

        if (uStyleMode > 0.5 && uStyleMode < 1.5) {
          float inkWave = step(0.68, fract(hC * 3.4 + vUv.y * 4.0 - uTime * 0.65));
          col = mix(col * 0.82, uFoamCol * 1.08, inkWave * 0.42 + bankFoam * 0.48);
        } else if (uStyleMode > 1.5) {
          float animeGlint = step(0.77, hC + sparkle * 0.55);
          col = mix(col, vec3(1.0), animeGlint * 0.68);
        }

        float softEdge = smoothstep(1.0, 0.68, centerDist);
        float headFade = smoothstep(0.0, 0.09, vUv.y);
        gl_FragColor = vec4(col, softEdge * headFade * mix(0.88, 0.56, centerDist) * uVis);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  disposableMats.push(brookMat);

  {
    const segsLen = 64, segsWid = 7;
    const positions = [], uvs = [], indices = [];
    for (let i = 0; i <= segsLen; i++) {
      const u = i / segsLen;
      const lz = field.springZ + u * (field.cliffZ - field.springZ);
      const lcx = field.streamCenterLX(lz);
      const nextLZ = Math.min(field.cliffZ, lz + 0.035);
      const nlx = field.streamCenterLX(nextLZ) - lcx;
      const nlz = nextLZ - lz;
      const len = Math.max(0.001, Math.hypot(nlx, nlz));
      const tlx = nlz / len, tlz = -nlx / len;
      const hw = field.streamHalfWidth(lz);
      const centerW = field.toWorld(lcx, lz);
      const bedY = field.sampleSurfaceY(centerW.x, centerW.z);

      for (let j = 0; j <= segsWid; j++) {
        const v = j / segsWid - 0.5;
        const ptW = field.toWorld(lcx + tlx * v * 2 * hw, lz + tlz * v * 2 * hw);
        const bankY = field.sampleSurfaceY(ptW.x, ptW.z);
        const py = Math.max(bedY + 0.044, bankY * 0.28 + (bedY + 0.044) * 0.72);
        positions.push(ptW.x, py, ptW.z);
        uvs.push(j / segsWid, u);
      }
    }
    for (let i = 0; i < segsLen; i++) {
      for (let j = 0; j < segsWid; j++) {
        const a = i * (segsWid + 1) + j;
        const b = a + 1, c = a + (segsWid + 1), d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const brookGeo = new THREE.BufferGeometry();
    brookGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    brookGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    brookGeo.setIndex(indices);
    brookGeo.computeVertexNormals();
    disposableGeos.push(brookGeo);
    group.add(new THREE.Mesh(brookGeo, brookMat));
  }

  // 2) 三股分流奇石叠瀑
  const waterfallMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uDeepCol: sharedUniforms.uWaterDeepCol,
      uFoamCol: sharedUniforms.uWaterFoamCol,
      uVis: sharedUniforms.uMountainVis
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      void main() {
        vUv = uv;
        vec3 p = position;
        float flutter = sin(uv.y * 14.0 + uTime * 5.0 + p.x * 9.0) * 0.02 * (1.0 - uv.y);
        p.x += flutter;
        p.z += cos(uv.y * 10.0 + uTime * 4.2) * 0.015 * (1.0 - uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform vec3 uDeepCol;
      uniform vec3 uFoamCol;
      uniform float uVis;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
      }
      void main() {
        float f1 = noise(vec2(vUv.x * 11.0, vUv.y * 8.0 + uTime * 3.9));
        float f2 = noise(vec2(vUv.x * 24.0 + 4.2, vUv.y * 18.0 + uTime * 5.6));
        float streak = smoothstep(0.24, 0.88, f1 * 0.6 + f2 * 0.4);
        float mistVeil = (1.0 - vUv.y) * 0.34 * sin(vUv.x * 3.14159);
        float edgeX = pow(sin(vUv.x * 3.14159), 0.75);
        float fadeBottom = smoothstep(0.0, 0.28, vUv.y);
        float fadeTop = smoothstep(1.0, 0.90, vUv.y);
        vec3 col = mix(uDeepCol * 1.35, uFoamCol * 1.3, clamp(streak * 0.85 + 0.2, 0.0, 1.0));
        float alpha = (streak * 0.76 + mistVeil) * edgeX * fadeBottom * fadeTop * uVis;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  disposableMats.push(waterfallMat);

  const lipLocalX = field.streamCenterLX(field.cliffZ);
  const lipWorld = field.toWorld(lipLocalX, field.cliffZ);
  const lipY = field.sampleSurfaceY(lipWorld.x, lipWorld.z) + 0.024;
  const outDir = field.toWorld(0, 1); // 瀑布外抛方向

  {
    const strands = [
      { ox: 0.0, topW: 0.18, botW: 0.35, h: 2.5, out: 0.44 },
      { ox: -0.145, topW: 0.072, botW: 0.17, h: 2.12, out: 0.34 },
      { ox: 0.135, topW: 0.064, botW: 0.155, h: 2.26, out: 0.38 }
    ];
    for (const s of strands) {
      const wSegs = 9, hSegs = 24;
      const positions = [], uvs = [], indices = [];
      for (let j = 0; j <= hSegs; j++) {
        const v = j / hSegs;
        const drop = 1 - v;
        const width = s.topW + drop * (s.botW - s.topW);
        const dy = -drop * s.h;
        const dOut = Math.pow(drop, 0.68) * s.out;
        for (let i = 0; i <= wSegs; i++) {
          const u = i / wSegs;
          const baseW = field.toWorld(lipLocalX + s.ox + (u - 0.5) * width, field.cliffZ);
          positions.push(baseW.x + outDir.x * dOut, lipY + dy, baseW.z + outDir.z * dOut);
          uvs.push(u, v);
        }
      }
      for (let j = 0; j < hSegs; j++) {
        for (let i = 0; i < wSegs; i++) {
          const a = j * (wSegs + 1) + i;
          const b = a + 1, c = a + (wSegs + 1), d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      const wfGeo = new THREE.BufferGeometry();
      wfGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      wfGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      wfGeo.setIndex(indices);
      disposableGeos.push(wfGeo);
      group.add(new THREE.Mesh(wfGeo, waterfallMat));
    }
  }

  const plungeCenter = {
    x: lipWorld.x + outDir.x * 0.28,
    y: lipY,
    z: lipWorld.z + outDir.z * 0.28
  };

  // 2b) 泉眼与瀑底 3D 周期扩散同心水波涟漪
  const waterRipples = [];
  {
    const springW = field.toWorld(field.streamCenterLX(field.springZ + 0.14), field.springZ + 0.14);
    const springY = field.sampleSurfaceY(springW.x, springW.z) + 0.056;
    const rippleRingGeo = new THREE.RingGeometry(0.13, 0.175, 28);
    disposableGeos.push(rippleRingGeo);
    for (let i = 0; i < 4; i++) {
      const isSpring = i < 2;
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xc8f7ff,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      disposableMats.push(rMat);
      const mesh = new THREE.Mesh(rippleRingGeo, rMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(
        isSpring ? springW.x : plungeCenter.x + outDir.x * 0.14,
        isSpring ? springY : plungeCenter.y - 2.18,
        isSpring ? springW.z : plungeCenter.z + outDir.z * 0.14
      );
      group.add(mesh);
      waterRipples.push({ mesh, mat: rMat, phase: (i % 2) * 0.5, maxScale: isSpring ? 1.3 : 3.0, speed: isSpring ? 0.44 : 0.6 });
    }
  }

  // 3) 溪畔与崖口青苔河石
  const dummy = new THREE.Object3D();
  const boulderMat = new THREE.MeshStandardMaterial({ color: 0x2c3b4d, roughness: 0.88, metalness: 0.05 });
  disposableMats.push(boulderMat);
  {
    const boulderCount = mobile ? 14 : 24;
    const bGeo = baseGeos.boulderGeo.clone();
    disposableGeos.push(bGeo);
    const boulderInst = new THREE.InstancedMesh(bGeo, boulderMat, boulderCount);
    for (let i = 0; i < boulderCount; i++) {
      const u = i < 5 ? 0.95 + (i / 5) * 0.045 : rand() * 0.94;
      const lz = field.springZ + u * (field.cliffZ - field.springZ);
      const hw = field.streamHalfWidth(lz);
      const side = i < 5 ? (i - 2) * 0.42 : (rand() > 0.5 ? 1 : -1) * (0.75 + rand() * 0.55);
      const wPt = field.toWorld(field.streamCenterLX(lz) + side * hw, lz);
      const y = field.sampleSurfaceY(wPt.x, wPt.z) - 0.01;
      const s = 0.7 + rand() * 1.1;
      dummy.position.set(wPt.x, y, wPt.z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s * 1.2, s * 0.75, s);
      dummy.updateMatrix();
      boulderInst.setMatrixAt(i, dummy.matrix);
    }
    boulderInst.instanceMatrix.needsUpdate = true;
    group.add(boulderInst);
  }

  // 4) 悬崖飞檐观云古亭 + 暖琥珀石灯点光源
  const pavilionGroup = buildEasternPavilion();
  const px = field.pavilionSpot.x;
  const pz = field.pavilionSpot.z;
  const py = field.sampleSurfaceY(px, pz) - 0.01;
  pavilionGroup.position.set(px, py, pz);
  pavilionGroup.rotation.y = Math.atan2(-px, -pz) + 0.4;
  group.add(pavilionGroup);

  const pavilionLight = new THREE.PointLight(0xffaa44, 1.65, 2.6, 1.8);
  pavilionLight.position.set(px, py + 0.16, pz);
  group.add(pavilionLight);

  // 5) 风吹立体草地 + 星点野花（手机端自动采用轻量饱满草丛档位）
  const grassTarget = mobile ? Math.round(320 + forestVal * 320) : Math.round(1150 + forestVal * 1050);
  const flowerLimit = mobile ? 55 : 150;
  const grassMaxTries = mobile ? 3200 : 9500;
  const grassSlots = [];
  const flowerSlots = [];
  for (let tries = 0; tries < grassMaxTries && grassSlots.length < grassTarget; tries++) {
    const a = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * 1.76;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const { lz } = field.toLocal(x, z);
    const hw = field.streamHalfWidth(lz);
    if (field.distanceToStream(x, z) < hw * 1.15) continue;
    if (Math.hypot(x - px, z - pz) < 0.22) continue;
    const y = field.sampleSurfaceY(x, z, 4);
    if (y < 0.04 || y > 1.32) continue;
    const eps = 0.06;
    const slope = Math.hypot(
      (field.sampleSurfaceY(x + eps, z, 4) - y) / eps,
      (field.sampleSurfaceY(x, z + eps, 4) - y) / eps
    );
    if (slope > 1.02) continue;
    const grassScaleBoost = mobile ? 1.24 : 1.0;
    grassSlots.push({ x, y: y - 0.012, z, yaw: rand() * Math.PI * 2, s: (0.72 + rand() * 0.66) * grassScaleBoost, phase: rand() * Math.PI * 2 });
    if (flowerSlots.length < flowerLimit && rand() < 0.11) {
      flowerSlots.push({ x, y: y + 0.072, z, s: 0.65 + rand() * 0.58 });
    }
  }

  const grassMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uBaseCol: sharedUniforms.uMidColorA,
      uTipCol: sharedUniforms.uGrassTipCol,
      uSunDir: sharedUniforms.uSunDir,
      uWindStrength: sharedUniforms.uWindStrength
    },
    vertexShader: /* glsl */ `
      attribute float aBladeH;
      attribute float aPhase;
      uniform float uTime;
      uniform float uWindStrength;
      varying float vH;
      varying float vWave;
      varying vec3 vWorldPos;
      void main() {
        vH = aBladeH;
        vec3 p = position;
        vec4 instOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        // 世界空间行波风场：成片吉卜力草浪滚过山坡（并响应吹气山风）
        float w1 = sin(instOrigin.x * 2.4 + instOrigin.z * 1.7 - uTime * 2.35);
        float w2 = sin(instOrigin.x * 4.8 - instOrigin.z * 3.1 - uTime * 3.6 + aPhase * 0.35) * 0.32;
        float gust = (w1 * 0.7 + w2 + 0.30) * uWindStrength;
        vWave = clamp(gust * 0.5 + 0.5, 0.0, 1.0);
        float bend = clamp(gust * 0.056, -0.14, 0.16) * aBladeH * aBladeH;
        p.x += bend;
        p.z += bend * 0.55;
        p.y -= abs(bend) * 0.22;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vH;
      varying float vWave;
      varying vec3 vWorldPos;
      uniform vec3 uBaseCol;
      uniform vec3 uTipCol;
      uniform vec3 uSunDir;
      void main() {
        float ao = mix(0.46, 1.06, smoothstep(0.0, 0.72, vH));
        vec3 col = mix(uBaseCol * 0.66, uTipCol * 1.06, vH) * ao;
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float backlit = pow(clamp(dot(-viewDir, normalize(uSunDir)), 0.0, 1.0), 3.0);
        float waveSheen = smoothstep(0.52, 0.96, vWave) * vH;
        col += mix(uTipCol, vec3(1.0, 0.95, 0.74), 0.52) * (backlit * 0.38 * vH + waveSheen * 0.22);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  disposableMats.push(grassMat);

  if (grassSlots.length > 0) {
    const gGeo = baseGeos.grassGeo.clone();
    disposableGeos.push(gGeo);
    const gPhases = new Float32Array(grassSlots.length);
    const grassInst = new THREE.InstancedMesh(gGeo, grassMat, grassSlots.length);
    grassSlots.forEach((slot, idx) => {
      dummy.position.set(slot.x, slot.y, slot.z);
      dummy.rotation.set(0, slot.yaw, 0);
      dummy.scale.setScalar(slot.s);
      dummy.updateMatrix();
      grassInst.setMatrixAt(idx, dummy.matrix);
      gPhases[idx] = slot.phase;
    });
    gGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(gPhases, 1));
    grassInst.instanceMatrix.needsUpdate = true;
    group.add(grassInst);
  }

  const flowerMat = new THREE.MeshBasicMaterial({ color: 0x9bf6ff });
  disposableMats.push(flowerMat);
  if (flowerSlots.length > 0) {
    const fGeo = baseGeos.flowerGeo.clone();
    disposableGeos.push(fGeo);
    const flowerInst = new THREE.InstancedMesh(fGeo, flowerMat, flowerSlots.length);
    flowerSlots.forEach((f, idx) => {
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(idx * 0.7, idx * 1.1, 0);
      dummy.scale.setScalar(f.s);
      dummy.updateMatrix();
      flowerInst.setMatrixAt(idx, dummy.matrix);
    });
    flowerInst.instanceMatrix.needsUpdate = true;
    group.add(flowerInst);
  }

  // 6) 三大生态树种混植：东方虬曲迎客云松 / 高海拔雪岭冷杉 / 溪畔伞冠花树红枫（球面柔和法线 + 逆光透射 + 点击轻颤）
  const treeTarget = mobile ? Math.round(14 + forestVal * 15) : Math.round(20 + forestVal * 34);
  const treeSlots = [];
  for (let tries = 0; tries < 2200 && treeSlots.length < treeTarget; tries++) {
    const a = rand() * Math.PI * 2;
    const rad = 0.24 + Math.sqrt(rand()) * 1.52;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const { lz } = field.toLocal(x, z);
    const hw = field.streamHalfWidth(lz);
    const streamDist = field.distanceToStream(x, z);
    if (streamDist < hw + 0.24) continue;
    if (Math.hypot(x - px, z - pz) < 0.27) continue;
    const y = field.sampleSurfaceY(x, z, 4);
    if (y < 0.08 || y > 1.48) continue;
    const eps = 0.07;
    const slope = Math.hypot(
      (field.sampleSurfaceY(x + eps, z, 4) - y) / eps,
      (field.sampleSurfaceY(x, z + eps, 4) - y) / eps
    );
    if (slope > 1.05) continue;
    if (treeSlots.some((t) => Math.hypot(t.x - x, t.z - z) < 0.23)) continue;
    const leanOut = Math.atan2(z, x);
    let species = 'pine';
    if (y > 0.96) species = 'fir';
    else if ((streamDist < hw + 0.62 && y < 0.85) || rand() < 0.22) species = 'maple';
    treeSlots.push({
      x,
      y: y - 0.025,
      z,
      yaw: -leanOut + (rand() - 0.5) * 0.9,
      tilt: (rad > 1.15 ? 0.14 : 0.05) * (0.6 + rand() * 0.7),
      s: 0.66 + rand() * 0.72,
      tint: rand(),
      species,
      speciesIdx: 0,
      shake: 0
    });
  }

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2c24, roughness: 0.92 });
  disposableMats.push(trunkMat);

  function createSpeciesFoliageMat(speciesCode) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.76, metalness: 0.03 });
    disposableMats.push(mat);
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, sharedUniforms);
      shader.uniforms.uSpecies = { value: speciesCode };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aTier;
           attribute float aTint;
           varying float vTier;
           varying float vTint;
           varying vec3 vWPos;
           varying vec3 vWNorm;
           uniform float uTime;
           uniform float uWindStrength;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vTier = aTier;
           vTint = aTint;
           float breeze = sin(uTime * 1.55 + aTint * 6.28 + position.y * 6.0) * 0.015 * aTier * uWindStrength;
           transformed.x += breeze;
           transformed.z += breeze * 0.6;
           #ifdef USE_INSTANCING
             vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
             vWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
           #else
             vec4 wp = modelMatrix * vec4(transformed, 1.0);
             vWNorm = normalize(mat3(modelMatrix) * normal);
           #endif
           vWPos = wp.xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying float vTier;
           varying float vTint;
           varying vec3 vWPos;
           varying vec3 vWNorm;
           uniform vec3 uTreeColA;
           uniform vec3 uTreeColB;
           uniform vec3 uFlowerCol;
           uniform vec3 uRimCol;
           uniform vec3 uSunDir;
           uniform float uStyleMode;
           uniform float uSnowLineOffset;
           uniform float uSpecies;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec3 cA = uTreeColA;
           vec3 cB = uTreeColB;
           if (uSpecies > 1.5) {
             cA = mix(uTreeColB * 0.72, uFlowerCol * 0.85, 0.56);
             cB = mix(uFlowerCol * 1.06, uTreeColB, 0.24);
           } else if (uSpecies > 0.5) {
             cA = uTreeColA * 0.82;
             cB = mix(uTreeColB, vec3(0.24, 0.56, 0.52), 0.32);
           }
           vec3 pineCol = mix(cA * (0.82 + vTint * 0.3), cB, vTier * 0.88);
           if (uSpecies < 0.5 && vTint > 0.84) pineCol = mix(cA, uFlowerCol * 0.92, vTier * 0.82);
           float snowTip = smoothstep(0.68 + uSnowLineOffset * 0.52, 1.04 + uSnowLineOffset * 0.42, vTier + (vWPos.y - 0.84) * 0.42);
           pineCol = mix(pineCol, vec3(0.92, 0.96, 1.0), snowTip * 0.85);

           vec3 vDir = normalize(cameraPosition - vWPos);
           vec3 nrm = normalize(vWNorm);
           float rim = pow(1.0 - max(0.0, dot(vDir, nrm)), 2.6);
           float sss = pow(clamp(dot(-vDir, normalize(uSunDir)), 0.0, 1.0), 2.8) * vTier;
           vec3 sssGlow = mix(cB, vec3(1.0, 0.92, 0.72), 0.45) * sss * 0.34;
           vec3 folEmissive = uRimCol * rim * 0.14 + sssGlow;

           if (uStyleMode > 0.5 && uStyleMode < 1.5) {
             float inkOutline = 1.0 - smoothstep(0.16, 0.38, max(0.0, dot(vDir, nrm)));
             vec3 inkPine = mix(cA, cB, vTier * 0.88);
             inkPine = mix(inkPine, vec3(0.92, 0.93, 0.92), snowTip * 0.82);
             inkPine = mix(inkPine, vec3(0.05, 0.07, 0.09), inkOutline * 0.84);
             pineCol = inkPine * 0.52;
             folEmissive = inkPine * 0.24;
           } else if (uStyleMode > 1.5) {
             float toon = smoothstep(-0.1, 0.22, dot(nrm, normalize(uSunDir)));
             vec3 celTree = mix(cA, cB, clamp(toon * 0.65 + vTier * 0.45, 0.0, 1.0));
             celTree = mix(celTree, vec3(0.95, 0.98, 1.0), snowTip * 0.86);
             pineCol = celTree * 0.64;
             folEmissive = celTree * 0.12 + vec3(1.0, 0.90, 0.58) * rim * 0.16 + sssGlow * 0.55;
           }

           diffuseColor.rgb = pineCol;
           totalEmissiveRadiance += folEmissive;`
        );
    };
    return mat;
  }

  const speciesMeshes = {};
  const hitGroup = new THREE.Group();
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitSphereGeo = new THREE.SphereGeometry(0.18, 5, 5);
  disposableMats.push(hitMat);
  disposableGeos.push(hitSphereGeo);

  const speciesDefs = [
    { key: 'pine', code: 0, trunk: baseGeos.trunkGeo, canopy: baseGeos.canopyGeo },
    { key: 'fir', code: 1, trunk: baseGeos.firTrunkGeo, canopy: baseGeos.firCanopyGeo },
    { key: 'maple', code: 2, trunk: baseGeos.mapleTrunkGeo, canopy: baseGeos.mapleCanopyGeo }
  ];

  for (const spDef of speciesDefs) {
    const list = treeSlots.filter((s) => s.species === spDef.key);
    if (!list.length) continue;
    const tGeo = spDef.trunk.clone();
    const cGeo = spDef.canopy.clone();
    disposableGeos.push(tGeo, cGeo);
    const cTints = new Float32Array(list.length);
    const tInst = new THREE.InstancedMesh(tGeo, trunkMat, list.length);
    const cInst = new THREE.InstancedMesh(cGeo, createSpeciesFoliageMat(spDef.code), list.length);
    list.forEach((slot, sIdx) => {
      slot.speciesIdx = sIdx;
      dummy.position.set(slot.x, slot.y, slot.z);
      dummy.rotation.set(0, slot.yaw, -slot.tilt);
      dummy.scale.setScalar(slot.s);
      dummy.updateMatrix();
      tInst.setMatrixAt(sIdx, dummy.matrix);
      cInst.setMatrixAt(sIdx, dummy.matrix);
      cTints[sIdx] = slot.tint;
    });
    cGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(cTints, 1));
    tInst.instanceMatrix.needsUpdate = true;
    cInst.instanceMatrix.needsUpdate = true;
    group.add(tInst, cInst);
    speciesMeshes[spDef.key] = { trunkInst: tInst, canopyInst: cInst };
  }
  treeSlots.forEach((slot, idx) => {
    const hit = new THREE.Mesh(hitSphereGeo, hitMat);
    hit.position.set(slot.x, slot.y + 0.28 * slot.s, slot.z);
    hit.scale.setScalar(slot.s);
    hit.userData = { touchType: 'pine', treeIdx: idx };
    hitGroup.add(hit);
  });
  if (treeSlots.length > 0) group.add(hitGroup);

  // 7) 山腰 3 层流动云海 + 32 团立体穿林山岚浮云
  function makeMistLayer(radius, yPos, speedScale, opacityMul) {
    const geo = new THREE.RingGeometry(0.92, radius, 88, 6);
    geo.rotateX(-Math.PI / 2);
    disposableGeos.push(geo);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: sharedUniforms.uTime,
        uColorA: sharedUniforms.uMistColA,
        uColorB: sharedUniforms.uMistColB,
        uVis: sharedUniforms.uMountainVis,
        uSpeed: { value: speedScale },
        uMul: { value: opacityMul },
        uRadius: { value: radius }
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uSpeed;
        varying vec3 vPos;
        void main() {
          vec3 p = position;
          float dist = length(p.xz);
          p.y += sin(dist * 2.1 - uTime * uSpeed + atan(p.z, p.x) * 3.0) * 0.075;
          vPos = p;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uSpeed;
        uniform float uMul;
        uniform float uVis;
        uniform float uRadius;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec3 vPos;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0, a = 0.52;
          for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.05 + vec2(1.7, 9.2); a *= 0.48; }
          return v;
        }
        void main() {
          float r = length(vPos.xz);
          float ang = atan(vPos.z, vPos.x) + uTime * 0.07 * uSpeed;
          vec2 swirlUv = vec2(cos(ang), sin(ang)) * r * 0.85 + vec2(uTime * 0.05 * uSpeed, -uTime * 0.035);
          float cloud = fbm(swirlUv * 1.35 + noise(swirlUv * 0.9) * 0.65);
          float innerFade = smoothstep(0.95, 1.7, r);
          float outerFade = 1.0 - smoothstep(uRadius * 0.48, uRadius, r);
          float density = smoothstep(0.3, 0.78, cloud) * innerFade * outerFade;
          vec3 col = mix(uColorB, uColorA, smoothstep(0.32, 0.86, cloud));
          gl_FragColor = vec4(col, density * uMul * uVis);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    });
    disposableMats.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = yPos;
    return mesh;
  }

  group.add(makeMistLayer(4.9, -0.08, 1.0, 0.40));
  group.add(makeMistLayer(5.7, -0.48, -0.68, 0.32));
  if (!mobile) group.add(makeMistLayer(3.9, 0.32, 1.22, 0.20));

  const puffCount = mobile ? 12 : 28;
  const valleyPuffs = mobile ? 4 : 9;
  const plungePuffs = mobile ? 4 : 7;
  const puffGeo = new THREE.PlaneGeometry(1.32, 0.70);
  disposableGeos.push(puffGeo);
  const puffSeeds = new Float32Array(puffCount);
  for (let i = 0; i < puffCount; i++) puffSeeds[i] = i * 1.37;
  puffGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(puffSeeds, 1));

  const puffMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uStyleMode: sharedUniforms.uStyleMode,
      uColorA: sharedUniforms.uMistColA,
      uColorB: sharedUniforms.uMistColB,
      uVis: sharedUniforms.uMountainVis
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      varying vec2 vUv;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed;
        vec4 centerMV = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        float sy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));
        centerMV.xy += position.xy * vec2(sx, sy);
        gl_Position = projectionMatrix * centerMV;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vSeed;
      uniform float uTime;
      uniform float uStyleMode;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uVis;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.52;
        for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.05 + vec2(3.1, 5.7); a *= 0.48; }
        return v;
      }
      void main() {
        vec2 centered = (vUv - 0.5) * vec2(2.0, 2.2);
        float radial = 1.0 - smoothstep(0.15, 0.98, length(centered));
        float n = fbm(vUv * 3.2 + vec2(vSeed + uTime * 0.05, -uTime * 0.02));
        float densityBoost = uStyleMode > 0.5 ? 1.5 : 1.0;
        float alpha = smoothstep(0.24, 0.76, n * radial) * radial * 0.28 * densityBoost * uVis;
        vec3 col = mix(uColorB, uColorA, smoothstep(0.25, 0.75, vUv.y + n * 0.25));
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  disposableMats.push(puffMat);
  const puffInst = new THREE.InstancedMesh(puffGeo, puffMat, puffCount);
  puffInst.frustumCulled = false;
  group.add(puffInst);

  // 8) 飞沫与山间微光灵尘
  const sprayCount = mobile ? 85 : 200;
  const splashCut = mobile ? 42 : 95;
  const sprayPos = new Float32Array(sprayCount * 3);
  const sprayPhase = new Float32Array(sprayCount);
  const sprayIsSplash = new Float32Array(sprayCount);
  for (let i = 0; i < sprayCount; i++) {
    if (i < splashCut) {
      sprayIsSplash[i] = 1;
      sprayPos[i * 3] = plungeCenter.x + (rand() - 0.5) * 0.5;
      sprayPos[i * 3 + 1] = plungeCenter.y - 2.38 + rand() * 0.3;
      sprayPos[i * 3 + 2] = plungeCenter.z + (rand() - 0.5) * 0.45;
    } else {
      sprayIsSplash[i] = 0;
      const r = 0.5 + rand() * 2.5;
      const a = rand() * Math.PI * 2;
      sprayPos[i * 3] = Math.cos(a) * r;
      sprayPos[i * 3 + 1] = -0.8 + rand() * 3.1;
      sprayPos[i * 3 + 2] = Math.sin(a) * r;
    }
    sprayPhase[i] = rand() * Math.PI * 2;
  }
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
  sprayGeo.setAttribute('aPhase', new THREE.BufferAttribute(sprayPhase, 1));
  sprayGeo.setAttribute('aSplash', new THREE.BufferAttribute(sprayIsSplash, 1));
  disposableGeos.push(sprayGeo);

  const sprayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uColor: sharedUniforms.uWaterFoamCol,
      uFlowerCol: sharedUniforms.uFlowerCol,
      uVis: sharedUniforms.uMountainVis
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSplash;
      uniform float uTime;
      varying float vAlpha;
      varying float vSplash;
      void main() {
        vSplash = aSplash;
        vec3 p = position;
        if (aSplash > 0.5) {
          float cyc = fract(uTime * 0.48 + aPhase);
          p.y += cyc * 0.9;
          p.x += sin(aPhase * 12.0 + uTime) * 0.3 * cyc;
          p.z += cos(aPhase * 9.0 + uTime) * 0.3 * cyc;
          vAlpha = sin(cyc * 3.14159) * 0.85;
        } else {
          p.y += mod(uTime * 0.16 + aPhase, 2.8) - 1.4;
          p.x += sin(uTime * 0.55 + aPhase * 3.0) * 0.16;
          vAlpha = 0.3 + 0.55 * sin(uTime * 1.9 + aPhase * 5.0);
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = ((aSplash > 0.5 ? 34.0 : 14.0) / max(1.0, -mv.z));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying float vSplash;
      uniform vec3 uColor;
      uniform vec3 uFlowerCol;
      uniform float uVis;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float core = smoothstep(0.5, 0.04, d);
        vec3 col = mix(uFlowerCol * 1.3, uColor * 1.2, vSplash);
        gl_FragColor = vec4(col, core * vAlpha * 0.72 * uVis);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  disposableMats.push(sprayMat);
  group.add(new THREE.Points(sprayGeo, sprayMat));

  // 9) 5 只绕峰盘旋仙鹤
  const craneCount = 5;
  const cGeoClone = baseGeos.craneGeo.clone();
  disposableGeos.push(cGeoClone);
  const cranePhases = new Float32Array(craneCount);
  for (let i = 0; i < craneCount; i++) cranePhases[i] = i / craneCount;
  cGeoClone.setAttribute('aPhase', new THREE.InstancedBufferAttribute(cranePhases, 1));

  const craneMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: sharedUniforms.uTime,
      uStyleMode: sharedUniforms.uStyleMode,
      uVis: sharedUniforms.uMountainVis
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      uniform float uTime;
      varying float vWing;
      void main() {
        vec3 p = position;
        float span = abs(p.x);
        vWing = span;
        if (span > 0.03) p.y += sin(uTime * 5.2 + aPhase * 6.28) * span * 0.55;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vWing;
      uniform float uVis;
      uniform float uStyleMode;
      void main() {
        if (uVis < 0.08) discard;
        vec3 bodyCol = uStyleMode > 0.5 && uStyleMode < 1.5 ? vec3(0.20, 0.23, 0.26) : vec3(0.97, 0.99, 1.0);
        vec3 tipCol = uStyleMode > 0.5 && uStyleMode < 1.5 ? vec3(0.06, 0.08, 0.10) : vec3(0.16, 0.20, 0.28);
        vec3 col = mix(bodyCol, tipCol, smoothstep(0.09, 0.15, vWing));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  disposableMats.push(craneMat);
  const craneInst = new THREE.InstancedMesh(cGeoClone, craneMat, craneCount);
  craneInst.frustumCulled = false;
  group.add(craneInst);

  const animDummy = new THREE.Object3D();

  function update({ time, dir = 1, mountainVis = 1, stylePreset = ART_STYLE_PRESETS.ethereal, flowerHex = 0x9bf6ff }) {
    group.visible = mountainVis > 0.03;
    if (!group.visible) return;

    const blend = stylePreset.additiveWater ? THREE.AdditiveBlending : THREE.NormalBlending;
    if (waterfallMat.blending !== blend) {
      waterfallMat.blending = blend;
      waterfallMat.needsUpdate = true;
      sprayMat.blending = blend;
      sprayMat.needsUpdate = true;
    }

    flowerMat.color.setHex(flowerHex || stylePreset.flower || 0x9bf6ff);
    pavilionLight.intensity = (stylePreset.id === 'inkWash' ? 0.8 : (stylePreset.id === 'animeScenic' ? 1.1 : 1.65)) * mountainVis;

    // 泉眼与瀑底 3D 同心水波涟漪更新
    for (let i = 0; i < waterRipples.length; i++) {
      const wr = waterRipples[i];
      const cyc = (time * wr.speed + wr.phase) % 1;
      wr.mesh.scale.setScalar(0.38 + cyc * wr.maxScale);
      wr.mat.opacity = Math.sin(cyc * Math.PI) * 0.56 * mountainVis;
    }

    // 树冠被点击时的轻颤物理反馈（支持三大树种）
    const dirtySpecies = new Set();
    for (let idx = 0; idx < treeSlots.length; idx++) {
      const slot = treeSlots[idx];
      const spObj = speciesMeshes[slot.species];
      if (!spObj) continue;
      if (slot.shake > 0.004) {
        dirtySpecies.add(slot.species);
        slot.shake *= 0.9;
        animDummy.position.set(slot.x, slot.y, slot.z);
        animDummy.rotation.set(
          Math.cos(time * 24) * slot.shake * 0.12,
          slot.yaw,
          -slot.tilt + Math.sin(time * 28) * slot.shake * 0.18
        );
        animDummy.scale.setScalar(slot.s);
        animDummy.updateMatrix();
        spObj.trunkInst.setMatrixAt(slot.speciesIdx, animDummy.matrix);
        spObj.canopyInst.setMatrixAt(slot.speciesIdx, animDummy.matrix);
      } else if (slot.shake > 0) {
        dirtySpecies.add(slot.species);
        slot.shake = 0;
        animDummy.position.set(slot.x, slot.y, slot.z);
        animDummy.rotation.set(0, slot.yaw, -slot.tilt);
        animDummy.scale.setScalar(slot.s);
        animDummy.updateMatrix();
        spObj.trunkInst.setMatrixAt(slot.speciesIdx, animDummy.matrix);
        spObj.canopyInst.setMatrixAt(slot.speciesIdx, animDummy.matrix);
      }
    }
    for (const spKey of dirtySpecies) {
      speciesMeshes[spKey].trunkInst.instanceMatrix.needsUpdate = true;
      speciesMeshes[spKey].canopyInst.instanceMatrix.needsUpdate = true;
    }

    // 立体穿林山岚浮云更新
    for (let i = 0; i < puffCount; i++) {
      if (i < valleyPuffs) {
        const u = ((i / valleyPuffs) + time * 0.025 * dir + 10) % 1;
        const lz = field.springZ + u * (field.cliffZ - field.springZ);
        const wPt = field.toWorld(field.streamCenterLX(lz) + Math.sin(time * 0.35 + i) * 0.22, lz);
        const y = field.sampleSurfaceY(wPt.x, wPt.z, 3) + 0.22 + Math.sin(time * 0.5 + i) * 0.06;
        animDummy.position.set(wPt.x, y, wPt.z);
        animDummy.scale.set(0.75, 0.48, 1);
      } else if (i < valleyPuffs + plungePuffs) {
        const k = i - valleyPuffs;
        const cyc = (time * 0.18 + k / plungePuffs) % 1;
        animDummy.position.set(
          plungeCenter.x + Math.sin(k * 2.1 + time * 0.4) * 0.35,
          plungeCenter.y - 2.35 + cyc * 0.75,
          plungeCenter.z + Math.cos(k * 1.7 + time * 0.3) * 0.32
        );
        const s = 0.68 + Math.sin(cyc * Math.PI) * 0.65;
        animDummy.scale.set(s * 1.15, s * 0.85, 1);
      } else {
        const ringCount = Math.max(1, puffCount - valleyPuffs - plungePuffs);
        const k = i - valleyPuffs - plungePuffs;
        const ang = (k / ringCount) * Math.PI * 2 + time * 0.042 * dir * (k % 2 ? 1 : -0.75);
        const rad = 1.46 + (k % 3) * 0.35;
        animDummy.position.set(
          Math.cos(ang) * rad,
          0.02 + (k % 4) * 0.22 + Math.sin(time * 0.4 + k) * 0.07,
          Math.sin(ang) * rad
        );
        animDummy.scale.set(1.22 + (k % 3) * 0.28, 0.60, 1);
      }
      animDummy.rotation.set(0, 0, 0);
      animDummy.updateMatrix();
      puffInst.setMatrixAt(i, animDummy.matrix);
    }
    puffInst.instanceMatrix.needsUpdate = true;

    // 仙鹤绕峰盘旋
    for (let i = 0; i < craneCount; i++) {
      const orbitR = 1.52 + (i % 3) * 0.36;
      const speed = (0.23 - i * 0.018) * dir;
      const ang = time * speed + i * 1.25;
      const cx = Math.cos(ang) * orbitR;
      const cz = Math.sin(ang) * orbitR;
      const cy = 1.18 + (i % 3) * 0.26 + Math.sin(time * 0.8 + i * 1.7) * 0.13;
      animDummy.position.set(cx, cy, cz);
      const yaw = Math.atan2(-Math.sin(ang) * dir, Math.cos(ang) * dir);
      animDummy.rotation.set(0, yaw, -0.22 * dir);
      animDummy.scale.setScalar(0.84 + (i % 2) * 0.18);
      animDummy.updateMatrix();
      craneInst.setMatrixAt(i, animDummy.matrix);
    }
    craneInst.instanceMatrix.needsUpdate = true;
  }

  function dispose() {
    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    pavilionGroup.traverse((c) => {
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    });
  }

  return {
    group,
    hitGroup,
    treeSlots,
    update,
    dispose
  };
}

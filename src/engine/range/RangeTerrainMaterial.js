import * as THREE from 'three';
import { getSharedPbrMaps, NATURAL_SEASONS } from '../naturalAAA.js';
import { MOSS_FOUR_FACTOR_GLSL } from '../systems/MossEcologySystem.js';

// 连续无缝山系 3A Triplanar PBR 材质（与原点孤山共享同源岩石/青苔/积雪调色与形态，
// 并实时融合从 R2 私有仓解密的 Blender 4.5 KTX2 岩石微雕法线与 AO/粗糙度贴图）
export function createRangeTerrainMaterial({ biome, sharedUniforms, isMobile = false } = {}) {
  const maps = getSharedPbrMaps(isMobile);

  // 占位 1x1 中性法线与白 ORM，待 R2 KTX2 3A 资产解密后实时热注入
  const flatNorData = new Uint8Array([128, 128, 255, 255]);
  const defaultKtxNor = new THREE.DataTexture(flatNorData, 1, 1, THREE.RGBAFormat);
  defaultKtxNor.needsUpdate = true;

  const flatOrmData = new Uint8Array([255, 210, 12, 255]);
  const defaultKtxOrm = new THREE.DataTexture(flatOrmData, 1, 1, THREE.RGBAFormat);
  defaultKtxOrm.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.88
  });

  const uniforms = {
    uCliffDiff: { value: maps.cliffDiff },
    uCliffNor: { value: maps.cliffNor },
    uCliffArm: { value: maps.cliffArm },
    uMossDiff: { value: maps.mossDiff },
    uMossNor: { value: maps.mossNor },
    uMossArm: { value: maps.mossArm },
    uKtxRockNor: { value: defaultKtxNor },
    uKtxRockOrm: { value: defaultKtxOrm },
    uHasKtxDetail: { value: 0.0 },
    uPhaseOffset: { value: biome?.phaseOffset ? biome.phaseOffset.clone() : new THREE.Vector2(1.7, -2.3) },
    uLithoTint: { value: new THREE.Vector3(...(biome?.lithology?.tint || [0.88, 0.92, 0.96])) },
    uMossTint: { value: NATURAL_SEASONS.spring.mossTint.clone() },
    uLawnTint: { value: NATURAL_SEASONS.spring.lawnTint.clone() },
    uSnowColor: { value: NATURAL_SEASONS.spring.snowColor.clone() },
    uSnowAmount: { value: NATURAL_SEASONS.spring.snowAmount },
    uSnowLine: { value: 1.38 },
    uMountainForm: { value: 0.0 },
    uStyleBlend: { value: 0.0 },
    uStyleTopCol: { value: new THREE.Color(0xdaf4ff) },
    uStyleMidCol: { value: new THREE.Color(0x4ca64a) },
    uStyleRockCol: { value: new THREE.Color(0x4b5563) },
    uMistColor: { value: new THREE.Color(0x6d9bb5) },
    uSunDir: sharedUniforms?.uSunDir || { value: new THREE.Vector3(0.52, 0.72, 0.45).normalize() },
    uTime: sharedUniforms?.uTime || { value: 0 }
  };

  mat.userData.rangeUniforms = uniforms;
  mat.userData._defaultTextures = [defaultKtxNor, defaultKtxOrm];

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aHeight;
         varying vec3 vRangeWPos;
         varying vec3 vRangeWNorm;
         varying float vRangeH;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vRangeH = aHeight;
         vec4 rwPos = modelMatrix * vec4(transformed, 1.0);
         vRangeWPos = rwPos.xyz;
         vRangeWNorm = normalize(mat3(modelMatrix) * normal);`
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
         uniform sampler2D uKtxRockNor;
         uniform sampler2D uKtxRockOrm;
         uniform float uHasKtxDetail;
         uniform vec2 uPhaseOffset;
         uniform vec3 uLithoTint;
         uniform vec3 uMossTint;
         uniform vec3 uLawnTint;
         uniform vec3 uSnowColor;
         uniform float uSnowAmount;
         uniform float uSnowLine;
         uniform float uMountainForm;
         uniform float uStyleBlend;
         uniform vec3 uStyleTopCol;
         uniform vec3 uStyleMidCol;
         uniform vec3 uStyleRockCol;
         uniform vec3 uMistColor;
         uniform vec3 uSunDir;
         uniform float uTime;
         ${MOSS_FOUR_FACTOR_GLSL}

         varying vec3 vRangeWPos;
         varying vec3 vRangeWNorm;
         varying float vRangeH;

         vec3 rTriWeights(vec3 n) {
           vec3 w = abs(n);
           w = pow(max(w, vec3(0.0001)), vec3(4.0));
           return w / (w.x + w.y + w.z);
         }
         vec3 rTriSample(sampler2D tex, vec3 p, vec3 w, float sc) {
           vec3 sx = texture2D(tex, p.zy * sc + uPhaseOffset).rgb;
           vec3 sy = texture2D(tex, p.xz * sc + uPhaseOffset).rgb;
           vec3 sz = texture2D(tex, p.xy * sc + uPhaseOffset).rgb;
           return sx * w.x + sy * w.y + sz * w.z;
         }
         vec3 rTriNormal(sampler2D norTex, vec3 p, vec3 wN, vec3 w, float sc, float str) {
           vec3 tnx = texture2D(norTex, p.zy * sc + uPhaseOffset).xyz * 2.0 - 1.0;
           vec3 tny = texture2D(norTex, p.xz * sc + uPhaseOffset).xyz * 2.0 - 1.0;
           vec3 tnz = texture2D(norTex, p.xy * sc + uPhaseOffset).xyz * 2.0 - 1.0;
           tnx.xy *= str; tny.xy *= str; tnz.xy *= str;
           vec3 nx = vec3(wN.x, tnx.y + wN.y, tnx.x + wN.z);
           vec3 ny = vec3(tny.x + wN.x, wN.y, tny.y + wN.z);
           vec3 nz = vec3(tnz.x + wN.x, tnz.y + wN.y, wN.z);
           return normalize(nx * w.x + ny * w.y + nz * w.z);
         }
         float rHash(vec3 p) {
           p = fract(p * 0.3183099 + 0.1);
           p *= 17.0;
           return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
         }
         float rNoise(vec3 x) {
           vec3 i = floor(x), f = fract(x);
           f = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(mix(rHash(i+vec3(0,0,0)), rHash(i+vec3(1,0,0)), f.x),
                 mix(rHash(i+vec3(0,1,0)), rHash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(rHash(i+vec3(0,0,1)), rHash(i+vec3(1,0,1)), f.x),
                 mix(rHash(i+vec3(0,1,1)), rHash(i+vec3(1,1,1)), f.x), f.y),
             f.z
           );
         }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         vec3 rWN = normalize(vRangeWNorm);
         vec3 rTriW = rTriWeights(rWN);
         float rUp = clamp(rWN.y, 0.0, 1.0);
         float rMacro = rNoise(vRangeWPos * 0.95 + vec3(uPhaseOffset, 0.0));
         float rFine = rNoise(vRangeWPos * 4.8);

         // 1) 多尺度三平面峭壁岩石 + R2 KTX2 烘焙微雕岩纹叠加
         vec3 c1 = rTriSample(uCliffDiff, vRangeWPos, rTriW, 0.46);
         vec3 c2 = rTriSample(uCliffDiff, vRangeWPos, rTriW, 0.17);
         vec3 rockAlb = mix(c1, c2, 0.45) * uLithoTint;
         vec3 rockArm = mix(
           rTriSample(uCliffArm, vRangeWPos, rTriW, 0.46),
           rTriSample(uCliffArm, vRangeWPos, rTriW, 0.17),
           0.45
         );
         vec3 rockNW = rTriNormal(uCliffNor, vRangeWPos, rWN, rTriW, 0.46, 1.2);

         if (uHasKtxDetail > 0.5) {
           vec3 ktxOrm = rTriSample(uKtxRockOrm, vRangeWPos, rTriW, 0.28);
           vec3 ktxNW = rTriNormal(uKtxRockNor, vRangeWPos, rWN, rTriW, 0.28, 0.72);
           rockArm.r *= mix(0.76, 1.04, ktxOrm.r);
           rockArm.g = mix(rockArm.g, ktxOrm.g, 0.35);
           rockNW = normalize(mix(rockNW, ktxNW, 0.42));
         }

         // 2) 与原点孤山完全一致的浓润翡翠青苔 + 高山草甸
         vec3 m1 = rTriSample(uMossDiff, vRangeWPos, rTriW, 0.72);
         vec3 m2 = rTriSample(uMossDiff, vRangeWPos, rTriW, 0.26);
         vec3 mossSeason = mix(uMossTint, uLawnTint, smoothstep(0.55, 0.86, rUp + (rMacro - 0.5) * 0.16));
         vec3 mossAlb = mix(m1, m2, 0.44) * mossSeason * 1.48;
         vec3 mossArm = rTriSample(uMossArm, vRangeWPos, rTriW, 0.72);
         vec3 mossNW = rTriNormal(uMossNor, vRangeWPos, rWN, rTriW, 0.72, 0.92);

         float aboveRoot = smoothstep(-0.14, 0.14, vRangeH);
         float valleyHumidity = smoothstep(1.15, 0.12, vRangeH) * aboveRoot * 0.52;
         float cliffDrip = smoothstep(0.28, 0.48, rUp + (rMacro - 0.44) * 0.22) * smoothstep(-0.22, 0.18, vRangeH);
         float vegMask = computeFourFactorMossMask(
           rWN,
           uSunDir,
           valleyHumidity,
           rockArm.r,
           0.0,
           rMacro,
           rFine,
           aboveRoot
         );
         vec3 velvetMossAlb = applyVelvetMossSheen(mossAlb, rWN, normalize(cameraPosition - vRangeWPos), vegMask, rFine, 0.0);

         vec3 alb = mix(rockAlb, velvetMossAlb * vec3(0.76, 1.08, 0.78), cliffDrip * 0.56);
         vec3 arm = mix(rockArm, mossArm, cliffDrip * 0.46);
         vec3 worldN = normalize(mix(rockNW, mossNW, cliffDrip * 0.46));

         alb = mix(alb, velvetMossAlb, vegMask);
         arm = mix(arm, mossArm, vegMask);
         worldN = normalize(mix(worldN, mossNW, vegMask));

         // 3) 山谷青绿大气层次（《千里江山图》远峰青黛 + 山脚浅岚）
         float radialDist = length(vRangeWPos.xz);
         float valleyMist = (1.0 - smoothstep(-0.08, 0.65, vRangeH)) * smoothstep(2.4, 7.5, radialDist);
         alb = mix(alb, mix(alb, uMistColor, 0.42), valleyMist * 0.55);

         // 4) 峰顶积雪与微霜
         float snowNoise = rMacro * 0.24 + rFine * 0.08;
         float snowMask = smoothstep(uSnowLine, uSnowLine + 0.48, vRangeH + snowNoise)
                        * smoothstep(0.52, 0.84, rUp) * max(uSnowAmount, 0.18);
         alb = mix(alb, uSnowColor, snowMask);
         arm.g = mix(arm.g, 0.74, snowMask * 0.8);
         worldN = normalize(mix(worldN, rWN, snowMask * 0.72));

         // 5) 倒悬山根深暗阴影（底部仰视保持清晰分层岩石纹理而非纯黑）
         float rootDark = smoothstep(-0.22, -1.85, vRangeH);
         alb *= mix(1.0, 0.58, rootDark);

         // 5b) 画风意境预设同步（当用户切至缥缈/水墨/青绿/绘本/赛博等非自然画风时，整片群峰色调与原点孤山 100% 一致）
         if (uStyleBlend > 0.01) {
           vec3 stBase = mix(uStyleRockCol, uStyleMidCol, vegMask * 0.85 + cliffDrip * 0.25);
           stBase = mix(stBase, uStyleTopCol, smoothstep(0.85, 1.95, vRangeH) * smoothstep(0.35, 0.82, rUp) * 0.72);
           stBase *= mix(0.76, 1.14, clamp(arm.r * 0.85 + rMacro * 0.25, 0.0, 1.0));
           alb = mix(alb, stBase, clamp(uStyleBlend, 0.0, 1.0));
         }

         // 6) 特殊山体材质同步（冰晶/黄土/青铜/鎏金/秘银）
         float rMetal = 0.0;
         float rRoughOvr = -1.0;
         if (uMountainForm > 0.5 && uMountainForm < 1.5) {
           alb = mix(vec3(0.24, 0.62, 0.88), vec3(0.74, 0.94, 1.0), rMacro * 0.6 + rUp * 0.4);
           rMetal = 0.22; rRoughOvr = 0.16;
         } else if (uMountainForm > 1.5 && uMountainForm < 2.5) {
           alb = mix(vec3(0.56, 0.30, 0.18), vec3(0.86, 0.64, 0.38), rMacro * 0.65 + rFine * 0.35);
           rRoughOvr = 0.90;
         } else if (uMountainForm > 2.5 && uMountainForm < 3.5) {
           alb = mix(vec3(0.36, 0.28, 0.16), vec3(0.26, 0.58, 0.48), vegMask * 0.65);
           rMetal = 0.72; rRoughOvr = 0.38;
         } else if (uMountainForm > 3.5 && uMountainForm < 4.5) {
           alb = mix(vec3(0.16, 0.15, 0.18), vec3(0.94, 0.76, 0.28), smoothstep(0.38, 0.72, rMacro));
           rMetal = 0.80; rRoughOvr = 0.28;
         } else if (uMountainForm > 4.5) {
           alb = mix(vec3(0.58, 0.64, 0.74), vec3(0.94, 0.97, 1.0), rMacro);
           rMetal = 0.88; rRoughOvr = 0.22;
         }

         diffuseColor.rgb *= alb;
         diffuseColor.rgb *= mix(0.68, 1.05, clamp(arm.r, 0.0, 1.0));`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = rRoughOvr >= 0.0 ? rRoughOvr : clamp(arm.g, 0.38, 0.96);`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
         metalnessFactor = rMetal;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         normal = normalize(mix(normal, normalize((viewMatrix * vec4(worldN, 0.0)).xyz), 0.72));`
      );
  };

  mat.customProgramCacheKey = () => 'fushan-range-seamless-pbr-v1';
  return mat;
}

// 从 R2 解密后的 Blender 4.5 3A KTX2 GLB 中提取烘焙的法线与 ORM 贴图注入连续山脉材质
export function extractKtx2DetailFromGltf(gltf) {
  let normalMap = null;
  let ormMap = null;
  gltf?.scene?.traverse?.((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!normalMap && m.normalMap) normalMap = m.normalMap;
      if (!ormMap && (m.roughnessMap || m.aoMap)) ormMap = m.roughnessMap || m.aoMap;
    }
  });
  if (normalMap) {
    normalMap.wrapS = THREE.RepeatWrapping;
    normalMap.wrapT = THREE.RepeatWrapping;
  }
  if (ormMap) {
    ormMap.wrapS = THREE.RepeatWrapping;
    ormMap.wrapT = THREE.RepeatWrapping;
  }
  return { normalMap, ormMap };
}

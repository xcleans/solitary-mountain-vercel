import * as THREE from 'three';

// 世界空间 Triplanar 5 通道（岩/苔草/雪/沙/水床）PBR 混合着色器：杜绝陡坡与雕刻峡谷拉伸
export function createTriplanarSplatMaterial({
  terrainField,
  palette = {},
  roughness = 0.84,
  metalness = 0.06
} = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness,
    metalness,
    flatShading: false
  });

  const uniforms = {
    uSplatMap: { value: terrainField.splatTexture },
    uWorldRadius: { value: terrainField.worldRadius },
    uTime: { value: 0 },
    uRockCol: { value: new THREE.Color(palette.rock ?? 0x4b5563) },
    uCliffCol: { value: new THREE.Color(palette.cliff ?? 0x2c3442) },
    uMossCol: { value: new THREE.Color(palette.moss ?? 0x3b8a57) },
    uSnowCol: { value: new THREE.Color(palette.snow ?? 0xe8f3ff) },
    uSandCol: { value: new THREE.Color(palette.sand ?? 0xe8cc98) },
    uWaterBedCol: { value: new THREE.Color(palette.waterBed ?? 0x165e73) },
    uSparkle: { value: palette.sparkle ?? 0.0 },
    uBiolum: { value: palette.biolum ?? 0.0 },
    uMountainVis: { value: 1.0 }
  };

  mat.userData.triplanarUniforms = uniforms;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTriWorldPos;
        varying vec3 vTriLocalPos;
        varying vec3 vTriNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTriLocalPos = position;
        vTriNormal = normalize(normal);
        vTriWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uSplatMap;
        uniform float uWorldRadius;
        uniform float uTime;
        uniform vec3 uRockCol;
        uniform vec3 uCliffCol;
        uniform vec3 uMossCol;
        uniform vec3 uSnowCol;
        uniform vec3 uSandCol;
        uniform vec3 uWaterBedCol;
        uniform float uSparkle;
        uniform float uBiolum;
        uniform float uMountainVis;
        varying vec3 vTriWorldPos;
        varying vec3 vTriLocalPos;
        varying vec3 vTriNormal;

        float tpHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tpNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tpHash(i), tpHash(i + vec2(1.0, 0.0)), f.x), mix(tpHash(i + vec2(0.0, 1.0)), tpHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float triSample(vec3 p, vec3 n, float scale) {
          vec3 w = pow(abs(n), vec3(4.0));
          w /= max(0.0001, w.x + w.y + w.z);
          float nx = tpNoise(p.yz * scale);
          float ny = tpNoise(p.xz * scale);
          float nz = tpNoise(p.xy * scale);
          return nx * w.x + ny * w.y + nz * w.z;
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 nL = normalize(vTriNormal);
        float slope = clamp(1.0 - max(0.0, nL.y), 0.0, 1.0);
        vec2 splatUv = clamp((vTriLocalPos.xz + uWorldRadius) / (uWorldRadius * 2.0), 0.002, 0.998);
        vec4 sp = texture2D(uSplatMap, splatUv);

        // Triplanar 多尺度自然肌理（彻底消除陡坡与凿谷拉伸）
        float macroN = triSample(vTriLocalPos, nL, 2.2);
        float detailN = triSample(vTriLocalPos, nL, 7.5);
        float strata = sin(vTriLocalPos.y * 14.0 + macroN * 3.5) * 0.5 + 0.5;

        vec3 rockMix = mix(uCliffCol, uRockCol, 0.35 + strata * 0.45 + detailN * 0.2);
        vec3 mossMix = uMossCol * (0.76 + macroN * 0.34 + detailN * 0.14);
        vec3 snowMix = uSnowCol * (0.90 + detailN * 0.12);
        vec3 sandMix = uSandCol * (0.84 + sin(vTriLocalPos.x * 16.0 + vTriLocalPos.z * 8.0 + macroN * 2.0) * 0.06 + detailN * 0.12);
        vec3 waterMix = uWaterBedCol * (0.72 + detailN * 0.25);

        // 陡崖与浮山底锥自然露出岩石层理
        float underMask = smoothstep(0.18, -0.35, vTriLocalPos.y);
        float cliffExpose = clamp(smoothstep(0.38, 0.72, slope) + underMask, 0.0, 1.0);

        float wMoss = sp.r * (1.0 - cliffExpose * 0.92);
        float wSnow = sp.g * (1.0 - cliffExpose * 0.65);
        float wSand = sp.b * (1.0 - cliffExpose * 0.85);
        float wWater = sp.a * (1.0 - underMask);
        float wSum = wMoss + wSnow + wSand + wWater;
        float wRock = max(0.0, 1.0 - wSum);
        float invTot = 1.0 / max(0.001, wRock + wSum);

        vec3 col = (rockMix * wRock + mossMix * wMoss + snowMix * wSnow + sandMix * wSand + waterMix * wWater) * invTot;

        // 沙海各向异性晶粒闪烁 / 蓝眼泪岸边微荧光
        if (uSparkle > 0.01 && wSand > 0.2) {
          float glint = pow(tpNoise(vTriLocalPos.xz * 42.0 + vec2(uTime * 0.4, -uTime * 0.2)), 8.0);
          col += vec3(1.0, 0.94, 0.78) * glint * uSparkle * wSand * 0.85;
        }
        if (uBiolum > 0.01) {
          float shoreRing = smoothstep(0.26, 0.02, abs(vTriLocalPos.y - 0.08)) * (wSand + wWater);
          float pulse = 0.55 + 0.45 * sin(uTime * 2.6 + vTriLocalPos.x * 5.0 + vTriLocalPos.z * 4.0);
          col += vec3(0.12, 0.86, 1.0) * shoreRing * pulse * uBiolum * 0.72;
        }
        diffuseColor.rgb = col;
        diffuseColor.a *= uMountainVis;`
      );
  };

  mat.transparent = false;
  return mat;
}

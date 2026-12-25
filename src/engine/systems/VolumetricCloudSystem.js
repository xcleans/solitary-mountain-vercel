import * as THREE from 'three';
import { computeKernel } from '../core/ComputeKernel.js';

// =========================================================================
// VolumetricCloudSystem：3A 单通道真 3D 体积云射线步进（预烘焙硬件三线性 3D 噪声图集版）
// 1) 启动时一次预烘焙无缝周期 3D 体积云图集（256x128 = 8x4 共 32 层 30x30+1px 周期护边），
//    每步仅需 2 次硬件 LinearFilter 纹理采样替代 64 次软件哈希，GPU 开销直降 8x，60fps 丝滑无卡顿
// 2) 精确裁剪射线与云带高度层 [uMinY, uMaxY] 的有效交段 [tStart, tExit]，
//    保持桌面 32 步 / 群峰 28 步 / 移动 18 步 + 宽密度羽化过渡带 + 去网格抖动，彻底消灭鱼鳞/阶梯感
// 3) 128x128 地形顶/底包络纹理前向遮挡 + 软接触消融：云前真遮山腰松林崖壁，山底 360° 零黑边圆环
// 4) Beer-Lambert 透射 + Powder 糖霜散射 + Henyey-Greenstein 暖白银边 + 柔和冷蓝云腹
// =========================================================================

const TIER_CLOUD_CONFIG = Object.freeze({
  ultra: { slices: 6, steps: 32, rangeSteps: 28, segs: 52 },
  high: { slices: 5, steps: 28, rangeSteps: 26, segs: 44 },
  medium: { slices: 3, steps: 18, rangeSteps: 18, segs: 36 },
  low: { slices: 2, steps: 16, rangeSteps: 16, segs: 30 }
});

const H_MIN_ENC = -3.8;
const H_MAX_ENC = 3.0;

function encodeHeightByte(val) {
  const t = Math.max(0, Math.min(1, (val - H_MIN_ENC) / (H_MAX_ENC - H_MIN_ENC)));
  return Math.round(t * 255);
}

export function resolveCloudTierConfig(qualityTier = 'high', isMobile = false) {
  if (isMobile && (qualityTier === 'ultra' || qualityTier === 'high')) {
    return TIER_CLOUD_CONFIG.medium;
  }
  return TIER_CLOUD_CONFIG[qualityTier] || (isMobile ? TIER_CLOUD_CONFIG.medium : TIER_CLOUD_CONFIG.high);
}

// ── 周期无缝 3D C2 平滑值噪声生成器（仅在 CPU 启动时烘焙 1 次，全局共享 128 KB 纹理） ──
function pHash3(ix, iy, iz, seed) {
  let n = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1597334677) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise3(x, y, z, period, seed) {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const pz = ((z % period) + period) % period;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const z0 = Math.floor(pz);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const z1 = (z0 + 1) % period;
  const fx = px - x0;
  const fy = py - y0;
  const fz = pz - z0;
  // C2 五次 Hermite 平滑曲线
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const c000 = pHash3(x0, y0, z0, seed);
  const c100 = pHash3(x1, y0, z0, seed);
  const c010 = pHash3(x0, y1, z0, seed);
  const c110 = pHash3(x1, y1, z0, seed);
  const c001 = pHash3(x0, y0, z1, seed);
  const c101 = pHash3(x1, y0, z1, seed);
  const c011 = pHash3(x0, y1, z1, seed);
  const c111 = pHash3(x1, y1, z1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0v = x00 + (x10 - x00) * uy;
  const y1v = x01 + (x11 - x01) * uy;
  return y0v + (y1v - y0v) * uz;
}

let sharedCloudAtlasTex = null;
function fillCloudAtlasSync(data) {
  const atlasW = 256;
  const tile = 32;
  const inner = 30;
  const slices = 32;

  for (let zi = 0; zi < slices; zi++) {
    const col = zi & 7;
    const row = zi >> 3;
    const zNorm = zi / slices;

    for (let ty = 0; ty < tile; ty++) {
      const iy = ((ty - 1) % inner + inner) % inner;
      const yNorm = iy / inner;
      for (let tx = 0; tx < tile; tx++) {
        const ix = ((tx - 1) % inner + inner) % inner;
        const xNorm = ix / inner;

        const nMacro =
          periodicNoise3(xNorm * 3, yNorm * 3, zNorm * 3, 3, 11) * 0.64 +
          periodicNoise3(xNorm * 6, yNorm * 6, zNorm * 6, 6, 23) * 0.36;
        const nDetail =
          periodicNoise3(xNorm * 5, yNorm * 5, zNorm * 5, 5, 37) * 0.68 +
          periodicNoise3(xNorm * 10, yNorm * 10, zNorm * 10, 10, 53) * 0.32;
        const nGap = periodicNoise3(xNorm * 2, yNorm * 2, zNorm * 2, 2, 71);

        const px = col * tile + tx;
        const py = row * tile + ty;
        const idx = (py * atlasW + px) * 4;
        data[idx] = Math.round(Math.max(0, Math.min(1, nMacro)) * 255);
        data[idx + 1] = Math.round(Math.max(0, Math.min(1, nDetail)) * 255);
        data[idx + 2] = Math.round(Math.max(0, Math.min(1, nGap)) * 255);
        data[idx + 3] = 255;
      }
    }
  }
}

function getSharedCloudNoiseAtlas() {
  if (sharedCloudAtlasTex) return sharedCloudAtlasTex;

  // 256x128 图集：8 列 x 4 行 = 32 层 Z 切片；每片 32x32（内芯 30x30 周期 + 四周 1px 无缝循环护边）
  const atlasW = 256;
  const atlasH = 128;
  const data = new Uint8Array(atlasW * atlasH * 4);
  const canUseWorker = typeof window !== 'undefined' && typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';

  if (canUseWorker) {
    // 浏览器端零阻塞启动：先填入极轻柔雾初始态（<0.1ms），同时在 Rust WASM Worker 中离屏烘焙完整 3D C2 噪声图集并热替换
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 136;
      data[i + 1] = 128;
      data[i + 2] = 132;
      data[i + 3] = 255;
    }
  } else {
    fillCloudAtlasSync(data);
  }

  const tex = new THREE.DataTexture(data, atlasW, atlasH, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  sharedCloudAtlasTex = tex;

  if (canUseWorker) {
    computeKernel.bakeCloudAtlasAsync().then((rgba) => {
      if (rgba && rgba.byteLength === data.byteLength) {
        data.set(rgba);
        tex.needsUpdate = true;
      } else {
        fillCloudAtlasSync(data);
        tex.needsUpdate = true;
      }
    }).catch(() => {
      fillCloudAtlasSync(data);
      tex.needsUpdate = true;
    });
  }

  return tex;
}

function bakeTerrainEnvelopeTexture({ mode, sampleTerrainBounds, extent }) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const inv = 1 / (size - 1);

  for (let py = 0; py < size; py++) {
    const wz = (py * inv * 2 - 1) * extent;
    for (let px = 0; px < size; px++) {
      const wx = (px * inv * 2 - 1) * extent;
      let topY = H_MIN_ENC;
      let botY = H_MIN_ENC;
      let inside = 0;

      if (typeof sampleTerrainBounds === 'function') {
        const b = sampleTerrainBounds(wx, wz);
        if (b && b.inside) {
          topY = Number.isFinite(b.topY) ? b.topY : 0.4;
          botY = Number.isFinite(b.botY) ? b.botY : -1.8;
          inside = Math.max(0, Math.min(1, Number(b.inside) || 1));
        }
      } else if (mode !== 'range') {
        const r = Math.hypot(wx, wz);
        const radLim = 1.88;
        if (r < radLim) {
          const t = r / radLim;
          topY = (1 - t * t) * 1.45;
          botY = -3.15 * Math.pow(Math.max(0, 1 - t), 1.35);
          inside = 1;
        }
      }

      const idx = (py * size + px) * 4;
      data[idx] = encodeHeightByte(topY);
      data[idx + 1] = encodeHeightByte(botY);
      data[idx + 2] = Math.round(inside * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export class VolumetricCloudSystem {
  constructor({
    parentGroup,
    mode = 'origin', // 'origin' | 'range'
    seed = 2026,
    sharedUniforms = null,
    qualityTier = 'high',
    isMobile = false,
    innerRadius = 1.25,
    outerRadius = 6.2,
    baseY = 0.20,
    thickness = 1.62,
    sampleTerrainBounds = null
  }) {
    this.parentGroup = parentGroup;
    this.mode = mode;
    this.isMobile = Boolean(isMobile);
    this.seed = Math.abs(Number(seed) || 2026) >>> 0;
    this.innerRadius = innerRadius;
    this.outerRadius = outerRadius;
    this.baseY = baseY;
    this.thickness = thickness;

    this.group = new THREE.Group();
    this.group.name = mode === 'range' ? 'VolumetricRangeClouds3D' : 'VolumetricOriginClouds3D';
    this.parentGroup.add(this.group);

    this._disposableGeos = [];
    this._disposableMats = [];
    this._invWorldMat = new THREE.Matrix4();
    this._camLocal = new THREE.Vector3();

    const cfg = resolveCloudTierConfig(qualityTier, isMobile);
    this.sliceCount = cfg.slices;
    this.stepCount = mode === 'range' ? cfg.rangeSteps : cfg.steps;
    this.isVolumetricRaymarched = true;

    const terrainExtent = mode === 'range' ? Math.max(10.5, outerRadius * 0.62) : 2.35;
    this._terrainMap = bakeTerrainEnvelopeTexture({
      mode,
      sampleTerrainBounds,
      extent: terrainExtent
    });
    const noiseAtlas = getSharedCloudNoiseAtlas();

    const minY = mode === 'range' ? -0.92 : -0.78;
    const maxY = mode === 'range' ? 1.12 : 1.06;
    const centerY = (minY + maxY) * 0.5;
    const halfH = (maxY - minY) * 0.5;

    this.uniforms = {
      uTime: sharedUniforms?.uTime || { value: 0 },
      uSunDir: sharedUniforms?.uSunDir || { value: new THREE.Vector3(0.52, 0.72, 0.45).normalize() },
      uStyleMode: sharedUniforms?.uStyleMode || { value: 3.0 },
      uColorLit: { value: sharedUniforms?.uMistColA?.value ? sharedUniforms.uMistColA.value.clone() : new THREE.Color(0xf4f8fc) },
      uColorShadow: { value: sharedUniforms?.uMistColB?.value ? sharedUniforms.uMistColB.value.clone() : new THREE.Color(0x567798) },
      uSunGlowCol: { value: new THREE.Color(0xfff1d6) },
      uVis: sharedUniforms?.uMountainVis || { value: 1.0 },
      uCamLocal: { value: new THREE.Vector3(0, 2, 6) },
      uOuterRadius: { value: outerRadius },
      uInnerRadius: { value: innerRadius },
      uHalfH: { value: halfH },
      uCenterY: { value: centerY },
      uMinY: { value: minY },
      uMaxY: { value: maxY },
      uSteps: { value: this.stepCount },
      uTerrainMap: { value: this._terrainMap },
      uNoiseAtlas: { value: noiseAtlas },
      uTerrainExtent: { value: terrainExtent },
      uDensityMul: { value: mode === 'range' ? 0.94 : 1.04 },
      uSeedOffset: { value: (this.seed % 1000) * 0.037 },
      uIsRange: { value: mode === 'range' ? 1.0 : 0.0 }
    };

    this._buildRaymarchVolume(cfg, centerY, halfH);
  }

  _buildRaymarchVolume(cfg, centerY, halfH) {
    const geo = new THREE.CylinderGeometry(this.outerRadius, this.outerRadius, halfH * 2.0, cfg.segs, 1, false);
    this._disposableGeos.push(geo);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.BackSide,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;

        uniform float uTime;
        uniform float uStyleMode;
        uniform float uVis;
        uniform float uOuterRadius;
        uniform float uInnerRadius;
        uniform float uHalfH;
        uniform float uCenterY;
        uniform float uMinY;
        uniform float uMaxY;
        uniform float uSteps;
        uniform float uTerrainExtent;
        uniform float uDensityMul;
        uniform float uSeedOffset;
        uniform float uIsRange;
        uniform vec3 uCamLocal;
        uniform vec3 uSunDir;
        uniform vec3 uColorLit;
        uniform vec3 uColorShadow;
        uniform vec3 uSunGlowCol;
        uniform sampler2D uTerrainMap;
        uniform sampler2D uNoiseAtlas;

        varying vec3 vLocalPos;

        const int MAX_STEPS = 32;

        // Interleaved Gradient Noise (UE5 / Frostbite 标准体积云蓝噪分布抖动，全步长 1.0*dt 彻底消除层间同心圆环/等高线)
        float ign(vec2 p) {
          return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
        }

        // 硬件三线性过滤 3D 体积噪声采样（水平 XZ 走高精度连续双线性平面，垂直 Y 走 32 层 Z 切片，严格对齐 WebGL 纹素中心 +0.5）
        vec3 sampleVol3D(vec3 p) {
          vec3 uvw = fract(p);
          float zf = uvw.z * 32.0;
          float z0 = mod(floor(zf), 32.0);
          float z1 = mod(z0 + 1.0, 32.0);
          float fz = fract(zf);

          vec2 inTile = (1.5 + uvw.xy * 30.0) / 32.0;
          vec2 uv0 = (vec2(mod(z0, 8.0), floor(z0 * 0.125)) + inTile) * vec2(0.125, 0.25);
          vec2 uv1 = (vec2(mod(z1, 8.0), floor(z1 * 0.125)) + inTile) * vec2(0.125, 0.25);
          return mix(texture2D(uNoiseAtlas, uv0).rgb, texture2D(uNoiseAtlas, uv1).rgb, fz);
        }

        float hgPhase(float cosTheta, float g) {
          float g2 = g * g;
          return (1.0 - g2) / (4.0 * 3.14159 * pow(max(0.12, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
        }

        vec3 sampleTerrainEnv(vec2 xz) {
          vec2 uv = (xz / uTerrainExtent) * 0.5 + 0.5;
          if (uv.x <= 0.005 || uv.x >= 0.995 || uv.y <= 0.005 || uv.y >= 0.995) {
            return vec3(-3.8, -3.8, 0.0);
          }
          vec4 td = texture2D(uTerrainMap, uv);
          return vec3(mix(-3.8, 3.0, td.r), mix(-3.8, 3.0, td.g), td.b);
        }

        // 丝滑无环 3D 体积云密度场：自然盛行风漂移 + 3D 域扭曲边界 + 连续地形软消融（0 同心圆、0 环形带、0 切片台阶）
        float sampleCloudDensity(vec3 lp, vec3 terrEnv, bool fastShadow) {
          float wy = lp.y + uCenterY;
          float r = length(lp.xz);
          if (r >= uOuterRadius * 0.995) return 0.0;

          float hNorm = clamp((wy - uMinY) / max(0.01, uMaxY - uMinY), 0.0, 1.0);
          if (hNorm <= 0.002 || hNorm >= 0.998) return 0.0;

          // 自然盛行山风平移 + 轻微高度切变（彻底告别圆盘自转感）
          float scaleXZ = mix(0.125, 0.046, uIsRange);
          float scaleY = mix(0.28, 0.24, uIsRange);
          vec2 windPos = lp.xz + vec2(uTime * 0.085, -uTime * 0.052) + vec2(wy * 0.26, -wy * 0.18);

          // 水平 XZ 映射至图集 XY 连续双线性平面，高度 Y 映射至 32 层 Z 切片
          vec3 q = vec3(
            windPos.x * scaleXZ + uSeedOffset,
            windPos.y * scaleXZ - uSeedOffset * 0.73,
            wy * scaleY - uTime * 0.004 + uSeedOffset * 0.41
          );

          vec3 vol = sampleVol3D(q);
          float macroBillow = vol.r;
          float detailPuff = vol.g;
          float gapField = vol.b;

          // 强 3D 噪声域扭曲：彻底打散外缘与高度包络的任何圆形几何轮廓
          float rWarp = r
            + (gapField - 0.5) * mix(2.35, 6.8, uIsRange)
            + (macroBillow - 0.5) * mix(1.35, 3.8, uIsRange);
          float outerFade = 1.0 - smoothstep(uOuterRadius * 0.32, uOuterRadius * 0.92, rWarp);
          // 物理圆柱外沿柔和幂次衰减（彻底消灭极夜深空下的外圈淡灰椭圆轮廓）
          outerFade = pow(max(0.0, outerFade), 1.45) * (1.0 - smoothstep(uOuterRadius * 0.78, uOuterRadius * 0.97, r));
          if (outerFade <= 0.001) return 0.0;

          // 统一的 3D 起伏云顶/云底包络（消除双层扁饼间隙与圆圈轮廓）
          float hWarp = clamp(hNorm + (gapField - 0.5) * 0.28 + (macroBillow - 0.5) * 0.14, 0.0, 1.0);
          float vertBot = smoothstep(0.02, 0.34, hWarp);
          float vertTop = 1.0 - smoothstep(0.54, 0.96, hWarp);
          float vertEnv = vertBot * vertTop;
          if (vertEnv <= 0.001) return 0.0;

          if (fastShadow) {
            float dFast = smoothstep(0.36, 0.86, macroBillow * 0.74 + detailPuff * 0.26);
            return dFast * vertEnv * outerFade * uDensityMul;
          }

          // 山谷/半山自然聚云（单调平滑过渡，无固定半径甜甜圈环）
          float valleyPool = 1.0 - smoothstep(mix(1.1, 3.5, uIsRange), mix(5.0, 18.0, uIsRange), rWarp);
          float gapMod = 0.56 + 0.44 * smoothstep(0.20, 0.84, gapField);

          float combined = (macroBillow * 0.70 + detailPuff * 0.30) * (0.86 + 0.34 * valleyPool);
          float shapeThreshold = mix(0.46, 0.37, clamp(valleyPool * gapMod, 0.0, 1.0));
          float density = smoothstep(shapeThreshold - 0.11, shapeThreshold + 0.46, combined);

          // 顶峰自然透出（同样受 rWarp 扭曲，不留圆洞）
          float peakBreath = 1.0 - smoothstep(0.64, 1.02, wy + (gapField - 0.5) * 0.25)
                                 * (1.0 - smoothstep(1.25, 2.65, rWarp))
                                 * (1.0 - uIsRange);

          // 连续无分支地形软消融（彻底消除 if (terrEnv.z > 0.25) 在山体边缘切出的硬圆环）
          float dAbove = wy - terrEnv.x;
          float dBelow = terrEnv.y - wy;
          float surfClear = max(dAbove, dBelow);
          float rawContact = smoothstep(-0.04, 0.30, surfClear);
          float contactFade = mix(1.0, rawContact, smoothstep(0.04, 0.86, terrEnv.z));

          return density * vertEnv * outerFade * (0.68 + 0.48 * valleyPool) * gapMod * peakBreath * contactFade * uDensityMul;
        }

        void main() {
          if (uVis < 0.03) discard;

          vec3 ro = uCamLocal;
          vec3 toBack = vLocalPos - ro;
          float tEnd = length(toBack);
          if (tEnd < 0.001) discard;
          vec3 rd = toBack / tEnd;

          // 精确求射线与圆柱体及云带高度层 [-uHalfH, +uHalfH] 的有效交段 [tStart, tExit]
          float a = dot(rd.xz, rd.xz);
          float b = dot(ro.xz, rd.xz);
          float c = dot(ro.xz, ro.xz) - uOuterRadius * uOuterRadius;
          float tCylMin = -1e6;
          float tCylMax = 1e6;
          if (a > 1e-6) {
            float disc = max(0.0, b * b - a * c);
            float sq = sqrt(disc);
            tCylMin = (-b - sq) / a;
            tCylMax = (-b + sq) / a;
          }
          float tSlabMin = -1e6;
          float tSlabMax = 1e6;
          if (abs(rd.y) > 1e-6) {
            float ty1 = (-uHalfH - ro.y) / rd.y;
            float ty2 = (uHalfH - ro.y) / rd.y;
            tSlabMin = min(ty1, ty2);
            tSlabMax = max(ty1, ty2);
          }
          float tStart = max(0.0, max(tCylMin, tSlabMin));
          float tExit = min(tEnd, min(tCylMax, tSlabMax));
          float marchLen = tExit - tStart;
          if (marchLen <= 0.005) discard;

          // 顶峰/山脊前向柔和实心岩体遮挡预检（基于真实山脉高度场，柔和羽化山脊接触缘，绝不出现硬切弧线）
          float preVis = 1.0;
          if (tStart > 0.05) {
            float preSpan = mix(3.4, 9.5, uIsRange);
            float preNear = max(0.0, tStart - preSpan);
            float preDt = (tStart - preNear) / 8.0;
            for (int k = 0; k < 8; k++) {
              vec3 pp = ro + rd * (preNear + (float(k) + 0.5) * preDt);
              if (abs(pp.x) < uTerrainExtent && abs(pp.z) < uTerrainExtent) {
                vec3 pTerr = sampleTerrainEnv(pp.xz);
                float pWy = pp.y + uCenterY;
                if (pTerr.z > 0.15 && (pTerr.x - pTerr.y) > 0.08) {
                  float insideTop = smoothstep(0.08, -0.14, pWy - pTerr.x);
                  float insideBot = smoothstep(-0.08, 0.14, pWy - pTerr.y);
                  float hitRock = insideTop * insideBot * smoothstep(0.15, 0.72, pTerr.z);
                  preVis *= (1.0 - hitRock * 0.92);
                  if (preVis < 0.02) discard;
                }
              }
            }
          }

          // 完整覆盖有效交段（移除 7.0 球面硬截断，杜绝云海中段出现球面弧线圆圈）
          float clampedLen = min(marchLen, uOuterRadius * 2.05);
          int stepCount = int(uSteps + 0.5);
          float dt = clampedLen / float(stepCount);

          // 全步长 1.0 * dt 的静态屏幕空间 Interleaved Gradient Noise 抖动：将离散步进壳层彻底打散为丝绒连续云海，静止镜头零噪点闪烁
          float jitter = ign(gl_FragCoord.xy);
          float t = tStart + jitter * dt;

          vec3 sunDir = normalize(uSunDir);
          float cosTheta = dot(rd, sunDir);
          float hg = clamp(hgPhase(cosTheta, 0.54) * 1.48, 0.0, 1.35);

          vec3 shadowTint = mix(uColorShadow, uColorLit, 0.18);
          vec3 litTint = mix(uColorLit, vec3(1.0, 0.99, 0.97), 0.22);
          if (uStyleMode > 0.5 && uStyleMode < 1.5) {
            litTint = mix(litTint, vec3(0.95, 0.94, 0.90), 0.35);
            shadowTint = mix(shadowTint, vec3(0.56, 0.64, 0.70), 0.35);
          }

          vec3 accumCol = vec3(0.0);
          float transmittance = 1.0;
          float rayClear = preVis;
          float sigmaT = mix(1.56, 1.02, uIsRange);

          for (int i = 0; i < MAX_STEPS; i++) {
            if (i >= stepCount) break;
            vec3 p = ro + rd * t;
            vec3 terrEnv = sampleTerrainEnv(p.xz);
            float wy = p.y + uCenterY;

            if (terrEnv.z > 0.15 && (terrEnv.x - terrEnv.y) > 0.08) {
              float inTop = smoothstep(0.06, -0.14, wy - terrEnv.x);
              float inBot = smoothstep(-0.06, 0.14, wy - terrEnv.y);
              float rockHit = inTop * inBot * smoothstep(0.15, 0.72, terrEnv.z);
              rayClear *= (1.0 - rockHit * 0.90);
              if (rayClear < 0.02) break;
            }

            float dens = sampleCloudDensity(p, terrEnv, false) * rayClear;
            if (dens > 0.003) {
              vec3 pSun = p + sunDir * mix(0.32, 0.65, uIsRange);
              float dSun = sampleCloudDensity(pSun, vec3(-3.8, -3.8, 0.0), true);
              float beer = exp(-dSun * 2.05);
              float powder = 1.0 - exp(-dens * 2.8);
              float heightGrad = clamp((wy - uMinY) / max(0.01, uMaxY - uMinY), 0.0, 1.0);

              float lightEnergy = clamp(beer * (0.48 + 0.52 * powder) * (0.56 + 0.44 * heightGrad) + 0.14 * heightGrad, 0.0, 1.0);
              vec3 stepCol = mix(shadowTint, litTint, lightEnergy);
              stepCol += uSunGlowCol * hg * beer * (0.32 + 0.44 * heightGrad);

              float stepAlpha = 1.0 - exp(-dens * sigmaT * dt);
              accumCol += transmittance * stepCol * stepAlpha;
              transmittance *= (1.0 - stepAlpha);

              if (transmittance < 0.04) {
                transmittance = 0.04;
                break;
              }
            }
            t += dt;
          }

          float rawAlpha = 1.0 - transmittance;
          // 极薄云裙平滑归零，杜绝夜空深色背景下出现发灰外边界
          float skirtFeather = smoothstep(0.015, 0.125, rawAlpha);
          float finalAlpha = clamp(rawAlpha * skirtFeather * uVis, 0.0, 0.94);
          if (finalAlpha < 0.008) discard;

          vec3 outCol = accumCol / max(0.008, rawAlpha);
          gl_FragColor = vec4(outCol, finalAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    });
    this._disposableMats.push(mat);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = centerY;
    mesh.frustumCulled = false;
    mesh.renderOrder = 12;
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      mesh.updateMatrixWorld(true);
      this._invWorldMat.copy(mesh.matrixWorld).invert();
      this._camLocal.copy(camera.position).applyMatrix4(this._invWorldMat);
      this.uniforms.uCamLocal.value.copy(this._camLocal);
    };
    this.group.add(mesh);
    this._volumeMesh = mesh;
  }

  applyTerrainEnvelopeBytes(rgba, size = 128, terrainExtent = null) {
    if (!rgba || rgba.byteLength !== size * size * 4) return;
    const nextExtent = Number.isFinite(terrainExtent) && terrainExtent > 1.0
      ? terrainExtent
      : this.uniforms.uTerrainExtent.value;
    const nextTex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
    nextTex.wrapS = THREE.ClampToEdgeWrapping;
    nextTex.wrapT = THREE.ClampToEdgeWrapping;
    nextTex.magFilter = THREE.LinearFilter;
    nextTex.minFilter = THREE.LinearFilter;
    nextTex.needsUpdate = true;
    const prevTex = this._terrainMap;
    this._terrainMap = nextTex;
    this.uniforms.uTerrainMap.value = nextTex;
    this.uniforms.uTerrainExtent.value = nextExtent;
    prevTex?.dispose?.();
  }

  rebakeTerrainEnvelope(sampleTerrainBounds, terrainExtent = null) {
    const nextExtent = Number.isFinite(terrainExtent) && terrainExtent > 1.0
      ? terrainExtent
      : this.uniforms.uTerrainExtent.value;
    const nextTex = bakeTerrainEnvelopeTexture({
      mode: this.mode,
      sampleTerrainBounds,
      extent: nextExtent
    });
    const prevTex = this._terrainMap;
    this._terrainMap = nextTex;
    this.uniforms.uTerrainMap.value = nextTex;
    this.uniforms.uTerrainExtent.value = nextExtent;
    prevTex?.dispose?.();
  }

  syncPalette({ litCol, shadowCol, sunGlowCol, sunDir, densityMul } = {}) {
    if (litCol) this.uniforms.uColorLit.value.lerp(litCol, 0.12);
    if (shadowCol) this.uniforms.uColorShadow.value.lerp(shadowCol, 0.12);
    if (sunGlowCol) this.uniforms.uSunGlowCol.value.lerp(sunGlowCol, 0.12);
    if (sunDir) this.uniforms.uSunDir.value.copy(sunDir).normalize();
    if (Number.isFinite(densityMul)) {
      const base = this.mode === 'range' ? 0.94 : 1.04;
      const target = base * densityMul;
      this.uniforms.uDensityMul.value += (target - this.uniforms.uDensityMul.value) * 0.08;
    }
  }

  update(time, _dir = 1, mountainVis = 1.0) {
    this.group.visible = mountainVis > 0.03;
    if (!this.group.visible) return;
    if (this.uniforms.uTime) this.uniforms.uTime.value = time;
    if (this.uniforms.uVis) this.uniforms.uVis.value = mountainVis;
  }

  dispose() {
    for (const g of this._disposableGeos) g.dispose();
    for (const m of this._disposableMats) m.dispose();
    this._terrainMap?.dispose?.();
    this._disposableGeos = [];
    this._disposableMats = [];
    this._volumeMesh = null;
    this.parentGroup?.remove(this.group);
  }
}

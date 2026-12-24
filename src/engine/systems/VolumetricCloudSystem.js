import * as THREE from 'three';

// =========================================================================
// VolumetricCloudSystem：真 3D 体积云单通道射线步进渲染（Single-Pass 3D Raymarching）
// 1) 精确限制射线步进区间至云带高度 [uMinY, uMaxY] 与圆柱体的真实交段 [tStart, tExit]，
//    有效步数提升至桌面 32~36 步 / 群峰 28~32 步 / 移动端 18 步，满足奈奎斯特采样彻底消灭阶梯鳞片感
// 2) C2 连续五次插值 3D 平滑噪声 + 柔和低频积云团 + 宽密度过渡带 + 非网格柔噪抖动，画面绵密丝滑
// 3) 128x128 地形顶/底包络纹理前向遮挡 + 软接触消融：云前真遮山腰松林崖壁，云后绝不穿帮覆盖主峰
// 4) Beer-Lambert + Powder 糖霜散射 + Henyey-Greenstein 暖白银边 + 柔和冷蓝云腹
// =========================================================================

const TIER_CLOUD_CONFIG = Object.freeze({
  ultra: { slices: 6, steps: 36, rangeSteps: 32, segs: 52 },
  high: { slices: 5, steps: 32, rangeSteps: 28, segs: 44 },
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
      } else {
        const r = Math.hypot(wx, wz);
        const radLim = mode === 'range' ? 6.5 : 1.88;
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
    // 主山与群峰模式均保证充足步数（桌面 32 / 群峰 28 / 移动 18），彻底杜绝欠采样鳞片感
    this.stepCount = mode === 'range' ? cfg.rangeSteps : cfg.steps;
    this.isVolumetricRaymarched = true;

    const terrainExtent = mode === 'range' ? Math.max(10.5, outerRadius * 0.62) : 2.35;
    this._terrainMap = bakeTerrainEnvelopeTexture({
      mode,
      sampleTerrainBounds,
      extent: terrainExtent
    });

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
      uTerrainExtent: { value: terrainExtent },
      uDensityMul: { value: mode === 'range' ? 0.92 : 1.04 },
      uSeedOffset: { value: (this.seed % 1000) * 0.041 },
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

        varying vec3 vLocalPos;

        const int MAX_STEPS = 36;

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        // 无规则高熵屏幕白噪抖动（彻底替代规则斜线 IGN 网格，杜绝斜向鱼鳞纹）
        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        // C2 连续五次 Hermite 插值 3D 噪声，彻底消灭晶格棱脊与鳞片感
        float vnoise3(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
          float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
          float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
          float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
          float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
          float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
          float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
          float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
          float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
          float nx00 = mix(n000, n100, f.x);
          float nx10 = mix(n010, n110, f.x);
          float nx01 = mix(n001, n101, f.x);
          float nx11 = mix(n011, n111, f.x);
          float nxy0 = mix(nx00, nx10, f.y);
          float nxy1 = mix(nx01, nx11, f.y);
          return mix(nxy0, nxy1, f.z);
        }

        // 柔和低频 2-3 八度绵密云场（去除过高频率混叠源）
        float fbmSmooth(vec3 p) {
          float v = 0.56 * vnoise3(p);
          p = p * 1.92 + vec3(1.7, 3.1, 2.3);
          v += 0.30 * vnoise3(p);
          p = p * 1.88 + vec3(2.9, 1.3, 4.1);
          v += 0.14 * vnoise3(p);
          return v;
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
          float topY = mix(-3.8, 3.0, td.r);
          float botY = mix(-3.8, 3.0, td.g);
          return vec3(topY, botY, td.b);
        }

        // 丝滑绵密 3D 体积云密度场：宽密度羽化过渡 + 绕山自然疏密云隙
        float sampleCloudDensity(vec3 lp, vec3 terrEnv) {
          float wy = lp.y + uCenterY;
          float r = length(lp.xz);
          float ang = atan(lp.z, lp.x);

          float outerFade = 1.0 - smoothstep(uOuterRadius * 0.42, uOuterRadius * 0.95, r);
          if (outerFade <= 0.001) return 0.0;

          float hNorm = clamp((wy - uMinY) / max(0.01, uMaxY - uMinY), 0.0, 1.0);
          float vertBot = smoothstep(0.0, 0.30, hNorm);
          float vertTop = 1.0 - smoothstep(0.56, 0.99, hNorm);
          float vertEnv = vertBot * vertTop;
          if (vertEnv <= 0.001) return 0.0;

          float swirlAng = uTime * 0.032 * (1.0 - 0.35 * uIsRange);
          float cs = cos(swirlAng), sn = sin(swirlAng);
          vec2 rotXZ = mat2(cs, -sn, sn, cs) * lp.xz;
          float scaleXZ = mix(0.52, 0.19, uIsRange);
          float scaleY = mix(1.08, 0.92, uIsRange);

          vec3 q = vec3(
            rotXZ.x * scaleXZ + uTime * 0.026 + uSeedOffset,
            wy * scaleY - uTime * 0.010,
            rotXZ.y * scaleXZ - uTime * 0.018 + uSeedOffset * 0.7
          );

          // 柔和低频宏观积云 + 温和次级蓬松扰动（频率压至 1.05，彻底杜绝欠采样鳞片）
          float macroBillow = fbmSmooth(q * 0.68);
          float detailPuff = vnoise3(q * 1.05 + vec3(macroBillow * 0.85, -macroBillow * 0.45, macroBillow * 0.65));

          float beltWave = sin(ang * 2.0 - uTime * 0.08 + uSeedOffset * 3.0) * 0.22
                         + cos(ang * 3.0 + uTime * 0.05) * 0.12;
          float waistBand = exp(-pow((wy - (0.26 + beltWave)) / 0.48, 2.0));
          float rootBed = exp(-pow((wy + 0.34) / 0.40, 2.0));

          float ringHug = mix(
            exp(-pow((r - 2.10) / 1.75, 2.0)) * 0.92 + exp(-pow(r / 1.65, 2.0)) * rootBed * 0.52,
            exp(-pow((r - 5.4) / 6.8, 2.0)) * 0.85 + 0.36,
            uIsRange
          );

          // 疏密自然开合的绕山云带，使半山松林崖壁在云中若隐若现
          float gapMod = 0.64 + 0.36 * sin(ang * 2.0 + r * 0.36 - uTime * 0.06 + macroBillow * 2.8);

          float combined = (macroBillow * 0.66 + detailPuff * 0.34) * (0.74 + 0.44 * waistBand + 0.32 * rootBed);
          float shapeThreshold = mix(0.45, 0.37, clamp(ringHug * gapMod, 0.0, 1.0));
          // 宽密度过渡带（0.54 宽）+ 平滑幂次，塑造绵密如真云的体积边缘
          float density = smoothstep(shapeThreshold - 0.08, shapeThreshold + 0.46, combined);

          float peakBreath = 1.0 - smoothstep(0.66, 1.02, wy) * (1.0 - smoothstep(1.35, 2.55, r)) * (1.0 - uIsRange);

          float contactFade = 1.0;
          if (terrEnv.z > 0.25) {
            float dAbove = wy - terrEnv.x;
            float dBelow = terrEnv.y - wy;
            float surfClear = max(dAbove, dBelow);
            contactFade = smoothstep(-0.02, 0.20, surfClear);
          }

          return density * vertEnv * outerFade * (0.56 + 0.72 * ringHug) * gapMod * peakBreath * contactFade * uDensityMul;
        }

        void main() {
          if (uVis < 0.03) discard;

          vec3 ro = uCamLocal;
          vec3 toBack = vLocalPos - ro;
          float tEnd = length(toBack);
          if (tEnd < 0.001) discard;
          vec3 rd = toBack / tEnd;

          // 精确求射线与圆柱体及云带高度层 [-uHalfH, +uHalfH] 的进入点 tStart 与退出点 tExit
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

          // 顶峰/山底前向地形遮挡预检
          if (tStart > 0.05) {
            float preNear = max(0.0, tStart - 3.6);
            float preDt = (tStart - preNear) / 8.0;
            for (int k = 0; k < 8; k++) {
              vec3 pp = ro + rd * (preNear + (float(k) + 0.5) * preDt);
              if (length(pp.xz) < uTerrainExtent) {
                vec3 pTerr = sampleTerrainEnv(pp.xz);
                float pWy = pp.y + uCenterY;
                if (pTerr.z > 0.45 && pWy < pTerr.x - 0.02 && pWy > pTerr.y + 0.02) {
                  discard;
                }
              }
            }
          }

          float clampedLen = min(marchLen, mix(7.2, 16.5, uIsRange));
          int stepCount = int(uSteps + 0.5);
          float dt = clampedLen / float(stepCount);

          // 轻量去网格化白噪抖动（幅度 0.45 * dt），柔化步进边界且无斜向鱼鳞纹
          float jitter = hash12(gl_FragCoord.xy + vec2(fract(uTime * 0.07) * 31.7, fract(uTime * 0.11) * 19.3));
          float t = tStart + (jitter - 0.15) * 0.45 * dt;

          vec3 sunDir = normalize(uSunDir);
          float cosTheta = dot(rd, sunDir);
          float hg = clamp(hgPhase(cosTheta, 0.50) * 1.25, 0.0, 1.15);

          vec3 shadowTint = mix(uColorShadow, uColorLit, 0.28);
          vec3 litTint = mix(uColorLit, vec3(1.0, 0.99, 0.97), 0.30);
          if (uStyleMode > 0.5 && uStyleMode < 1.5) {
            litTint = mix(litTint, vec3(0.95, 0.94, 0.90), 0.35);
            shadowTint = mix(shadowTint, vec3(0.56, 0.64, 0.70), 0.35);
          }

          vec3 accumCol = vec3(0.0);
          float transmittance = 1.0;
          float sigmaT = mix(1.75, 1.12, uIsRange);

          for (int i = 0; i < MAX_STEPS; i++) {
            if (i >= stepCount) break;
            vec3 p = ro + rd * t;
            vec3 terrEnv = sampleTerrainEnv(p.xz);
            float wy = p.y + uCenterY;

            if (terrEnv.z > 0.45 && wy < terrEnv.x - 0.02 && wy > terrEnv.y + 0.02) {
              break;
            }

            float dens = sampleCloudDensity(p, terrEnv);
            if (dens > 0.003) {
              vec3 pSun = p + sunDir * mix(0.32, 0.65, uIsRange);
              float dSun = sampleCloudDensity(pSun, sampleTerrainEnv(pSun.xz));
              float beer = exp(-dSun * 2.15);
              float powder = 1.0 - exp(-dens * 3.1);
              float heightGrad = clamp((wy - uMinY) / max(0.01, uMaxY - uMinY), 0.0, 1.0);

              float lightEnergy = clamp(beer * (0.50 + 0.50 * powder) * (0.58 + 0.42 * heightGrad) + 0.16 * heightGrad, 0.0, 1.0);
              vec3 stepCol = mix(shadowTint, litTint, lightEnergy);
              stepCol += uSunGlowCol * hg * beer * (0.24 + 0.38 * heightGrad);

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

          float finalAlpha = clamp((1.0 - transmittance) * uVis, 0.0, 0.94);
          if (finalAlpha < 0.008) discard;

          vec3 outCol = accumCol / max(0.008, 1.0 - transmittance);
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

  syncPalette({ litCol, shadowCol, sunGlowCol, sunDir } = {}) {
    if (litCol) this.uniforms.uColorLit.value.lerp(litCol, 0.12);
    if (shadowCol) this.uniforms.uColorShadow.value.lerp(shadowCol, 0.12);
    if (sunGlowCol) this.uniforms.uSunGlowCol.value.lerp(sunGlowCol, 0.12);
    if (sunDir) this.uniforms.uSunDir.value.copy(sunDir).normalize();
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

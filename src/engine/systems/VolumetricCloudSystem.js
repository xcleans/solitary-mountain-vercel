import * as THREE from 'three';

// =========================================================================
// VolumetricCloudSystem：真 3D 体积云单通道射线步进渲染（Single-Pass 3D Raymarching）
// 1) 彻底废除水平 RingGeometry 切片与平面纸片：仅 1 个 3D 圆柱体积容器（BackSide，1 DrawCall）
//    从俯视 / 平视 / 仰视 360° 任意角度观察均无千层饼、无纸片、无内圆黑边
// 2) 烘焙 128x128 地形顶/底包络纹理（uTerrainMap），步进遇山体自动软接触消融并终止射线：
//    云前真遮山腰松林与崖壁（云核累计不透明度 0.85~0.95），云后绝不穿帮覆盖主峰
// 3) 3D 连续 Worley/Perlin 积云密度场 + 绕山自然疏密云带（山在云中若隐若现、主峰破云而出）
// 4) 3A 体积光照：Beer-Lambert 透射 + Powder 糖霜散射 + Henyey-Greenstein 银边 + 冷蓝云腹
// =========================================================================

const TIER_CLOUD_CONFIG = Object.freeze({
  ultra: { slices: 6, steps: 20, segs: 52 },
  high: { slices: 5, steps: 16, segs: 44 },
  medium: { slices: 3, steps: 12, segs: 36 },
  low: { slices: 2, steps: 10, segs: 30 }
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
        // 默认解析浮山包络（用于无回调的独立单测与回退）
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
    // 群峰大视野云海单步尺度更大，适当收敛步数确保 60fps 丝滑无掉帧
    this.stepCount = mode === 'range' ? Math.max(10, Math.round(cfg.steps * 0.72)) : cfg.steps;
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
      uColorShadow: { value: sharedUniforms?.uMistColB?.value ? sharedUniforms.uMistColB.value.clone() : new THREE.Color(0x527292) },
      uSunGlowCol: { value: new THREE.Color(0xfff1d4) },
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
      uDensityMul: { value: mode === 'range' ? 0.94 : 1.08 },
      uSeedOffset: { value: (this.seed % 1000) * 0.041 },
      uIsRange: { value: mode === 'range' ? 1.0 : 0.0 }
    };

    this._buildRaymarchVolume(cfg, centerY, halfH);
  }

  _buildRaymarchVolume(cfg, centerY, halfH) {
    // 单一闭合 3D 圆柱体积容器（无任何内圆洞、无切片、无纸片），BackSide 确保镜头拉近进入云海内部仍完整渲染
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

        const int MAX_STEPS = 24;

        // 紧凑高质量 3D 连续值噪声 + 3D 蓬松积云团（非 2D 拉伸，俯/平/仰视 360° 真立体）
        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float vnoise3(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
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

        float fbm3(vec3 p) {
          float v = 0.0;
          float a = 0.54;
          for (int i = 0; i < 3; i++) {
            v += a * vnoise3(p);
            p = p * 2.04 + vec3(1.7, 3.1, 2.3);
            a *= 0.48;
          }
          return v;
        }

        // 简化 Henyey-Greenstein 前向散射相函数（云顶与边缘暖亮银边）
        float hgPhase(float cosTheta, float g) {
          float g2 = g * g;
          return (1.0 - g2) / (4.0 * 3.14159 * pow(max(0.10, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
        }

        // 采样地形包络（返回 topY, botY, insideFootprint）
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

        // 3D 连续体积云密度场：三层自然结构（山根翻涌云床 + 半山腰环绕云带 + 峰肩飘云）+ 疏密空隙窗口
        float sampleCloudDensity(vec3 lp, vec3 terrEnv) {
          float wy = lp.y + uCenterY;
          float r = length(lp.xz);
          float ang = atan(lp.z, lp.x);

          // 外径与上下边界严格柔和归零，绝不触碰圆柱容器边界产生硬边或圆环
          float outerFade = 1.0 - smoothstep(uOuterRadius * 0.44, uOuterRadius * 0.95, r);
          if (outerFade <= 0.001) return 0.0;

          float hNorm = clamp((wy - uMinY) / max(0.01, uMaxY - uMinY), 0.0, 1.0);
          float vertBot = smoothstep(0.0, 0.28, hNorm);
          float vertTop = 1.0 - smoothstep(0.60, 0.99, hNorm);
          float vertEnv = vertBot * vertTop;
          if (vertEnv <= 0.001) return 0.0;

          // 绕山缓缓流转的 3D 坐标（山腰附近略微爬升隆起，形成“穿谷绕峰”的立体云浪）
          float swirlAng = uTime * 0.038 * (1.0 - 0.35 * uIsRange);
          float cs = cos(swirlAng), sn = sin(swirlAng);
          vec2 rotXZ = mat2(cs, -sn, sn, cs) * lp.xz;
          float scaleXZ = mix(0.62, 0.24, uIsRange);
          float scaleY = mix(1.38, 1.15, uIsRange);

          // 随风缓慢翻滚流动的 3D 体积采样点
          vec3 q = vec3(
            rotXZ.x * scaleXZ + uTime * 0.032 + uSeedOffset,
            wy * scaleY - uTime * 0.012,
            rotXZ.y * scaleXZ - uTime * 0.022 + uSeedOffset * 0.7
          );

          // 大尺度疏密云带与自然云隙（让山腰松林与崖壁在云海中若隐若现，而非死白一团）
          float macroBillow = fbm3(q * 0.85);
          float detailPuff = fbm3(q * 1.95 + vec3(macroBillow * 1.15, -macroBillow * 0.65, macroBillow * 0.85));

          // 环绕山腰的 2~3 条厚重立体云带 + 窗口留白（腰带高度随方位角自然起伏）
          float beltWave = sin(ang * 2.0 - uTime * 0.09 + uSeedOffset * 3.0) * 0.22
                         + cos(ang * 3.0 + uTime * 0.06) * 0.14;
          float waistBand = exp(-pow((wy - (0.28 + beltWave)) / 0.44, 2.0));
          float rootBed = exp(-pow((wy + 0.32) / 0.36, 2.0));

          // 距离山腰环带的聚集增益（主山 r ≈ 1.15~3.2 最为厚实蓬松，山顶高处收束稀疏让主峰破云而出）
          float ringHug = mix(
            exp(-pow((r - 2.05) / 1.65, 2.0)) * 0.92 + exp(-pow(r / 1.55, 2.0)) * rootBed * 0.55,
            exp(-pow((r - 5.2) / 6.5, 2.0)) * 0.85 + 0.35,
            uIsRange
          );

          // 云带疏密窗口：沿绕山方向形成自然开合的“云门”，确保半山景色半遮半现
          float gapMod = 0.62 + 0.38 * sin(ang * 2.0 + r * 0.42 - uTime * 0.07 + macroBillow * 3.4);

          float combined = (macroBillow * 0.60 + detailPuff * 0.44) * (0.72 + 0.48 * waistBand + 0.35 * rootBed);
          float shapeThreshold = mix(0.46, 0.38, clamp(ringHug * gapMod, 0.0, 1.0));
          float density = smoothstep(shapeThreshold, shapeThreshold + 0.34, combined);

          // 高处（峰肩 y > 0.72）仅保留轻盈飘散的云顶，绝不糊住主峰和古亭
          float peakBreath = 1.0 - smoothstep(0.68, 1.02, wy) * (1.0 - smoothstep(1.35, 2.55, r)) * (1.0 - uIsRange);

          // 贴山软接触消融：靠近山体表面 0.16 范围内柔和羽化，杜绝任何硬直线切边
          float contactFade = 1.0;
          if (terrEnv.z > 0.25) {
            float dAbove = wy - terrEnv.x;
            float dBelow = terrEnv.y - wy;
            float surfClear = max(dAbove, dBelow);
            contactFade = smoothstep(-0.02, 0.16, surfClear);
          }

          return density * vertEnv * outerFade * (0.55 + 0.75 * ringHug) * gapMod * peakBreath * contactFade * uDensityMul;
        }

        void main() {
          if (uVis < 0.03) discard;

          vec3 ro = uCamLocal;
          vec3 toBack = vLocalPos - ro;
          float tEnd = length(toBack);
          if (tEnd < 0.001) discard;
          vec3 rd = toBack / tEnd;

          // 与 3D 圆柱体积容器求精确进入点 tStart（支持镜头在外部或深入云海内部 360° 无缝漫游）
          float a = dot(rd.xz, rd.xz);
          float b = dot(ro.xz, rd.xz);
          float c = dot(ro.xz, ro.xz) - uOuterRadius * uOuterRadius;
          float tCylMin = -1e6;
          if (a > 1e-6) {
            float disc = max(0.0, b * b - a * c);
            tCylMin = (-b - sqrt(disc)) / a;
          }
          float tSlabMin = -1e6;
          if (abs(rd.y) > 1e-6) {
            float ty1 = (-uHalfH - ro.y) / rd.y;
            float ty2 = (uHalfH - ro.y) / rd.y;
            tSlabMin = min(ty1, ty2);
          }
          float tStart = max(0.0, max(tCylMin, tSlabMin));
          float marchLen = tEnd - tStart;
          if (marchLen <= 0.005) discard;

          // 顶峰/山底前向地形遮挡预检：若射线进入云层前已撞上高出云顶的主峰或低于云底的悬岩底锥，直接丢弃避免云层透穿前景山体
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

          // 限制单条射线步长上限以保证平视大掠射角时同样清晰锐利
          float clampedLen = min(marchLen, mix(8.6, 22.0, uIsRange));
          int stepCount = int(uSteps + 0.5);
          float dt = clampedLen / float(stepCount);

          // Interleaved Gradient Noise 抖动起始步进位置，彻底消灭分层条带感
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float t = tStart + ign * dt;

          vec3 sunDir = normalize(uSunDir);
          float cosTheta = dot(rd, sunDir);
          float hg = clamp(hgPhase(cosTheta, 0.54) * 1.45, 0.0, 1.35);

          // 柔和冷蓝阴影基调（绝不使用死黑，仰视云底呈清透银灰蓝雾）
          vec3 shadowTint = mix(uColorShadow, uColorLit, 0.24);
          vec3 litTint = mix(uColorLit, vec3(1.0, 0.99, 0.97), 0.30);
          if (uStyleMode > 0.5 && uStyleMode < 1.5) {
            // 水墨留白云海
            litTint = mix(litTint, vec3(0.95, 0.94, 0.90), 0.35);
            shadowTint = mix(shadowTint, vec3(0.54, 0.62, 0.68), 0.35);
          }

          vec3 accumCol = vec3(0.0);
          float transmittance = 1.0;
          float sigmaT = mix(2.35, 1.45, uIsRange);

          for (int i = 0; i < MAX_STEPS; i++) {
            if (i >= stepCount) break;
            vec3 p = ro + rd * t;
            vec3 terrEnv = sampleTerrainEnv(p.xz);
            float wy = p.y + uCenterY;

            // 真实山体深度遮挡：射线撞入山体实心包络立即终止，山前厚云真遮山，山后云绝不覆盖前景山体
            if (terrEnv.z > 0.45 && wy < terrEnv.x - 0.02 && wy > terrEnv.y + 0.02) {
              break;
            }

            float dens = sampleCloudDensity(p, terrEnv);
            if (dens > 0.004) {
              // 单步向阳透射采样（Beer-Lambert + Powder 糖霜边缘提亮）
              vec3 pSun = p + sunDir * mix(0.28, 0.55, uIsRange);
              float dSun = sampleCloudDensity(pSun, sampleTerrainEnv(pSun.xz));
              float beer = exp(-dSun * 2.55);
              float powder = 1.0 - exp(-dens * 3.6);
              float heightGrad = clamp((wy - uMinY) / max(0.01, uMaxY - uMinY), 0.0, 1.0);

              // 云顶暖白银边 + 云腹厚重冷蓝灰立体明暗
              float lightEnergy = clamp(beer * (0.48 + 0.52 * powder) * (0.58 + 0.42 * heightGrad) + 0.14 * heightGrad, 0.0, 1.0);
              vec3 stepCol = mix(shadowTint, litTint, lightEnergy);
              stepCol += uSunGlowCol * hg * beer * (0.28 + 0.42 * heightGrad);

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

          float finalAlpha = clamp((1.0 - transmittance) * uVis, 0.0, 0.95);
          if (finalAlpha < 0.008) discard;

          // 反预乘还原直通颜色输出给常规 Alpha Blending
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

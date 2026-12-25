import * as THREE from 'three';
import { bvToKelvin, parseFstarBuffer } from '../cosmos/fstarCodec.js';
import { disposeObject } from '../dispose.js';

const DEG2RAD = Math.PI / 180;
const SKY_RADIUS = 6800.0;

// 精确 IAU J2000 北银极方向向量（用于将银河暗尘带严格对齐真实银河盘）
const NGP_RA = 192.85948 * DEG2RAD;
const NGP_DEC = 27.12825 * DEG2RAD;
const GALACTIC_NORTH = new THREE.Vector3(
  Math.cos(NGP_DEC) * Math.cos(NGP_RA),
  Math.sin(NGP_DEC),
  -Math.cos(NGP_DEC) * Math.sin(NGP_RA)
).normalize();

// 指向银心（人马座 l=0, b=0: RA=266.405°, Dec=-28.936°）
const GC_RA = 266.405 * DEG2RAD;
const GC_DEC = -28.936 * DEG2RAD;
const GALACTIC_CENTER = new THREE.Vector3(
  Math.cos(GC_DEC) * Math.cos(GC_RA),
  Math.sin(GC_DEC),
  -Math.cos(GC_DEC) * Math.sin(GC_RA)
).normalize();

const GALACTIC_EAST = new THREE.Vector3().crossVectors(GALACTIC_NORTH, GALACTIC_CENTER).normalize();

// 共享位置映射（保证恒星与星座/星官连线在 3D 视差缩放时严丝合缝）
const PARALLAX_GLSL = `
vec3 mapStarPosition(vec3 realPc, float parallaxBlend, float logDomainScale) {
  float distPc = max(0.5, length(realPc));
  vec3 dir = realPc / distPc;
  // 远景天穹距离（近山/观星视角）vs 真实 3D 视差空间距离（缩小山体进入星海时近邻恒星跃入前景）
  float parallaxDist = (20.0 + pow(distPc, 0.76) * 16.5) * logDomainScale;
  float r = mix(6800.0, clamp(parallaxDist, 18.0, 12000.0), parallaxBlend);
  return dir * r;
}
`;

// 真实 B-V 色指数 -> 物理黑体光谱色
const BLACKBODY_GLSL = `
vec3 bvToBlackbody(float bv) {
  float c = clamp(bv, -0.35, 1.95);
  vec3 colO = vec3(0.60, 0.74, 1.00); // O/B 蓝白 (>15000K)
  vec3 colA = vec3(0.80, 0.88, 1.00); // A 冰白 (~9500K)
  vec3 colF = vec3(0.97, 0.97, 1.00); // F 纯白 (~6800K)
  vec3 colG = vec3(1.00, 0.94, 0.84); // G 暖白 (~5600K)
  vec3 colK = vec3(1.00, 0.80, 0.56); // K 琥珀 (~4200K)
  vec3 colM = vec3(1.00, 0.58, 0.34); // M 红橙 (~3000K)
  if (c < 0.0) return mix(colO, colA, (c + 0.35) / 0.35);
  if (c < 0.35) return mix(colA, colF, c / 0.35);
  if (c < 0.70) return mix(colF, colG, (c - 0.35) / 0.35);
  if (c < 1.20) return mix(colG, colK, (c - 0.70) / 0.50);
  return mix(colK, colM, (c - 1.20) / 0.75);
}
`;

const STAR_VERT_GLSL = `
attribute float aMag;
attribute float aBv;
attribute float aSeed;

uniform float uTime;
uniform float uPixelRatio;
uniform float uFovScale;
uniform float uParallaxBlend;
uniform float uLogDomainScale;
uniform float uTwinkleStrength;
uniform float uPointScale;
uniform float uMinMagBoost;

varying vec3 vColor;
varying float vBrightness;
varying float vSpike;
varying float vTwinkle;
varying float vMag;

${PARALLAX_GLSL}
${BLACKBODY_GLSL}

void main() {
  vec3 mappedPos = mapStarPosition(position, uParallaxBlend, uLogDomainScale);
  vec4 mvPos = modelViewMatrix * vec4(mappedPos, 1.0);
  gl_Position = projectionMatrix * mvPos;

  // 真实视星等光度映射（每差 1 等亮度差 2.512x，压缩至 HDR 观感曲线）
  float flux = pow(10.0, -0.34 * (aMag - 1.2));
  float bright = clamp(flux * uMinMagBoost, 0.06, 2.8);

  // 物理大气闪烁（近山/仰望天穹时微弱呼吸闪烁，拉远至深空时平滑归零）
  float tw1 = sin(uTime * (2.1 + fract(aSeed * 13.7) * 2.4) + aSeed * 62.83);
  float tw2 = sin(uTime * (3.7 + fract(aSeed * 29.1) * 3.1) + aSeed * 119.4);
  float twWave = 0.5 * (tw1 + tw2);
  // 亮星闪烁更克制，贴近地平线闪烁略强
  float horizonFactor = 1.0 + (1.0 - abs(normalize(position).y)) * 0.45;
  float twAmp = uTwinkleStrength * horizonFactor * mix(0.22, 0.09, clamp((1.5 - aMag) * 0.4, 0.0, 1.0));
  vTwinkle = 1.0 + twWave * twAmp;

  // 暗星针尖亚像素锐度；仅一等亮星 (mag < 1.5) 放大画布以绘制克制艾里斑与微弱十字衍射芒
  float spikeFactor = smoothstep(1.55, -1.25, aMag);
  vSpike = spikeFactor;
  vMag = aMag;
  vColor = bvToBlackbody(aBv);
  vBrightness = bright;

  float baseSize = mix(1.45, 5.2, smoothstep(8.5, -0.8, aMag));
  float spikePad = spikeFactor * 16.0;
  float sizePx = (baseSize + spikePad) * uPixelRatio * uFovScale * uPointScale;
  // 3D 视差近邻星微微增大
  float distFactor = mix(1.0, clamp(260.0 / max(24.0, -mvPos.z), 0.72, 2.4), uParallaxBlend);
  gl_PointSize = clamp(sizePx * distFactor, 1.0, 44.0 * uPixelRatio);
}
`;

const STAR_FRAG_GLSL = `
uniform float uOpacity;

varying vec3 vColor;
varying float vBrightness;
varying float vSpike;
varying float vTwinkle;
varying float vMag;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float r = length(uv);
  if (r > 0.5) discard;

  // 1) 暗星极锐针尖核心；亮星中心白炽过曝 + 外晕柔和黑体色温
  float coreSharpness = mix(24.0, 72.0, vSpike);
  float core = exp(-r * r * coreSharpness);
  float halo = exp(-r * r * mix(10.5, 16.0, vSpike)) * mix(0.28, 0.58, vSpike);

  // 2) 仅一等亮星 (mag < 1.5) 叠加极克制艾里斑环 + 旋转 18° 柔和十字衍射芒
  float airy = 0.0;
  float spikes = 0.0;
  if (vSpike > 0.02) {
    float ring = exp(-pow((r - 0.165) * 28.0, 2.0)) * 0.14 * vSpike;
    airy = ring;
    float cs = 0.9510565; // cos(18 deg)
    float sn = 0.3090170; // sin(18 deg)
    vec2 rot = vec2(uv.x * cs - uv.y * sn, uv.x * sn + uv.y * cs);
    float sx = exp(-abs(rot.y) * 58.0) * exp(-abs(rot.x) * 7.2);
    float sy = exp(-abs(rot.x) * 58.0) * exp(-abs(rot.y) * 7.2);
    spikes = (sx + sy) * 0.42 * vSpike * smoothstep(0.5, 0.1, r);
  }

  float intensity = (core + halo + airy + spikes) * vBrightness * vTwinkle;
  // 中心白炽过曝，外晕保留真实色温
  vec3 finalCol = mix(vColor, vec3(1.0), clamp(core * 0.78 + spikes * 0.25, 0.0, 0.92));
  float alpha = clamp(intensity * uOpacity, 0.0, 1.0);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(finalCol * intensity * uOpacity, alpha);
}
`;

// 银河微光与 Great Rift 暗尘带穹顶着色器（严格对齐 J2000 银道面）
const MILKYWAY_BAND_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MILKYWAY_BAND_FRAG = `
uniform vec3 uGalNorth;
uniform vec3 uGalCenter;
uniform vec3 uGalEast;
uniform float uOpacity;
uniform float uTime;

varying vec3 vDir;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.04 + vec3(17.1, 31.7, 11.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float galLat = asin(clamp(dot(d, uGalNorth), -1.0, 1.0));
  float galX = dot(d, uGalCenter);
  float galY = dot(d, uGalEast);
  float galLon = atan(galY, galX); // [-pi, pi], 0 = 银心人马座方向

  // 银道带包络：银心方向更宽厚明亮，反银心方向更清淡细薄
  float coreDir = 0.5 + 0.5 * cos(galLon);
  float bandWidth = mix(0.16, 0.30, coreDir);
  float band = exp(-pow(galLat / bandWidth, 2.0));

  // 多尺度星云微尘质感
  float cloud = fbm(d * 4.5 + vec3(0.0, uTime * 0.002, 0.0));
  float fine = fbm(d * 11.2);

  // Great Rift 暗尘裂谷（主要沿银经 10°~95°、银纬 0° 附近切割银河光带）
  float riftZone = smoothstep(-0.25, 0.4, sin(galLon - 0.15)) * smoothstep(2.1, 0.9, abs(galLon - 0.72));
  float riftWave = (fbm(d * 7.5 + vec3(4.2, -1.8, 2.7)) - 0.5) * 0.11;
  float riftCore = exp(-pow((galLat - riftWave) / 0.058, 2.0));
  float dustDetail = smoothstep(0.32, 0.76, fbm(d * 13.5 + vec3(9.1, 2.4, -3.5)));
  float darkDust = clamp(riftCore * (0.48 + 0.52 * riftZone) * (0.55 + 0.65 * dustDetail), 0.0, 0.86);

  // 胶片级银心暖金 + 外旋臂冷蓝灰层次
  vec3 coreWarm = vec3(0.30, 0.25, 0.20);
  vec3 armCool = vec3(0.11, 0.16, 0.26);
  vec3 mwCol = mix(armCool, coreWarm, pow(coreDir, 1.6) * exp(-pow(galLat / 0.17, 2.0)));

  float lum = band * (0.52 + 0.58 * cloud) * (0.75 + 0.35 * fine) * (1.0 - darkDust);
  // 银核人马座柔光增强
  float bulge = exp(-pow(galLat / 0.18, 2.0)) * pow(max(0.0, galX), 3.0) * 0.42 * (1.0 - darkDust * 0.72);
  vec3 col = mwCol * (lum + bulge) * uOpacity;

  // 在暗尘带边缘保留微弱深空冷暗质感
  float alpha = clamp((lum + bulge) * 0.72 * uOpacity, 0.0, 0.68);
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const LINE_VERT_GLSL = `
uniform float uParallaxBlend;
uniform float uLogDomainScale;
${PARALLAX_GLSL}
void main() {
  vec3 mapped = mapStarPosition(position, uParallaxBlend, uLogDomainScale);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(mapped, 1.0);
}
`;

const LINE_FRAG_GLSL = `
uniform vec3 uColor;
uniform float uOpacity;
void main() {
  if (uOpacity < 0.004) discard;
  gl_FragColor = vec4(uColor, uOpacity);
}
`;

export class RealStarfieldSystem {
  constructor({ scene, isMobile = false } = {}) {
    this.scene = scene;
    this.isMobile = isMobile;
    this.group = new THREE.Group();
    this.group.name = 'RealStarfieldSystem';
    this.scene.add(this.group);

    this.ready = false;
    this.gaiaReady = false;
    this.loading = false;
    this.failed = false;

    this._fadeProgress = 0.0;
    this._gaiaFadeProgress = 0.0;
    this._constellationMode = 'none'; // 'none' | 'modern' | 'eastern'
    this._logDomainScale = 1.0;
    this._lastParallaxBlend = 0.0;
    this._selectedStar = null;

    this._hygData = null;
    this._hygPoints = null;
    this._hygUniforms = null;
    this._gaiaPoints = null;
    this._gaiaUniforms = null;
    this._mwBandMesh = null;
    this._mwBandUniforms = null;
    this._modernLines = null;
    this._modernLineUniforms = null;
    this._easternLines = null;
    this._easternLineUniforms = null;
    this._reticleSprite = null;

    this._tmpVec = new THREE.Vector3();
    this._tmpWorld = new THREE.Vector3();
    this._disposed = false;

    this._buildMilkyWayBand();
    this._buildSelectionReticle();
  }

  _buildMilkyWayBand() {
    const geo = new THREE.SphereGeometry(SKY_RADIUS * 1.12, 48, 32);
    this._mwBandUniforms = {
      uGalNorth: { value: GALACTIC_NORTH.clone() },
      uGalCenter: { value: GALACTIC_CENTER.clone() },
      uGalEast: { value: GALACTIC_EAST.clone() },
      uOpacity: { value: 0.0 },
      uTime: { value: 0.0 }
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this._mwBandUniforms,
      vertexShader: MILKYWAY_BAND_VERT,
      fragmentShader: MILKYWAY_BAND_FRAG,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this._mwBandMesh = new THREE.Mesh(geo, mat);
    this._mwBandMesh.renderOrder = -12;
    this._mwBandMesh.frustumCulled = false;
    this.group.add(this._mwBandMesh);
  }

  _buildSelectionReticle() {
    const size = 64;
    let tex = null;
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(246, 213, 142, 0.92)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(32, 32, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(123, 227, 246, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(32, 32, 27, 0, Math.PI * 2);
      ctx.stroke();
      tex = new THREE.CanvasTexture(c);
    }
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    });
    this._reticleSprite = new THREE.Sprite(mat);
    this._reticleSprite.visible = false;
    this._reticleSprite.renderOrder = 25;
    this.group.add(this._reticleSprite);
  }

  // 空闲帧异步无阻塞拉取私有 R2 .fstar 星表，失败自动保持旧星空兜底
  loadAsync({ assetVault, planetId = '' } = {}) {
    if (this.loading || this.ready || !assetVault) return;
    this.loading = true;

    const scheduleIdle = (fn) => {
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(fn, { timeout: 600 });
      } else {
        setTimeout(fn, 120);
      }
    };

    scheduleIdle(async () => {
      if (this._disposed) return;
      try {
        // 1) 优先加载 HYG 肉眼与 30pc 近邻恒星（~103 KB）
        const hygBuf = await assetVault.load('cosmos.hyg_naked_eye_v1', { planetId, parse: false });
        if (!hygBuf || this._disposed) {
          this.failed = true;
          this.loading = false;
          return;
        }
        const hygParsed = await parseFstarBuffer(hygBuf);
        if (this._disposed) return;
        this._mountHygCatalog(hygParsed);
        this.ready = true;

        // 2) 二阶段静默加载 Gaia 银河盘/银核 65k 星表（移动端自动截取前 35,000 颗最亮星）
        const gaiaBuf = await assetVault.load('cosmos.gaia_milkyway_v1', { planetId, parse: false });
        if (gaiaBuf && !this._disposed) {
          const gaiaParsed = await parseFstarBuffer(gaiaBuf, {
            maxStars: this.isMobile ? 35000 : 65000
          });
          if (!this._disposed) {
            this._mountGaiaCatalog(gaiaParsed);
            this.gaiaReady = true;
          }
        }
      } catch (err) {
        console.warn('[RealStarfieldSystem] Fallback to legacy starfield:', err?.message || err);
        this.failed = !this.ready;
      } finally {
        this.loading = false;
      }
    });
  }

  // 直接从内存解析结果挂载（供单元测试与离线注入使用）
  mountParsedCatalogs({ hyg, gaia } = {}) {
    if (hyg) {
      this._mountHygCatalog(hyg);
      this.ready = true;
      this._fadeProgress = 1.0;
    }
    if (gaia) {
      this._mountGaiaCatalog(gaia);
      this.gaiaReady = true;
      this._gaiaFadeProgress = 1.0;
    }
  }

  _buildStarPoints(parsed, { pointScale = 1.0, minMagBoost = 1.0, renderOrder = -8 } = {}) {
    const n = parsed.starCount;
    const mags = new Float32Array(n);
    const bvs = new Float32Array(n);
    const seeds = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      mags[i] = parsed.mag1000[i] / 1000;
      bvs[i] = parsed.bv1000[i] / 1000;
      seeds[i] = ((i * 2654435761) >>> 0) / 4294967296;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(parsed.xyz, 3));
    geo.setAttribute('aMag', new THREE.BufferAttribute(mags, 1));
    geo.setAttribute('aBv', new THREE.BufferAttribute(bvs, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const uniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uFovScale: { value: 1 },
      uParallaxBlend: { value: 0 },
      uLogDomainScale: { value: this._logDomainScale },
      uTwinkleStrength: { value: 0.7 },
      uPointScale: { value: pointScale },
      uMinMagBoost: { value: minMagBoost },
      uOpacity: { value: 0 }
    };

    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: STAR_VERT_GLSL,
      fragmentShader: STAR_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = renderOrder;
    return { pts, uniforms };
  }

  _buildConstellationLines(xyz, edges, colorHex) {
    if (!edges || edges.length < 2) return { lines: null, uniforms: null };
    const vertCount = edges.length;
    const positions = new Float32Array(vertCount * 3);
    for (let k = 0; k < vertCount; k++) {
      const idx = edges[k];
      positions[k * 3] = xyz[idx * 3];
      positions[k * 3 + 1] = xyz[idx * 3 + 1];
      positions[k * 3 + 2] = xyz[idx * 3 + 2];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const uniforms = {
      uParallaxBlend: { value: 0 },
      uLogDomainScale: { value: this._logDomainScale },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: 0 }
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: LINE_VERT_GLSL,
      fragmentShader: LINE_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    lines.visible = false;
    lines.renderOrder = -9;
    return { lines, uniforms };
  }

  _mountHygCatalog(parsed) {
    if (this._hygPoints) { disposeObject(this._hygPoints); this.group.remove(this._hygPoints); }
    if (this._modernLines) { disposeObject(this._modernLines); this.group.remove(this._modernLines); }
    if (this._easternLines) { disposeObject(this._easternLines); this.group.remove(this._easternLines); }

    this._hygData = parsed;
    const { pts, uniforms } = this._buildStarPoints(parsed, { pointScale: 1.0, minMagBoost: 1.12, renderOrder: -7 });
    this._hygPoints = pts;
    this._hygUniforms = uniforms;
    this.group.add(pts);

    const mod = this._buildConstellationLines(parsed.xyz, parsed.modernEdges, 0x9ecbff);
    this._modernLines = mod.lines;
    this._modernLineUniforms = mod.uniforms;
    if (this._modernLines) this.group.add(this._modernLines);

    const east = this._buildConstellationLines(parsed.xyz, parsed.easternEdges, 0xf2d394);
    this._easternLines = east.lines;
    this._easternLineUniforms = east.uniforms;
    if (this._easternLines) this.group.add(this._easternLines);
  }

  _mountGaiaCatalog(parsed) {
    if (this._gaiaPoints) { disposeObject(this._gaiaPoints); this.group.remove(this._gaiaPoints); }
    const { pts, uniforms } = this._buildStarPoints(parsed, { pointScale: 0.72, minMagBoost: 0.62, renderOrder: -10 });
    this._gaiaPoints = pts;
    this._gaiaUniforms = uniforms;
    this.group.add(pts);
  }

  // Stage 2 预留：对数尺度拉远系数接口
  setLogScaleDomain(scaleFactor = 1.0) {
    this._logDomainScale = Math.max(0.05, Math.min(20.0, Number(scaleFactor) || 1.0));
  }

  setConstellationMode(mode = 'none') {
    this._constellationMode = (mode === 'modern' || mode === 'eastern') ? mode : 'none';
  }

  getConstellationMode() {
    return this._constellationMode;
  }

  cycleConstellationMode() {
    const order = ['none', 'modern', 'eastern'];
    const next = order[(order.indexOf(this._constellationMode) + 1) % order.length];
    this.setConstellationMode(next);
    return next;
  }

  getFadeProgress() {
    return this._fadeProgress;
  }

  getStats() {
    return {
      ready: this.ready,
      gaiaReady: this.gaiaReady,
      hygCount: this._hygData?.starCount || 0,
      namedCount: this._hygData?.namedStars?.length || 0,
      gaiaCount: this._gaiaPoints?.geometry?.attributes?.position?.count || 0,
      constellationMode: this._constellationMode
    };
  }

  clearSelection() {
    this._selectedStar = null;
    if (this._reticleSprite) this._reticleSprite.visible = false;
  }

  _computeMappedWorldPos(starIdx, outVec) {
    const xyz = this._hygData.xyz;
    const rx = xyz[starIdx * 3];
    const ry = xyz[starIdx * 3 + 1];
    const rz = xyz[starIdx * 3 + 2];
    const distPc = Math.max(0.5, Math.hypot(rx, ry, rz));
    const parallaxDist = Math.max(18.0, Math.min(12000.0, (20.0 + Math.pow(distPc, 0.76) * 16.5) * this._logDomainScale));
    const r = SKY_RADIUS + (parallaxDist - SKY_RADIUS) * this._lastParallaxBlend;
    const inv = r / distPc;
    outVec.set(rx * inv, ry * inv, rz * inv);
    // 应用星空自身微缓自转矩阵
    outVec.applyMatrix4(this.group.matrixWorld);
    return outVec;
  }

  // 屏幕空间最近角距离拾取亮星（< 0.1ms，无 GC 分配）
  pickStarAt(clientX, clientY, camera, domElement) {
    if (!this.ready || !this._hygData?.namedStars?.length || !camera || !domElement) return null;
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.group.updateMatrixWorld();
    const maxPx = this.isMobile ? 34 : 26;
    let best = null;
    let bestScore = Infinity;

    const named = this._hygData.namedStars;
    const mag1000 = this._hygData.mag1000;
    const bv1000 = this._hygData.bv1000;

    for (let k = 0; k < named.length; k++) {
      const meta = named[k];
      this._computeMappedWorldPos(meta.i, this._tmpWorld);
      this._tmpVec.copy(this._tmpWorld).project(camera);
      if (this._tmpVec.z < -1 || this._tmpVec.z > 1) continue;

      const sx = rect.left + (this._tmpVec.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-this._tmpVec.y * 0.5 + 0.5) * rect.height;
      const dPx = Math.hypot(sx - clientX, sy - clientY);
      if (dPx > maxPx) continue;

      const mag = mag1000[meta.i] / 1000;
      // 优先点击距离近，其次偏爱更亮星
      const score = dPx + Math.max(0, mag + 1.5) * 2.2;
      if (score < bestScore) {
        bestScore = score;
        const bv = bv1000[meta.i] / 1000;
        const currentYear = new Date().getFullYear();
        const distLy = Number(meta.distLy || 0);
        best = {
          ...meta,
          mag: Number(mag.toFixed(2)),
          bv: Number(bv.toFixed(2)),
          tempK: meta.tempK || bvToKelvin(bv),
          departedYear: Math.round(currentYear - distLy),
          screenX: sx,
          screenY: sy
        };
      }
    }

    if (best) {
      this._selectedStar = best;
    }
    return best;
  }

  update({
    dt = 0.016,
    time = 0,
    dir = 1,
    baseStarOpacity = 0.9,
    deepSpaceBlend = 0,
    stargazeBlend = 0,
    pixelRatio = 1,
    camera = null
  } = {}) {
    // 1) 0.8s 丝滑交叉淡入
    if (this.ready && this._fadeProgress < 1) {
      this._fadeProgress = Math.min(1, this._fadeProgress + dt / 0.8);
    }
    if (this.gaiaReady && this._gaiaFadeProgress < 1) {
      this._gaiaFadeProgress = Math.min(1, this._gaiaFadeProgress + dt / 0.85);
    }

    // 极缓慢真实恒星天球周日视运动（观星模式下更稳，便于点星阅读）
    const spinRate = stargazeBlend > 0.3 ? 0.00004 : 0.00018;
    this.group.rotation.y += spinRate * dir * (dt / 0.016);

    // 3D 视差混合：缩小山体进入深空星海时自然展开真实近邻恒星 3D 视差（仰望观星模式保持天球无限远）
    const targetParallax = deepSpaceBlend * (1.0 - stargazeBlend);
    this._lastParallaxBlend += (targetParallax - this._lastParallaxBlend) * Math.min(1, dt * 4.5);

    // 物理级大气闪烁：近山与观星视角有微弱呼吸闪烁；拉远进深空真空后衰减至 0
    const twinkleStrength = Math.max(0, (1.0 - deepSpaceBlend * 1.15)) * (0.68 + stargazeBlend * 0.28);

    // 望远镜变焦（FOV 缩小）时自动补偿点径，令星点保持针尖锐利而非变粗
    const fov = camera?.fov || 46;
    const fovScale = Math.sqrt(46 / Math.max(20, fov));

    // 仰望观星或深空视角下允许满天星斗清澈显现
    const effectiveOp = Math.max(baseStarOpacity, Math.max(stargazeBlend, deepSpaceBlend) * 0.98) * this._fadeProgress;

    if (this._hygUniforms) {
      this._hygUniforms.uTime.value = time;
      this._hygUniforms.uPixelRatio.value = pixelRatio;
      this._hygUniforms.uFovScale.value = fovScale;
      this._hygUniforms.uParallaxBlend.value = this._lastParallaxBlend;
      this._hygUniforms.uLogDomainScale.value = this._logDomainScale;
      this._hygUniforms.uTwinkleStrength.value = twinkleStrength;
      this._hygUniforms.uOpacity.value = effectiveOp;
    }

    if (this._gaiaUniforms) {
      // 银河恒星带在观星模式或深空拉远时愈发璀璨
      const mwBoost = 0.56 + Math.max(stargazeBlend, deepSpaceBlend) * 0.44;
      this._gaiaUniforms.uTime.value = time;
      this._gaiaUniforms.uPixelRatio.value = pixelRatio;
      this._gaiaUniforms.uFovScale.value = fovScale;
      this._gaiaUniforms.uParallaxBlend.value = this._lastParallaxBlend * 0.35;
      this._gaiaUniforms.uLogDomainScale.value = this._logDomainScale;
      this._gaiaUniforms.uTwinkleStrength.value = twinkleStrength * 0.5;
      this._gaiaUniforms.uOpacity.value = effectiveOp * this._gaiaFadeProgress * mwBoost;
    }

    if (this._mwBandUniforms) {
      this._mwBandUniforms.uTime.value = time;
      const bandVis = (0.34 + Math.max(stargazeBlend, deepSpaceBlend) * 0.62) * this._fadeProgress;
      this._mwBandUniforms.uOpacity.value = effectiveOp * bandVis;
      this._mwBandMesh.visible = this._mwBandUniforms.uOpacity.value > 0.01;
    }

    // 现代星座 / 东方三垣二十八宿连线呼吸显示
    const lineBreath = 0.82 + 0.18 * Math.sin(time * 0.9);
    const showLines = (this._constellationMode !== 'none') && effectiveOp > 0.12;
    if (this._modernLines && this._modernLineUniforms) {
      const targetMod = (showLines && this._constellationMode === 'modern') ? 0.28 * lineBreath * effectiveOp : 0;
      this._modernLineUniforms.uOpacity.value += (targetMod - this._modernLineUniforms.uOpacity.value) * Math.min(1, dt * 6);
      this._modernLineUniforms.uParallaxBlend.value = this._lastParallaxBlend;
      this._modernLineUniforms.uLogDomainScale.value = this._logDomainScale;
      this._modernLines.visible = this._modernLineUniforms.uOpacity.value > 0.005;
    }
    if (this._easternLines && this._easternLineUniforms) {
      const targetEast = (showLines && this._constellationMode === 'eastern') ? 0.34 * lineBreath * effectiveOp : 0;
      this._easternLineUniforms.uOpacity.value += (targetEast - this._easternLineUniforms.uOpacity.value) * Math.min(1, dt * 6);
      this._easternLineUniforms.uParallaxBlend.value = this._lastParallaxBlend;
      this._easternLineUniforms.uLogDomainScale.value = this._logDomainScale;
      this._easternLines.visible = this._easternLineUniforms.uOpacity.value > 0.005;
    }

    // 选中亮星的柔光星环定位
    if (this._reticleSprite && this._selectedStar && this.ready && camera) {
      this.group.updateMatrixWorld();
      this._computeMappedWorldPos(this._selectedStar.i, this._tmpWorld);
      // 转为 group 局部坐标放置
      this.group.worldToLocal(this._tmpVec.copy(this._tmpWorld));
      this._reticleSprite.position.copy(this._tmpVec);
      const dist = camera.position.distanceTo(this._tmpWorld);
      const pulse = 1.0 + Math.sin(time * 3.2) * 0.12;
      const worldScale = Math.max(0.8, dist * Math.tan((fov * 0.5) * DEG2RAD) * 0.055 * pulse);
      this._reticleSprite.scale.setScalar(worldScale);
      this._reticleSprite.material.opacity = 0.85 * this._fadeProgress;
      this._reticleSprite.visible = true;
    } else if (this._reticleSprite) {
      this._reticleSprite.visible = false;
    }
  }

  dispose() {
    this._disposed = true;
    disposeObject(this.group);
    this.scene?.remove(this.group);
  }
}

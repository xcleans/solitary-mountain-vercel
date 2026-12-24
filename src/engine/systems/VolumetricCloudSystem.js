import * as THREE from 'three';
import { mulberry32 } from '../seasons.js';

// =========================================================================
// VolumetricCloudSystem：3A 真实体积感云海与绕山立体积云团（P0 3A 重构）
// 1) 4~6 层 3D Worley + Perlin fBM 视差切片云海（旋转镜头具真实厚度与视差）
// 2) 贴山软消融（Soft Terrain Fade）+ 遇峰绕流偏移（Mountain Deflection Flow），彻底消除云切山硬直边
// 3) 简化 Henyey-Greenstein 前向散射：云顶暖亮透出银边（Silver Lining），云底冷蓝自阴影
// 4) 接入 QualityManager 自动分级（ultra=6层 / high=5层 / medium=3层 / low=2层）
// =========================================================================

const TIER_CLOUD_CONFIG = Object.freeze({
  ultra: { slices: 6, puffs: 36, segs: 84 },
  high: { slices: 5, puffs: 28, segs: 72 },
  medium: { slices: 3, puffs: 18, segs: 56 },
  low: { slices: 2, puffs: 10, segs: 42 }
});

export function resolveCloudTierConfig(qualityTier = 'high', isMobile = false) {
  if (isMobile && (qualityTier === 'ultra' || qualityTier === 'high')) {
    return TIER_CLOUD_CONFIG.medium;
  }
  return TIER_CLOUD_CONFIG[qualityTier] || (isMobile ? TIER_CLOUD_CONFIG.medium : TIER_CLOUD_CONFIG.high);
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
    baseY = -0.22,
    thickness = 0.72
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
    this.group.name = mode === 'range' ? 'VolumetricRangeClouds' : 'VolumetricOriginClouds';
    this.parentGroup.add(this.group);

    this._disposableGeos = [];
    this._disposableMats = [];
    this._sliceMeshes = [];
    this._puffInst = null;
    this._puffData = [];
    this._dummy = new THREE.Object3D();

    const cfg = resolveCloudTierConfig(qualityTier, isMobile);
    this.sliceCount = cfg.slices;
    this.puffCount = cfg.puffs;

    this.uniforms = {
      uTime: sharedUniforms?.uTime || { value: 0 },
      uSunDir: sharedUniforms?.uSunDir || { value: new THREE.Vector3(0.52, 0.72, 0.45).normalize() },
      uStyleMode: sharedUniforms?.uStyleMode || { value: 3.0 },
      uColorLit: { value: sharedUniforms?.uMistColA?.value ? sharedUniforms.uMistColA.value.clone() : new THREE.Color(0xf0f6fa) },
      uColorShadow: { value: sharedUniforms?.uMistColB?.value ? sharedUniforms.uMistColB.value.clone() : new THREE.Color(0x284768) },
      uSunGlowCol: { value: new THREE.Color(0xfff1d6) },
      uVis: sharedUniforms?.uMountainVis || { value: 1.0 },
      uInnerRadius: { value: innerRadius },
      uOuterRadius: { value: outerRadius },
      uDensityMul: { value: mode === 'range' ? 0.88 : 1.0 },
      uSeedOffset: { value: (this.seed % 1000) * 0.037 }
    };

    this._buildParallaxCloudSea(cfg);
    this._buildVolumetricPuffs(cfg);
  }

  _buildParallaxCloudSea(cfg) {
    const slices = cfg.slices;
    const baseGeo = new THREE.RingGeometry(Math.max(0.65, this.innerRadius * 0.72), this.outerRadius, cfg.segs, 8);
    baseGeo.rotateX(-Math.PI / 2);
    this._disposableGeos.push(baseGeo);

    for (let i = 0; i < slices; i++) {
      const layerT = slices === 1 ? 0.5 : i / (slices - 1); // 0=云底冷影，1=云顶暖亮蓬松
      const sliceY = this.baseY - this.thickness * 0.45 + layerT * this.thickness;

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          ...this.uniforms,
          uLayerT: { value: layerT },
          uLayerSpeed: { value: (i % 2 === 0 ? 1 : -0.78) * (0.72 + layerT * 0.48) },
          uSliceOpacity: { value: (0.42 / Math.sqrt(slices)) * (0.78 + 0.42 * Math.sin(layerT * Math.PI)) }
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uLayerT;
          uniform float uLayerSpeed;
          uniform float uInnerRadius;
          varying vec3 vWPos;
          varying vec3 vLPos;
          void main() {
            vec3 p = position;
            float r = length(p.xz);
            float ang = atan(p.z, p.x);
            // 遇山爬升柔波：靠近山体时流云沿山坡微微抬升起伏，消除平板感
            float hugLift = exp(-pow(max(0.0, r - uInnerRadius) / 1.35, 2.0)) * (0.14 + uLayerT * 0.16);
            float billow = sin(r * 1.45 - uTime * 0.42 * uLayerSpeed + ang * 3.0) * 0.065 * (0.5 + uLayerT);
            p.y += hugLift + billow;
            vLPos = p;
            vec4 wp = modelMatrix * vec4(p, 1.0);
            vWPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uLayerT;
          uniform float uLayerSpeed;
          uniform float uSliceOpacity;
          uniform float uInnerRadius;
          uniform float uOuterRadius;
          uniform float uDensityMul;
          uniform float uSeedOffset;
          uniform float uStyleMode;
          uniform float uVis;
          uniform vec3 uSunDir;
          uniform vec3 uColorLit;
          uniform vec3 uColorShadow;
          uniform vec3 uSunGlowCol;

          varying vec3 vWPos;
          varying vec3 vLPos;

          vec2 hash22(vec2 p) {
            p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
            return fract(sin(p) * 43758.5453);
          }
          float vnoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
            float b = fract(sin(dot(i + vec2(1,0), vec2(127.1, 311.7))) * 43758.5453);
            float c = fract(sin(dot(i + vec2(0,1), vec2(127.1, 311.7))) * 43758.5453);
            float d = fract(sin(dot(i + vec2(1,1), vec2(127.1, 311.7))) * 43758.5453);
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }
          // 细胞 Worley 噪声：塑造真实积云圆润蓬松的翻滚团块（而非扁平丝雾）
          float worley(vec2 p) {
            vec2 n = floor(p), f = fract(p);
            float md = 8.0;
            for (int j = -1; j <= 1; j++) {
              for (int i = -1; i <= 1; i++) {
                vec2 g = vec2(float(i), float(j));
                vec2 o = hash22(n + g);
                vec2 r = g + o - f;
                md = min(md, dot(r, r));
              }
            }
            return 1.0 - clamp(sqrt(md), 0.0, 1.0);
          }
          float fbm(vec2 p) {
            float v = 0.0, a = 0.52;
            for (int i = 0; i < 3; i++) { v += a * vnoise(p); p = p * 2.07 + vec2(2.3, 4.7); a *= 0.48; }
            return v;
          }
          // 简化 Henyey-Greenstein 前向散射相函数（产生太阳/月光透射银边 Silver Lining）
          float hgPhase(float cosTheta, float g) {
            float g2 = g * g;
            return (1.0 - g2) / (4.0 * 3.14159 * pow(max(0.08, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
          }

          void main() {
            float r = length(vLPos.xz);
            // 绕山流体偏移：靠近山体时流线沿切向绕流，避免生硬穿切
            vec2 radialDir = r > 0.001 ? (vLPos.xz / r) : vec2(1.0, 0.0);
            vec2 tangentDir = vec2(-radialDir.y, radialDir.x);
            float deflect = exp(-max(0.0, r - uInnerRadius) * 0.72) * 0.85;
            vec2 flowBase = vLPos.xz * (0.42 - uLayerT * 0.06)
                          + tangentDir * (deflect + uTime * 0.032 * uLayerSpeed)
                          + vec2(uTime * 0.045 * uLayerSpeed + uSeedOffset, -uTime * 0.026 + uLayerT * 2.4);

            // Worley 团块 + Perlin 侵蚀细节 + 垂直厚度包络（底部更宽广，顶部收敛为蓬松云顶）
            float wBillow = worley(flowBase * 1.15 + vec2(uLayerT * 0.85, -uLayerT * 0.6));
            float pErode = fbm(flowBase * 2.1 + vec2(wBillow * 0.75));
            float rawDensity = wBillow * 0.56 + pErode * 0.54 - uLayerT * 0.14;
            float cloudMask = smoothstep(0.34, 0.80, rawDensity);

            // 贴山软消融（Soft Fade）与远缘羽化，彻底消灭硬直线切边
            float innerSoft = smoothstep(uInnerRadius * 0.72, uInnerRadius * 1.68, r + (pErode - 0.5) * 0.65);
            float outerSoft = 1.0 - smoothstep(uOuterRadius * 0.52, uOuterRadius * 0.98, r);
            float alpha = cloudMask * innerSoft * outerSoft * uSliceOpacity * uDensityMul * uVis;
            if (alpha < 0.006) discard;

            // 物理散射着色：云底冷蓝自阴影 -> 云顶暖亮天光 + HG 银边透射
            vec3 viewDir = normalize(vWPos - cameraPosition);
            vec3 sunD = normalize(uSunDir);
            float cosTheta = dot(viewDir, sunD);
            float forwardScatter = clamp(hgPhase(cosTheta, 0.58) * 1.65, 0.0, 1.35);

            float topLit = clamp(uLayerT * 0.78 + (wBillow - 0.35) * 0.48, 0.0, 1.0);
            float silverEdge = smoothstep(0.06, 0.42, cloudMask) * (1.0 - smoothstep(0.45, 0.86, cloudMask));

            vec3 col = mix(uColorShadow * 0.78, uColorLit, topLit);
            col += uSunGlowCol * silverEdge * (0.24 + forwardScatter * 0.46) * (0.45 + uLayerT * 0.55);
            col += uSunGlowCol * forwardScatter * 0.14 * topLit;

            // 水墨 / 日系画风增强云层留白与明暗对比
            if (uStyleMode > 0.5 && uStyleMode < 1.5) {
              col = mix(col, uColorLit * 1.04, 0.25);
            }

            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.78));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `
      });
      this._disposableMats.push(mat);

      const mesh = new THREE.Mesh(baseGeo, mat);
      mesh.position.y = sliceY;
      mesh.renderOrder = 2 + i;
      this.group.add(mesh);
      this._sliceMeshes.push(mesh);
    }
  }

  // 3D 蓬松绕山积云团（缓慢绕峰飘动、聚散生灭、带 HG 银边与顶部暖光）
  _buildVolumetricPuffs(cfg) {
    const count = cfg.puffs;
    if (count <= 0) return;

    const rand = mulberry32((this.seed * 613 + 71) >>> 0);
    const geo = new THREE.PlaneGeometry(1.55, 0.88);
    this._disposableGeos.push(geo);

    const seeds = new Float32Array(count);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      seeds[i] = rand() * 32.0 + i * 1.91;
      phases[i] = rand() * Math.PI * 2;
      const isValley = i < Math.floor(count * 0.42);
      const rSpan = this.mode === 'range'
        ? (isValley ? 2.1 + rand() * 3.8 : 4.2 + rand() * 5.2)
        : (isValley ? 1.15 + rand() * 0.95 : 1.95 + rand() * 1.85);
      this._puffData.push({
        angle: (i / count) * Math.PI * 2 + rand() * 0.65,
        radius: rSpan,
        baseY: this.baseY + (isValley ? 0.18 + rand() * 0.55 : -0.10 + rand() * 0.48),
        speed: (0.045 + rand() * 0.045) * (i % 3 === 0 ? -1 : 1),
        sx: (this.mode === 'range' ? 1.35 : 0.88) + rand() * 0.82,
        sy: (this.mode === 'range' ? 0.95 : 0.66) + rand() * 0.48,
        lifeOffset: rand() * 10.0,
        lifeSpeed: 0.14 + rand() * 0.10
      });
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute float aSeed;
        attribute float aPhase;
        varying vec2 vUv;
        varying float vSeed;
        varying float vLife;
        varying vec3 vWPos;
        uniform float uTime;
        void main() {
          vUv = uv;
          vSeed = aSeed;
          // 缓慢呼吸聚散生灭周期（0.35 ~ 1.0）
          vLife = 0.52 + 0.48 * sin(uTime * 0.24 + aPhase);
          vec4 worldCenter = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vWPos = worldCenter.xyz;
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
        varying float vLife;
        varying vec3 vWPos;
        uniform float uTime;
        uniform float uStyleMode;
        uniform float uDensityMul;
        uniform float uVis;
        uniform vec3 uSunDir;
        uniform vec3 uColorLit;
        uniform vec3 uColorShadow;
        uniform vec3 uSunGlowCol;

        float phash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float pnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(phash(i), phash(i+vec2(1,0)), f.x), mix(phash(i+vec2(0,1)), phash(i+vec2(1,1)), f.x), f.y);
        }
        float pfbm(vec2 p) {
          float v = 0.0, a = 0.52;
          for (int i = 0; i < 4; i++) { v += a * pnoise(p); p = p * 2.06 + vec2(3.1, 5.7); a *= 0.48; }
          return v;
        }
        void main() {
          // 5 瓣蓬松积云团簇（平底柔化 + 饱满翻滚云顶）
          vec2 c0 = (vUv - vec2(0.50, 0.45)) * vec2(1.95, 2.35);
          vec2 c1 = (vUv - vec2(0.30, 0.42)) * vec2(2.60, 2.80);
          vec2 c2 = (vUv - vec2(0.70, 0.43)) * vec2(2.55, 2.75);
          vec2 c3 = (vUv - vec2(0.46, 0.62)) * vec2(2.75, 2.55);
          vec2 c4 = (vUv - vec2(0.60, 0.58)) * vec2(2.90, 2.70);
          float lobes = max(
            max(1.0 - smoothstep(0.16, 0.96, length(c0)), 1.0 - smoothstep(0.16, 0.94, length(c1))),
            max(max(1.0 - smoothstep(0.16, 0.94, length(c2)), 1.0 - smoothstep(0.15, 0.92, length(c3))),
                1.0 - smoothstep(0.15, 0.92, length(c4)))
          );
          float n = pfbm(vUv * 3.5 + vec2(vSeed + uTime * 0.042, -uTime * 0.02));
          float shape = smoothstep(0.18, 0.74, n * 0.62 + lobes * 0.62) * lobes;
          if (shape < 0.01) discard;

          vec3 viewDir = normalize(vWPos - cameraPosition);
          float sunForward = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 3.6);
          float topLit = smoothstep(0.16, 0.86, vUv.y + (n - 0.45) * 0.36);
          float silverEdge = smoothstep(0.08, 0.36, shape) * (1.0 - smoothstep(0.44, 0.84, shape));

          vec3 col = mix(uColorShadow * 0.76, mix(uColorLit, vec3(1.0, 0.99, 0.96), 0.34), topLit);
          col += uSunGlowCol * silverEdge * (0.28 + sunForward * 0.58);

          float styleBoost = uStyleMode > 0.5 && uStyleMode < 2.5 ? 1.25 : 1.0;
          float alpha = shape * 0.34 * vLife * styleBoost * uDensityMul * uVis;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    });
    this._disposableMats.push(mat);

    this._puffInst = new THREE.InstancedMesh(geo, mat, count);
    this._puffInst.frustumCulled = false;
    this._puffInst.renderOrder = 10;
    this.group.add(this._puffInst);
  }

  syncPalette({ litCol, shadowCol, sunGlowCol, sunDir } = {}) {
    if (litCol) this.uniforms.uColorLit.value.lerp(litCol, 0.1);
    if (shadowCol) this.uniforms.uColorShadow.value.lerp(shadowCol, 0.1);
    if (sunGlowCol) this.uniforms.uSunGlowCol.value.lerp(sunGlowCol, 0.1);
    if (sunDir) this.uniforms.uSunDir.value.copy(sunDir).normalize();
  }

  update(time, dir = 1, mountainVis = 1.0) {
    this.group.visible = mountainVis > 0.03;
    if (!this.group.visible) return;
    if (this.uniforms.uTime) this.uniforms.uTime.value = time;
    if (this.uniforms.uVis) this.uniforms.uVis.value = mountainVis;

    if (this._puffInst && this._puffData.length) {
      for (let i = 0; i < this._puffData.length; i++) {
        const p = this._puffData[i];
        const a = p.angle + time * p.speed * dir;
        const bob = Math.sin(time * 0.45 + p.lifeOffset) * 0.09;
        const swell = 0.88 + 0.18 * Math.sin(time * p.lifeSpeed + p.lifeOffset);
        this._dummy.position.set(Math.cos(a) * p.radius, p.baseY + bob, Math.sin(a) * p.radius);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(p.sx * swell, p.sy * swell, 1.0);
        this._dummy.updateMatrix();
        this._puffInst.setMatrixAt(i, this._dummy.matrix);
      }
      this._puffInst.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    for (const g of this._disposableGeos) g.dispose();
    for (const m of this._disposableMats) m.dispose();
    this._disposableGeos = [];
    this._disposableMats = [];
    this._sliceMeshes = [];
    this.parentGroup?.remove(this.group);
  }
}

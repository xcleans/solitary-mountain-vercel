import * as THREE from 'three';
import { disposeObject } from '../dispose.js';

// 3A 光学水体与动态水文系统（WaterHydrologyV2）：
// 借鉴 WaterThreeJS（Beer-Lambert 深度吸收 + 焦散 + 流向法线）与 cozywater（岸线泡沫冲刷 + CPU 高度查询）。
// 仅在地形低于水位线的真实凹坑/蓄水湖盆中自然显水，绝不出现生硬截断平面。
export class WaterHydrologyV2 {
  constructor({ rootGroup, waterLevel = 0.12, worldRadius = 2.9, grid = 64, isMobile = false }) {
    this.rootGroup = rootGroup;
    this.waterLevel = waterLevel;
    this.worldRadius = worldRadius;
    this.grid = grid;
    this.isMobile = Boolean(isMobile);

    this._depthData = new Uint8Array(grid * grid * 4);
    this._depthTex = new THREE.DataTexture(this._depthData, grid, grid, THREE.RGBAFormat);
    this._depthTex.wrapS = THREE.ClampToEdgeWrapping;
    this._depthTex.wrapT = THREE.ClampToEdgeWrapping;
    this._depthTex.magFilter = THREE.LinearFilter;
    this._depthTex.minFilter = THREE.LinearFilter;
    this._depthTex.needsUpdate = true;

    this.hasVisibleWater = false;
    this.uniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 },
      uWaterLevel: { value: waterLevel },
      uWorldRadius: { value: worldRadius },
      uDepthMap: { value: this._depthTex },
      uShallowColor: { value: new THREE.Color(0x28b8a8) },
      uDeepColor: { value: new THREE.Color(0x0b3648) },
      uFoamColor: { value: new THREE.Color(0xf0f9ff) },
      uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() }
    };

    const segs = this.isMobile ? 48 : 72;
    const geo = new THREE.CircleGeometry(worldRadius * 0.88, segs);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWorldRadius;
        uniform sampler2D uDepthMap;
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;
        varying float vDepth;
        varying float vWaveH;

        void main() {
          vec3 p = position;
          vec2 duv = clamp((p.xz + uWorldRadius) / (uWorldRadius * 2.0), 0.0, 1.0);
          float depth = texture2D(uDepthMap, duv).r * 1.4;
          float waveAmp = smoothstep(0.01, 0.14, depth) * 0.014;
          float w1 = sin(p.x * 6.5 + uTime * 2.2) * cos(p.z * 5.8 - uTime * 1.7);
          float w2 = sin((p.x + p.z) * 10.5 - uTime * 3.1) * 0.5;
          float wh = (w1 + w2) * waveAmp;
          p.y += wh;
          vDepth = depth;
          vWaveH = wh;
          vLocalPos = p;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFoamColor;
        uniform vec3 uSunDir;
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;
        varying float vDepth;
        varying float vWaveH;

        float wHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float wNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
            mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        // 程序化水底焦散网（参考 threejs-caustics / WaterThreeJS）
        float causticsPattern(vec2 uv, float t) {
          vec2 p1 = uv * 5.2 + vec2(t * 0.35, -t * 0.28);
          vec2 p2 = uv * 7.8 - vec2(t * 0.24, t * 0.41);
          float n1 = abs(wNoise(p1) - 0.5);
          float n2 = abs(wNoise(p2) - 0.5);
          float web = pow(1.0 - clamp((n1 + n2) * 1.65, 0.0, 1.0), 3.2);
          return web;
        }

        void main() {
          if (vDepth < 0.015) discard;

          vec2 p = vLocalPos.xz;
          // 1) 双频波纹法线扰动
          float nx = (wNoise(p * 6.5 + vec2(uTime * 0.55, -uTime * 0.35)) - 0.5) * 0.26
                   + (wNoise(p * 14.0 - vec2(uTime * 0.85, uTime * 0.62)) - 0.5) * 0.12;
          float nz = (wNoise(p * 6.5 + vec2(-uTime * 0.42, uTime * 0.51) + 19.3) - 0.5) * 0.26
                   + (wNoise(p * 14.0 + vec2(uTime * 0.72, -uTime * 0.78) + 7.1) - 0.5) * 0.12;
          vec3 N = normalize(vec3(nx, 1.0, nz));
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);

          // 2) 视程修正的 Beer-Lambert 光学深度吸收（侧视低掠角不再过曝成亮片）
          float ndv = max(0.0, dot(N, V));
          float opticalDepth = vDepth / max(0.32, ndv);
          float absorb = 1.0 - exp(-opticalDepth * 2.6);
          vec3 waterCol = mix(uShallowColor, uDeepColor, clamp(absorb, 0.0, 1.0));

          // 3) 水底折射焦散（仅在浅水区显现，掠角柔和衰减）
          float caustic = causticsPattern(p, uTime) * exp(-vDepth * 2.4) * smoothstep(0.12, 0.45, ndv) * 0.36;
          waterCol += vec3(0.76, 0.96, 1.0) * caustic;

          // 4) 物理限幅菲涅耳反射（Schlick F0=0.04，避免侧视发白发亮）+ 太阳高光 + 次表面透光
          float fresnel = 0.04 + 0.48 * pow(1.0 - ndv, 4.0);
          float spec = pow(max(0.0, dot(N, H)), 110.0) * 1.15 * smoothstep(0.05, 0.25, ndv);
          float sss = pow(max(0.0, dot(V, -L + N * 0.4)), 3.0) * (1.0 - absorb * 0.65) * 0.18;
          vec3 skyRefl = mix(uShallowColor * 1.15, vec3(0.76, 0.88, 0.98), 0.55);
          waterCol = mix(waterCol, skyRefl, clamp(fresnel, 0.0, 0.54));
          waterCol += uFoamColor * spec + uShallowColor * sss;

          // 5) 岸线冲刷泡沫带（cozywater 风格）
          float shoreWave = sin(vDepth * 42.0 - uTime * 3.2) * 0.5 + 0.5;
          float foamNoise = wNoise(p * 16.0 + uTime * 0.45);
          float shoreFoam = (1.0 - smoothstep(0.015, 0.11, vDepth)) * smoothstep(0.34, 0.74, shoreWave * 0.65 + foamNoise * 0.6);
          waterCol = mix(waterCol, uFoamColor, clamp(shoreFoam * 0.82, 0.0, 0.88));

          float edgeFeather = smoothstep(0.015, 0.06, vDepth);
          float grazingFade = smoothstep(0.02, 0.18, ndv);
          float alpha = clamp((0.58 + absorb * 0.32 + fresnel * 0.18 + shoreFoam * 0.22) * edgeFeather * (0.55 + 0.45 * grazingFade) * uOpacity, 0.0, 0.92);
          gl_FragColor = vec4(waterCol, alpha);
        }
      `
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = waterLevel;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this.rootGroup.add(this.mesh);
  }

  // 从统一高度场同步真实凹坑/蓄水池深度图（CPU 端零开销同步 GPU 水面遮罩）
  syncFromLivingField(livingField) {
    if (!livingField) return false;
    const g = this.grid;
    const span = this.worldRadius * 2;
    let wetCells = 0;

    for (let iz = 0; iz < g; iz++) {
      const wz = (iz / (g - 1)) * span - this.worldRadius;
      for (let ix = 0; ix < g; ix++) {
        const wx = (ix / (g - 1)) * span - this.worldRadius;
        const r = Math.hypot(wx, wz);
        const idx = (iz * g + ix) * 4;
        if (r > this.worldRadius * 0.66) {
          this._depthData[idx] = 0;
          this._depthData[idx + 1] = 0;
          this._depthData[idx + 2] = 0;
          this._depthData[idx + 3] = 255;
          continue;
        }
        const y = livingField.sampleSurfaceY(wx, wz, 2);
        const splatW = livingField.terrainField?.sampleSplatAt ? livingField.terrainField.sampleSplatAt(wx, wz).water : 0;
        const basinDepth = Math.max(0, this.waterLevel - y);
        const effectiveDepth = Math.max(basinDepth, splatW > 0.42 && y < this.waterLevel + 0.14 ? (splatW - 0.35) * 0.25 : 0);
        const enc = Math.max(0, Math.min(255, Math.round((effectiveDepth / 1.4) * 255)));
        if (enc > 6) wetCells++;
        this._depthData[idx] = enc;
        this._depthData[idx + 1] = Math.round(splatW * 255);
        this._depthData[idx + 2] = 0;
        this._depthData[idx + 3] = 255;
      }
    }

    this._depthTex.needsUpdate = true;
    this.hasVisibleWater = wetCells >= 4;
    this.mesh.visible = this.hasVisibleWater;
    return this.hasVisibleWater;
  }

  // CPU 端实时水位与波面查询（供伴侣涉水涟漪 / 漂浮道具调用）
  sampleWaterAt(wx, wz, time = 0) {
    const g = this.grid;
    const span = this.worldRadius * 2;
    const u = Math.max(0, Math.min(1, (wx + this.worldRadius) / span));
    const v = Math.max(0, Math.min(1, (wz + this.worldRadius) / span));
    const ix = Math.round(u * (g - 1));
    const iz = Math.round(v * (g - 1));
    const depth = (this._depthData[(iz * g + ix) * 4] / 255) * 1.4;
    if (depth < 0.02) return { wet: false, waterY: this.waterLevel, depth: 0 };
    const wave = (Math.sin(wx * 6.5 + time * 2.2) * Math.cos(wz * 5.8 - time * 1.7)) * 0.012;
    return { wet: true, waterY: this.waterLevel + wave, depth };
  }

  update({ time, mountainVis, deepColorHex, foamColorHex, sunDir }) {
    this.mesh.visible = this.hasVisibleWater && mountainVis > 0.04;
    if (!this.mesh.visible) return;
    this.uniforms.uTime.value = time;
    this.uniforms.uOpacity.value = mountainVis;
    if (deepColorHex) this.uniforms.uDeepColor.value.setHex(deepColorHex);
    if (foamColorHex) this.uniforms.uFoamColor.value.setHex(foamColorHex);
    if (sunDir) this.uniforms.uSunDir.value.copy(sunDir).normalize();
  }

  dispose() {
    this._depthTex?.dispose();
    disposeObject(this.mesh);
    this.rootGroup?.remove(this.mesh);
  }
}

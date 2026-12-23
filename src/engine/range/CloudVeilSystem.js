import * as THREE from 'three';
import { disposeObject } from '../dispose.js';

// 云海雾障 + 6 方位微光「星标雾口」 + Ring 3+《千里江山图》青绿水墨远山剪影环
export class CloudVeilSystem {
  constructor({ rootGroup, cloudTex, particleTex, isMobile = false }) {
    this.rootGroup = rootGroup;
    this.cloudTex = cloudTex;
    this.particleTex = particleTex;
    this.isMobile = Boolean(isMobile);

    this.group = new THREE.Group();
    this.group.name = 'CloudVeilAndHorizon';
    this.rootGroup.add(this.group);

    this.gatesGroup = new THREE.Group();
    this.gatesGroup.name = 'MistGatesGroup';
    this.group.add(this.gatesGroup);

    this.partingGroup = new THREE.Group();
    this.partingGroup.name = 'CloudPartingFx';
    this.group.add(this.partingGroup);

    this.gateEntries = new Map(); // key -> { group, hitMesh, ring, beacon, cloudSprites, data }
    this.partingAnims = []; // [{ group, age, duration }]
    this.interactTargets = [];
    this._hoveredKey = null;

    this._buildSeaOfClouds();
    this._buildValleyCloudRiver();
    this._buildDistantInkMountains();
  }

  // 山谷云涧（Valley Cloud River）：沿低洼山坳与裂谷深处缓缓流淌的柔边山岚，凸显“山腰苍松相连、谷底云雾流淌”
  _buildValleyCloudRiver() {
    const geo = new THREE.PlaneGeometry(24.0, 24.0, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this._valleyMistUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0.48 },
      uMistLight: { value: new THREE.Color(0xdaf0fc) },
      uMistShadow: { value: new THREE.Color(0x52829e) }
    };
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this._valleyMistUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uMistLight;
        uniform vec3 uMistShadow;
        varying vec3 vWPos;
        float vhash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(vhash(i), vhash(i + vec2(1,0)), f.x), mix(vhash(i + vec2(0,1)), vhash(i + vec2(1,1)), f.x), f.y);
        }
        float vfbm(vec2 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { v += a * vnoise(p); p *= 2.05; a *= 0.5; }
          return v;
        }
        void main() {
          float r = length(vWPos.xz);
          float inner = smoothstep(1.55, 2.85, r);
          float outer = 1.0 - smoothstep(8.2, 11.8, r);
          vec2 flow1 = vWPos.xz * 0.34 + vec2(uTime * 0.055, uTime * 0.028);
          vec2 flow2 = vWPos.xz * 0.56 - vec2(uTime * 0.032, -uTime * 0.044);
          float n = vfbm(flow1 + vec2(vfbm(flow2) * 1.15));
          // 带状流云云涧质感
          float ribbon = smoothstep(0.36, 0.78, n);
          vec3 col = mix(uMistShadow, uMistLight, ribbon);
          float alpha = inner * outer * ribbon * 0.34 * uOpacity;
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    this.valleyMist = new THREE.Mesh(geo, mat);
    this.valleyMist.position.y = 0.24;
    this.valleyMist.renderOrder = 3;
    this.group.add(this.valleyMist);
  }

  // 环绕群峰的低空流动云海平面（柔和淡出，遮蔽六边形底部接缝）
  _buildSeaOfClouds() {
    const geo = new THREE.RingGeometry(2.05, 22.0, this.isMobile ? 48 : 72, 6);
    geo.rotateX(-Math.PI / 2);
    this._cloudUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0.72 },
      uColA: { value: new THREE.Color(0xc8dff0) },
      uColB: { value: new THREE.Color(0x1f3a56) }
    };
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this._cloudUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uColA;
        uniform vec3 uColB;
        varying vec3 vPos;
        float chash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float cnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(chash(i), chash(i + vec2(1,0)), f.x), mix(chash(i + vec2(0,1)), chash(i + vec2(1,1)), f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { v += a * cnoise(p); p *= 2.03; a *= 0.5; }
          return v;
        }
        void main() {
          float r = length(vPos.xz);
          float innerFade = smoothstep(2.05, 4.2, r);
          float outerFade = 1.0 - smoothstep(13.5, 21.8, r);
          vec2 flow = vPos.xz * 0.24 + vec2(uTime * 0.045, -uTime * 0.032);
          float n = fbm(flow + fbm(flow * 1.4 - uTime * 0.02));
          float wisps = smoothstep(0.32, 0.76, n);
          vec3 col = mix(uColB, uColA, wisps);
          float alpha = innerFade * outerFade * wisps * 0.42 * uOpacity;
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    this.seaOfClouds = new THREE.Mesh(geo, mat);
    this.seaOfClouds.position.y = -0.46;
    this.seaOfClouds.renderOrder = 2;
    this.group.add(this.seaOfClouds);
  }

  syncPalette({ mistLight, mistShadow, horizonCol } = {}) {
    if (mistLight && this._cloudUniforms?.uColA) {
      this._cloudUniforms.uColA.value.lerp(mistLight, 0.08);
      if (this._valleyMistUniforms?.uMistLight) this._valleyMistUniforms.uMistLight.value.lerp(mistLight, 0.08);
    }
    if (mistShadow && this._cloudUniforms?.uColB) {
      this._cloudUniforms.uColB.value.lerp(mistShadow, 0.08);
      if (this._valleyMistUniforms?.uMistShadow) this._valleyMistUniforms.uMistShadow.value.lerp(mistShadow, 0.08);
    }
    if (horizonCol && this._horizonMats?.length) {
      for (const hm of this._horizonMats) {
        hm.mat.uniforms.uMistColor.value.lerp(horizonCol, 0.08);
      }
    }
  }

  // Ring 3+ 远景地平线：《千里江山图》式石青/石绿大气散射远山剪影环（单 DrawCall 极轻量）
  _buildDistantInkMountains() {
    this.horizonGroup = new THREE.Group();
    const layers = [
      { radius: 22.0, height: 5.2, col: 0x204d5c, op: 0.46, seed: 1.3 },
      { radius: 32.0, height: 7.4, col: 0x16364d, op: 0.34, seed: 4.7 },
      { radius: 44.0, height: 9.8, col: 0x0e233a, op: 0.24, seed: 8.9 }
    ];
    this._horizonMats = [];

    for (const layer of layers) {
      const segs = this.isMobile ? 64 : 96;
      const geo = new THREE.CylinderGeometry(layer.radius, layer.radius * 1.04, layer.height, segs, 1, true);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y > 0) {
          const ang = Math.atan2(pos.getZ(i), pos.getX(i));
          const ridge = (
            Math.sin(ang * 5.0 + layer.seed) * 0.42 +
            Math.sin(ang * 11.0 - layer.seed * 1.7) * 0.26 +
            Math.cos(ang * 19.0 + layer.seed * 2.3) * 0.14
          );
          pos.setY(i, y * (0.48 + Math.max(0, ridge + 0.45)));
        }
      }
      geo.computeVertexNormals();
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        uniforms: {
          uColor: { value: new THREE.Color(layer.col) },
          uMistColor: { value: new THREE.Color(0x52829c) },
          uOpacity: { value: layer.op }
        },
        vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform vec3 uMistColor;
          uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            // 底部溶入淡青云霭，峰顶呈石青青绿剪影
            float baseMist = smoothstep(0.0, 0.42, vUv.y);
            vec3 col = mix(uMistColor, uColor, smoothstep(0.15, 0.78, vUv.y));
            float topEdge = 1.0 - smoothstep(0.92, 1.0, vUv.y);
            gl_FragColor = vec4(col, baseMist * topEdge * uOpacity);
          }
        `
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = -0.9;
      this.horizonGroup.add(mesh);
      this._horizonMats.push({ mat, baseOp: layer.op });
    }
    this.group.add(this.horizonGroup);
  }

  // 同步前沿未解锁六边形上的「星标雾口」与云团
  syncFrontier(frontierList = [], floatingOrigin = null) {
    const nextKeys = new Set(frontierList.map((f) => f.key));
    for (const [key, entry] of this.gateEntries.entries()) {
      if (!nextKeys.has(key)) {
        disposeObject(entry.group);
        this.gatesGroup.remove(entry.group);
        this.gateEntries.delete(key);
      }
    }

    for (const f of frontierList) {
      const px = f.worldPos.x - (floatingOrigin?.offset?.x || 0);
      const pz = f.worldPos.z - (floatingOrigin?.offset?.z || 0);
      if (this.gateEntries.has(f.key)) {
        const ex = this.gateEntries.get(f.key);
        ex.group.position.set(px, 0.35, pz);
        ex.data = f;
        continue;
      }

      const g = new THREE.Group();
      g.position.set(px, 0.35, pz);

      // 浓云雾障（3 团层叠云雾）
      const cloudSprites = [];
      for (let i = 0; i < 3; i++) {
        const spMat = new THREE.SpriteMaterial({
          map: this.cloudTex,
          color: i === 0 ? 0xd8ecfa : 0x8fb8d6,
          transparent: true,
          opacity: 0.46 - i * 0.08,
          depthWrite: false
        });
        const sp = new THREE.Sprite(spMat);
        const a = i * 2.1;
        sp.position.set(Math.cos(a) * 0.55, 0.05 + i * 0.14, Math.sin(a) * 0.55);
        sp.scale.setScalar(3.6 + i * 0.55);
        g.add(sp);
        cloudSprites.push(sp);
      }

      // 微光星标菱晶 + 脉动星环
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xf6d58e, transparent: true, opacity: 0.92 });
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), beaconMat);
      beacon.scale.set(0.75, 1.45, 0.75);
      beacon.position.y = 0.65;

      const ringGeo = new THREE.RingGeometry(0.32, 0.39, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x7be3f6, transparent: true, opacity: 0.76, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.28;

      // 宽松点击碰撞球
      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(1.15, 8, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.position.y = 0.45;
      hitMesh.userData = { mistGate: true, chunkKey: f.key, q: f.q, r: f.r, hintZh: f.hintZh, hintEn: f.hintEn };

      g.add(beacon, ring, hitMesh);
      this.gatesGroup.add(g);
      this.gateEntries.set(f.key, { group: g, hitMesh, ring, ringMat, beacon, cloudSprites, data: f, phase: (f.q * 1.7 + f.r * 2.3) });
    }

    this.interactTargets = Array.from(this.gateEntries.values()).map((e) => e.hitMesh);
  }

  setHoveredKey(key) {
    this._hoveredKey = key || null;
  }

  // 云海退散仪式动画：浓云如潮水向四周快速消融扩散
  triggerPartingAt(worldX, worldZ) {
    const pg = new THREE.Group();
    pg.position.set(worldX, 0.45, worldZ);
    const puffs = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const mat = new THREE.SpriteMaterial({
        map: this.cloudTex,
        color: i % 2 === 0 ? 0xeaf6ff : 0xf6d58e,
        transparent: true,
        opacity: 0.65,
        depthWrite: false
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(Math.cos(ang) * 0.4, (i % 3) * 0.16, Math.sin(ang) * 0.4);
      sp.scale.setScalar(2.6);
      pg.add(sp);
      puffs.push({ sp, mat, dx: Math.cos(ang), dz: Math.sin(ang) });
    }
    this.partingGroup.add(pg);
    this.partingAnims.push({ group: pg, puffs, age: 0, duration: 1.45 });
  }

  update(time, dt, mountainVis) {
    const vis = mountainVis > 0.04;
    this.group.visible = vis;
    if (!vis) return;

    this._cloudUniforms.uTime.value = time;
    this._cloudUniforms.uOpacity.value = 0.72 * mountainVis;
    if (this._valleyMistUniforms) {
      this._valleyMistUniforms.uTime.value = time;
      this._valleyMistUniforms.uOpacity.value = 0.48 * mountainVis;
    }

    for (const hm of this._horizonMats) {
      hm.mat.uniforms.uOpacity.value = hm.baseOp * mountainVis;
    }

    for (const [key, e] of this.gateEntries.entries()) {
      const hovered = key === this._hoveredKey;
      e.beacon.rotation.y = time * (hovered ? 2.4 : 0.9) + e.phase;
      e.beacon.position.y = 0.65 + Math.sin(time * 2.2 + e.phase) * 0.11;
      const s = hovered ? 1.25 : (1.0 + Math.sin(time * 2.8 + e.phase) * 0.08);
      e.ring.scale.setScalar(s);
      e.ringMat.opacity = (hovered ? 0.96 : 0.62) * mountainVis;
      e.cloudSprites.forEach((sp, i) => {
        sp.position.x = Math.cos(time * 0.18 + i * 2.1 + e.phase) * 0.62;
        sp.position.z = Math.sin(time * 0.16 + i * 2.1 + e.phase) * 0.62;
      });
    }

    for (let i = this.partingAnims.length - 1; i >= 0; i--) {
      const a = this.partingAnims[i];
      a.age += dt;
      const t = Math.min(1, a.age / a.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      for (const p of a.puffs) {
        p.sp.position.x = p.dx * (0.4 + ease * 3.2);
        p.sp.position.z = p.dz * (0.4 + ease * 3.2);
        p.sp.scale.setScalar(2.6 + ease * 2.4);
        p.mat.opacity = 0.65 * (1 - t);
      }
      if (t >= 1) {
        disposeObject(a.group);
        this.partingGroup.remove(a.group);
        this.partingAnims.splice(i, 1);
      }
    }
  }

  dispose() {
    for (const entry of this.gateEntries.values()) disposeObject(entry.group);
    this.gateEntries.clear();
    for (const a of this.partingAnims) disposeObject(a.group);
    this.partingAnims = [];
    disposeObject(this.group);
    this.rootGroup?.remove(this.group);
  }
}

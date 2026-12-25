import * as THREE from 'three';
import { computeKernel } from '../core/ComputeKernel.js';
import { disposeObject } from '../dispose.js';
import { VolumetricCloudSystem } from '../systems/VolumetricCloudSystem.js';

// 无限山脉体积云海 + 6 方位微光「星标雾口」 + 云海退散动画 + Ring 3+《千里江山图》青绿水墨远山剪影环
export class CloudVeilSystem {
  constructor({ rootGroup, cloudTex, particleTex, sharedUniforms = null, qualityTier = 'high', isMobile = false }) {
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

    this.gateEntries = new Map();
    this.partingAnims = [];
    this.interactTargets = [];
    this._hoveredKey = null;

    // 升级为 3A 单通道真 3D 体积云射线步进（无切片、无黑边，360° 立体云海缠绕群峰山腰）
    this.volumetricClouds = new VolumetricCloudSystem({
      parentGroup: this.group,
      mode: 'range',
      seed: 202612,
      sharedUniforms,
      qualityTier,
      isMobile,
      innerRadius: 2.0,
      outerRadius: 21.0,
      baseY: 0.16,
      thickness: 1.86
    });

    this._buildDistantInkMountains();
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

  syncTerrainEnvelope(worldField, floatingOrigin = null) {
    if (!worldField || !this.volumetricClouds?.rebakeTerrainEnvelope) return;
    const ox = floatingOrigin?.offset?.x || 0;
    const oz = floatingOrigin?.offset?.z || 0;
    const originField = worldField.originField || null;
    const epoch = (this._envBakeEpoch = (this._envBakeEpoch || 0) + 1);
    const extent = 15.5;
    const size = 128;

    const fallbackSync = () => {
      if (epoch !== this._envBakeEpoch) return;
      this.volumetricClouds?.rebakeTerrainEnvelope((lx, lz) => {
        const wx = lx + ox;
        const wz = lz + oz;
        const sdf = worldField.sampleOrganicSdf(wx, wz);
        if (sdf > 0.32) return { inside: 0 };

        let topY = worldField.sampleHeight(wx, wz);
        const rOrigin = Math.hypot(wx, wz);
        if (originField?.sampleSurfaceY && rOrigin < 1.94) {
          topY = Math.max(topY, originField.sampleSurfaceY(wx, wz, 3));
        }
        const edgeSoft = sdf < -0.18 ? 1.0 : Math.max(0, (0.32 - sdf) / 0.50);
        const botY = -2.85 * Math.pow(edgeSoft, 0.72) - 0.16;
        return { topY: topY + 0.04, botY, inside: edgeSoft };
      }, extent);
    };

    // 优先在 Rust WASM Web Worker 后台离屏烘焙 128x128 真实群峰高度场（主线程 0 卡顿），失败或无 Worker 环境自动降级 JS
    computeKernel.bakeRangeTerrainEnvelopeAsync({ worldField, floatingOrigin, extent, size }).then((res) => {
      if (epoch !== this._envBakeEpoch || !this.volumetricClouds) return;
      if (res?.rgba) {
        // 原点核心区域（r < 1.94，仅占 ~140 像素）与主山实测表面取 max，确保主山顶峰高度精确无缝
        if (originField?.sampleSurfaceY) {
          const rgba = res.rgba;
          const inv = 1 / (size - 1);
          const minPx = Math.max(0, Math.floor((( -1.96 - ox) / extent * 0.5 + 0.5) * (size - 1)));
          const maxPx = Math.min(size - 1, Math.ceil((( 1.96 - ox) / extent * 0.5 + 0.5) * (size - 1)));
          const minPy = Math.max(0, Math.floor((( -1.96 - oz) / extent * 0.5 + 0.5) * (size - 1)));
          const maxPy = Math.min(size - 1, Math.ceil((( 1.96 - oz) / extent * 0.5 + 0.5) * (size - 1)));
          for (let py = minPy; py <= maxPy; py++) {
            const wz = (py * inv * 2 - 1) * extent + oz;
            for (let px = minPx; px <= maxPx; px++) {
              const wx = (px * inv * 2 - 1) * extent + ox;
              if (Math.hypot(wx, wz) >= 1.94) continue;
              const oy = originField.sampleSurfaceY(wx, wz, 3) + 0.04;
              const byteOy = Math.round(Math.max(0, Math.min(1, (oy - (-3.8)) / (3.0 - (-3.8)))) * 255);
              const idx = (py * size + px) * 4;
              if (byteOy > rgba[idx]) rgba[idx] = byteOy;
              if (rgba[idx + 2] < 255) rgba[idx + 2] = 255;
            }
          }
        }
        this.volumetricClouds.applyTerrainEnvelopeBytes(res.rgba, res.size, extent);
      } else {
        fallbackSync();
      }
    }).catch(() => fallbackSync());
  }

  syncPalette({ mistLight, mistShadow, horizonCol, sunDir } = {}) {
    this.volumetricClouds?.syncPalette({
      litCol: mistLight,
      shadowCol: mistShadow,
      sunDir
    });
    if (horizonCol && this._horizonMats?.length) {
      for (const hm of this._horizonMats) {
        hm.mat.uniforms.uMistColor.value.lerp(horizonCol, 0.08);
      }
    }
  }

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

      const cloudSprites = [];
      for (let i = 0; i < 3; i++) {
        const spMat = new THREE.SpriteMaterial({
          map: this.cloudTex,
          color: i === 0 ? 0xd8ecfa : 0x8fb8d6,
          transparent: true,
          opacity: 0.44 - i * 0.08,
          depthWrite: false
        });
        const sp = new THREE.Sprite(spMat);
        const a = i * 2.1;
        sp.position.set(Math.cos(a) * 0.55, 0.05 + i * 0.14, Math.sin(a) * 0.55);
        sp.scale.setScalar(3.5 + i * 0.55);
        g.add(sp);
        cloudSprites.push(sp);
      }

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

    this.volumetricClouds?.update(time, 1, mountainVis);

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
    this.volumetricClouds?.dispose();
    for (const entry of this.gateEntries.values()) disposeObject(entry.group);
    this.gateEntries.clear();
    for (const a of this.partingAnims) disposeObject(a.group);
    this.partingAnims = [];
    disposeObject(this.group);
    this.rootGroup?.remove(this.group);
  }
}

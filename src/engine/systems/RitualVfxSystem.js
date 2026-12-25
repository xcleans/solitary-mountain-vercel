import * as THREE from 'three';
import { disposeObject } from '../dispose.js';

// 仪式与交互特效子系统：蒲公英问风、漂流灯、流星雨、地脉古琴、双生星、彗星同频、虫洞跃迁
export class RitualVfxSystem {
  constructor({ scene, rootGroup, state, particleTex, cloudTex, callbacks, timeUniform }) {
    this.scene = scene;
    this.rootGroup = rootGroup;
    this.state = state;
    this.particleTex = particleTex;
    this.cloudTex = cloudTex;
    this.callbacks = callbacks;
    this._timeUniform = timeUniform || { value: 0 };

    this.peakY = 1.95;
    this.peakPos = { x: 0, y: 1.95, z: 0 };
    this.dandelionState = 'idle';
    this.dandelionCharge = 0;
    this.dandelionGlowBoost = 0;

    this.floatingLanterns = [];
    this.dandelionBursts = [];
    this.dandelionReturnSeeds = [];
    this.peakRipples = [];
    this.touchParticles = [];
    this.meteors = [];
    this.pendingTwinStar = null;
    this.pendingTwinStarGroup = null;
    this._cometSyncRemain = 0;
    this._cometSyncTotal = 15;
    this._lastCometSyncHour = '';

    this._buildDandelionBloom();
    this._buildLeyLinesAndVoidCloud();
    this._buildAntiGravityDebris();
    this._buildPeriodicComet();
    this._buildFoldSeamRing();
    this._buildWormholeTunnel();
  }

  syncPeak(peakY, peakPos) {
    this.peakY = peakY || 1.95;
    this.peakPos = peakPos || { x: 0, y: this.peakY, z: 0 };
    if (this.dandelionBloom) {
      this.dandelionBloom.position.set(this.peakPos.x, this.peakPos.y - 0.04, this.peakPos.z);
    }
  }

  _buildDandelionBloom() {
    this.dandelionBloom = new THREE.Group();
    this.dandelionBloom.position.set(this.peakPos.x, this.peakPos.y - 0.04, this.peakPos.z);

    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.012, 0.48, 6),
      new THREE.MeshBasicMaterial({ color: 0xe6f2ff, transparent: true, opacity: 0.8 })
    );
    stem.position.y = 0.24;

    const headGroup = new THREE.Group();
    headGroup.position.y = 0.52;

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfef3c7 })
    );
    core.userData = { touchType: 'summit' };
    const summitHit = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 8, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    summitHit.userData = { touchType: 'summit' };
    headGroup.add(core, summitHit);

    const segPts = [];
    for (let i = 0; i < 32; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / 32);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const r = 0.24;
      segPts.push(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta))
      );
    }
    const fluffLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(segPts),
      new THREE.LineBasicMaterial({ color: 0xfff8dc, transparent: true, opacity: 0.82 })
    );
    headGroup.add(fluffLines);

    const auraMat = new THREE.SpriteMaterial({
      map: this.particleTex,
      color: 0xf6d58e,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const aura = new THREE.Sprite(auraMat);
    aura.scale.setScalar(0.85);
    headGroup.add(aura);

    this.dandelionBloom.add(stem, headGroup);
    this.dandelionHead = headGroup;
    this.dandelionAuraMat = auraMat;
    this.dandelionBloom.scale.setScalar(0.001);
    this.dandelionBloom.visible = false;
    this.rootGroup.add(this.dandelionBloom);
  }

  _buildLeyLinesAndVoidCloud() {
    this.leyGroup = new THREE.Group();
    this.leyHitGroup = new THREE.Group();
    this.leyStrings = [];
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitGeo = new THREE.CylinderGeometry(0.14, 0.12, 2.3, 6);

    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2;
      const basePts = [];
      const arr = new Float32Array(13 * 3);
      const tArr = new Float32Array(13);
      for (let k = 0; k <= 12; k++) {
        const t = k / 12;
        const r = (1 - t) * 0.68 + 0.08;
        const bx = Math.cos(angle + t * 0.62) * r;
        const by = -1.38 - t * 1.48;
        const bz = Math.sin(angle + t * 0.62) * r;
        basePts.push({ x: bx, y: by, z: bz, t });
        arr[k * 3] = bx;
        arr[k * 3 + 1] = by;
        arr[k * 3 + 2] = bz;
        tArr[k] = t;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      geo.setAttribute('aT', new THREE.BufferAttribute(tArr, 1));
      const uniforms = {
        uColor: { value: new THREE.Color(0x7be3f6) },
        uOpacity: { value: 0.24 },
        uTime: this._timeUniform,
        uPhase: { value: i * 0.91 },
        uPluck: { value: 0.0 }
      };
      const mat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          attribute float aT;
          varying float vT;
          void main() {
            vT = aT;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uTime;
          uniform float uPhase;
          uniform float uPluck;
          varying float vT;
          void main() {
            // 首尾柔滑渐隐 + 向下微流光脉冲（如蚕丝光脉自然垂落消融）
            float endFade = smoothstep(0.0, 0.16, vT) * pow(max(0.0, 1.0 - vT), 0.85);
            float pulse = 0.72 + 0.28 * sin(vT * 9.0 - uTime * 2.1 + uPhase);
            float a = uOpacity * endFade * (pulse + uPluck * 0.65);
            if (a < 0.004) discard;
            vec3 col = mix(uColor, vec3(1.0, 0.94, 0.76), clamp(uPluck * 0.9 + (1.0 - vT) * 0.18, 0.0, 1.0));
            gl_FragColor = vec4(col, clamp(a, 0.0, 0.95));
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const line = new THREE.Line(geo, mat);
      this.leyGroup.add(line);

      const mid = basePts[5];
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.position.set(mid.x, mid.y, mid.z);
      hitMesh.userData = { leyIdx: i };
      this.leyHitGroup.add(hitMesh);

      this.leyStrings.push({ idx: i, angle, basePts, geo, mat, uniforms, line, pluck: 0, lastPluckMs: 0 });
    }
    this.rootGroup.add(this.leyGroup, this.leyHitGroup);

    const ringGeo = new THREE.PlaneGeometry(5.2, 5.2);
    this.voidHaloMat = new THREE.MeshBasicMaterial({
      color: 0x7be3f6,
      map: this.cloudTex,
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.voidHalo = new THREE.Mesh(ringGeo, this.voidHaloMat);
    this.voidHalo.rotation.x = -Math.PI / 2;
    this.voidHalo.position.y = -3.45;
    this.rootGroup.add(this.voidHalo);
  }

  _buildAntiGravityDebris() {
    const count = 90;
    const pos = new Float32Array(count * 3);
    this.debrisData = [];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.4 + Math.random() * 2.4;
      const y = -3.2 + Math.random() * 4.5;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = Math.sin(a) * r;
      this.debrisData.push({ a, r, y, speed: 0.16 + Math.random() * 0.32 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.debrisMat = new THREE.PointsMaterial({
      color: 0xf6d58e,
      size: 0.09,
      map: this.particleTex,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.debrisPoints = new THREE.Points(geo, this.debrisMat);
    this.rootGroup.add(this.debrisPoints);
  }

  _buildPeriodicComet() {
    this.cometGroup = new THREE.Group();
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xe0f7ff })
    );
    const comaMat = new THREE.SpriteMaterial({
      map: this.particleTex,
      color: 0x7be3f6,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const coma = new THREE.Sprite(comaMat);
    coma.scale.setScalar(1.9);

    const tailCount = 44;
    const tPos = new Float32Array(tailCount * 3);
    const tCols = new Float32Array(tailCount * 3);
    const cHead = new THREE.Color(0x7be3f6);
    const cTail = new THREE.Color(0xf6d58e);
    const tmp = new THREE.Color();
    for (let i = 0; i < tailCount; i++) {
      const f = i / (tailCount - 1);
      tPos[i * 3] = -f * 7.5 + Math.sin(i * 1.7) * f * 0.45;
      tPos[i * 3 + 1] = f * 2.2 + Math.cos(i * 2.1) * f * 0.35;
      tPos[i * 3 + 2] = -f * 2.8 + Math.sin(i * 2.5) * f * 0.4;
      tmp.copy(cHead).lerp(cTail, f);
      const fade = 1 - f * 0.82;
      tCols[i * 3] = tmp.r * fade;
      tCols[i * 3 + 1] = tmp.g * fade;
      tCols[i * 3 + 2] = tmp.b * fade;
    }
    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
    tGeo.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
    this.cometTailMat = new THREE.PointsMaterial({
      size: 0.52,
      map: this.particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.cometGroup.add(head, coma, new THREE.Points(tGeo, this.cometTailMat));
    this.cometComaMat = comaMat;
    this.scene.add(this.cometGroup);
  }

  _buildFoldSeamRing() {
    // 双季双缝流光星尘带：用贴合山脊中轴 (x ≈ 0) 的微光粒子帷幕替代旧版生硬金色几何圆环，柔和自然无违和圆圈
    const cnt = 52;
    const pos = new Float32Array(cnt * 3);
    const cols = new Float32Array(cnt * 3);
    const cGold = new THREE.Color(0xffe19c);
    const cCyan = new THREE.Color(0x8ae9ff);
    this._foldMoteSeeds = [];
    for (let i = 0; i < cnt; i++) {
      const t = i / (cnt - 1);
      const z = (t * 2 - 1) * 1.95;
      const archY = Math.cos((t - 0.5) * Math.PI) * 1.65 - 0.15 + ((i * 37) % 100) / 100 * 0.55;
      const xOff = (((i * 29) % 100) / 100 - 0.5) * 0.16;
      pos[i * 3] = xOff;
      pos[i * 3 + 1] = archY;
      pos[i * 3 + 2] = z;
      const c = i % 3 === 0 ? cCyan : cGold;
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
      this._foldMoteSeeds.push({ baseY: archY, z, xOff, ph: i * 0.67, sp: 0.7 + (i % 4) * 0.25 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.14,
      map: this.particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.foldRing = new THREE.Points(geo, mat);
    this.foldRing.visible = false;
    this.rootGroup.add(this.foldRing);
  }

  _buildWormholeTunnel() {
    this.wormholeGroup = new THREE.Group();
    const count = 560;
    const pos = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const cGold = new THREE.Color(0xf6d58e);
    const cCyan = new THREE.Color(0x7be3f6);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.55 + Math.random() * 3.4;
      const z = -1.2 - Math.random() * 14;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = Math.sin(a) * r;
      pos[i * 3 + 2] = z;
      const c = i % 3 === 0 ? cCyan : cGold;
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.wormholeMat = new THREE.PointsMaterial({
      size: 0.28,
      map: this.particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.wormholePoints = new THREE.Points(geo, this.wormholeMat);
    this.wormholeGroup.add(this.wormholePoints);

    this.wormholeRings = [];
    for (let k = 0; k < 3; k++) {
      const ringGeo = new THREE.RingGeometry(1.15 + k * 0.55, 1.24 + k * 0.55, 48);
      const ringMat = new THREE.MeshBasicMaterial({
        color: k === 1 ? 0x7be3f6 : 0xf6d58e,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const mesh = new THREE.Mesh(ringGeo, ringMat);
      mesh.position.z = -3.2 - k * 1.4;
      this.wormholeGroup.add(mesh);
      this.wormholeRings.push({ mesh, mat: ringMat, phase: k * 0.33 });
    }

    const tunnelGeo = new THREE.CylinderGeometry(3.2, 0.72, 18, 28, 1, true);
    tunnelGeo.rotateX(Math.PI / 2);
    this.wormholeTunnelMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this._timeUniform,
        uFlash: { value: 0.0 }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uFlash;
        void main() {
          float streak = sin(vUv.x * 56.5 + sin(vUv.y * 12.0 - uTime * 9.0) * 1.4) * 0.5 + 0.5;
          float pulse = sin(vUv.y * 18.0 - uTime * 15.0) * 0.5 + 0.5;
          vec3 col = mix(vec3(0.32, 0.80, 1.0), vec3(0.98, 0.85, 0.55), pulse);
          float edge = sin(vUv.y * 3.14159);
          gl_FragColor = vec4(col * 1.3, (0.3 + streak * 0.7) * edge * uFlash * 0.68);
        }
      `
    });
    this.wormholeTunnel = new THREE.Mesh(tunnelGeo, this.wormholeTunnelMat);
    this.wormholeTunnel.position.z = -9.0;
    this.wormholeGroup.add(this.wormholeTunnel);
    this.scene.add(this.wormholeGroup);
  }

  setDandelionState(nextState) {
    this.dandelionState = nextState;
    if (nextState === 'ready' || nextState === 'charging') {
      this.dandelionBloom.visible = true;
    } else if (nextState === 'idle' || nextState === 'listening') {
      this.dandelionCharge = 0;
    }
  }

  setDandelionCharge(pct01) {
    this.dandelionCharge = Math.max(0, Math.min(1, pct01));
  }

  launchDandelionSeeds() {
    this.dandelionState = 'listening';
    this.dandelionCharge = 0;
    this.dandelionBloom.visible = false;
    this.spawnPeakRipple(0xf6d58e, new THREE.Vector3(this.peakPos.x, this.peakY + 0.32, this.peakPos.z), 1.15);
    this.spawnPeakRipple(0x7be3f6, new THREE.Vector3(this.peakPos.x, this.peakY + 0.24, this.peakPos.z), 0.78);

    const count = 68;
    const pos = new Float32Array(count * 3);
    const vels = [];
    const baseY = this.peakY + 0.48;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spread = 0.04 + Math.random() * 0.14;
      pos[i * 3] = Math.cos(a) * spread;
      pos[i * 3 + 1] = baseY + (Math.random() - 0.5) * 0.14;
      pos[i * 3 + 2] = Math.sin(a) * spread;
      vels.push({
        vx: Math.cos(a) * (0.015 + Math.random() * 0.035),
        vy: 0.025 + Math.random() * 0.042,
        vz: Math.sin(a) * (0.015 + Math.random() * 0.035),
        swirl: (Math.random() - 0.5) * 0.035,
        phase: Math.random() * Math.PI * 2
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfff3d1,
      size: 0.22,
      map: this.particleTex,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const points = new THREE.Points(geo, mat);
    this.rootGroup.add(points);
    this.dandelionBursts.push({ points, vels, life: 0, maxLife: 4.2 });
  }

  receiveDandelionReply(onLanded) {
    this.dandelionState = 'landing';
    const group = new THREE.Group();
    const core = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.particleTex,
        color: 0xfef08a,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    core.scale.setScalar(0.55);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.cloudTex,
        color: 0xf6d58e,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    halo.scale.setScalar(1.35);

    group.add(core, halo);
    group.position.set(2.2, this.peakY + 6.2, 1.4);
    this.rootGroup.add(group);

    this.dandelionReturnSeeds.push({
      group,
      progress: 0,
      duration: 1.25,
      startY: this.peakY + 6.2,
      endY: this.peakY + 0.35,
      onLanded
    });
  }

  spawnPeakRipple(colorHex = 0xf6d58e, origin = null, opacity = 0.82) {
    const geo = new THREE.RingGeometry(0.14, 0.21, 48);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    if (origin) mesh.position.set(origin.x, origin.y + 0.08, origin.z);
    else mesh.position.set(0, this.peakY + 0.25, 0);
    this.rootGroup.add(mesh);
    this.peakRipples.push({ mesh, mat, life: 0, baseOp: opacity });
  }

  spawnTouchLeaves(origin, colorHex = 0xfbcfe8) {
    const count = 12;
    const pos = new Float32Array(count * 3);
    const vels = [];
    for (let i = 0; i < count; i++) {
      pos[i * 3] = origin.x + (Math.random() - 0.5) * 0.24;
      pos[i * 3 + 1] = origin.y + 0.12 + Math.random() * 0.2;
      pos[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.24;
      vels.push({
        vx: (Math.random() - 0.5) * 0.016,
        vy: -0.006 - Math.random() * 0.01,
        vz: (Math.random() - 0.5) * 0.016,
        phase: Math.random() * Math.PI * 2
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: colorHex,
      size: 0.11,
      map: this.particleTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const pts = new THREE.Points(geo, mat);
    this.rootGroup.add(pts);
    this.touchParticles.push({ pts, mat, vels, life: 0, maxLife: 1.9 });
  }

  spawnLantern() {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffc978 })
    );
    mesh.position.set((Math.random() - 0.5) * 0.6, 1.4, (Math.random() - 0.5) * 0.6);
    this.rootGroup.add(mesh);
    this.floatingLanterns.push({ mesh, life: 0 });
  }

  spawnMeteorShower() {
    this.spawnPeakRipple(0xf6d58e, new THREE.Vector3(this.peakPos.x, this.peakY + 0.25, this.peakPos.z), 1.1);
    for (let i = 0; i < 8; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(-1.8, 0.9, 0)]);
      const mat = new THREE.LineBasicMaterial({ color: i % 2 === 0 ? 0xffe4a8 : 0x7be3f6, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending });
      const line = new THREE.Line(geo, mat);
      line.position.set(5 + Math.random() * 6, 4 + Math.random() * 4, -4 - Math.random() * 6);
      this.scene.add(line);
      this.meteors.push({ line, speed: 0.22 + Math.random() * 0.14, life: 0 });
    }
  }

  setPendingTwinStar(pulse) {
    if (this.pendingTwinStarGroup) {
      disposeObject(this.pendingTwinStarGroup);
      this.rootGroup.remove(this.pendingTwinStarGroup);
      this.pendingTwinStarGroup = null;
    }
    this.pendingTwinStar = pulse || null;
    if (!pulse) return;

    const grp = new THREE.Group();
    grp.position.set(1.55, (this.peakY || 1.7) + 0.72, 0.35);

    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0xfff6d1 })
    );
    const haloMat = new THREE.SpriteMaterial({
      map: this.particleTex,
      color: 0xf6d58e,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(0.75);

    const tailPts = [];
    for (let i = 0; i <= 14; i++) {
      const f = i / 14;
      tailPts.push(new THREE.Vector3(-f * 0.75, f * 0.32 - f * f * 0.12, -f * 0.25));
    }
    const tailLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(tailPts),
      new THREE.LineBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.65 })
    );

    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 8, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    core.userData = { touchType: 'twin_star' };
    hit.userData = { touchType: 'twin_star' };

    grp.add(core, halo, tailLine, hit);
    grp.userData = { halo, haloMat, core };
    this.rootGroup.add(grp);
    this.pendingTwinStarGroup = grp;
  }

  triggerCometSync(durationSec = 15) {
    this._cometSyncTotal = durationSec;
    this._cometSyncRemain = durationSec;
    this.callbacks.onCometSyncStart?.();
  }

  handleLeyHover(raycaster, nowMs) {
    if (!this.leyHitGroup || !this.leyStrings?.length || !this.leyGroup?.visible) return false;
    const hits = raycaster.intersectObjects(this.leyHitGroup.children, false);
    if (!hits.length) return false;
    const leyIdx = hits[0].object.userData?.leyIdx;
    const str = this.leyStrings[leyIdx];
    if (!str || nowMs - str.lastPluckMs < 240) return false;

    str.lastPluckMs = nowMs;
    str.pluck = 1.0;
    const mid = str.basePts[6];
    this.spawnTouchLeaves(new THREE.Vector3(mid.x, mid.y, mid.z), 0xf6d58e);
    this.callbacks.onLeyPluck?.(leyIdx);
    return true;
  }

  update({ time, dir, sl, mountainVis, cosmicWebVis, isCosmicSkyStyle, seasonA, breathMain, breathHalo, breathDebris, camera, foldActive, stargazeBlend = 0 }) {
    const s = this.state;
    this._timeUniform.value = time;

    // 7 根地脉光丝拨弦与呼吸（近景保留抚弦奏古琴；一旦开始缩小拉远或仰望观星，立刻平滑淡出保持纯净画面）
    const leyZoomFade = Math.max(0, Math.min(1, (sl + 0.82) / 0.42));
    const leyVis = mountainVis * leyZoomFade * (1 - stargazeBlend);
    const techVis = isCosmicSkyStyle ? 1 : 0.38;
    const baseLeyOp = (0.20 + breathMain * 0.24) * leyVis * techVis;
    const leyColorObj = new THREE.Color(seasonA.leyHex);
    const pluckGoldObj = new THREE.Color(0xfef3c7);
    if (this.leyGroup) this.leyGroup.visible = leyVis > 0.015;
    for (const str of this.leyStrings) {
      if (str.pluck > 0.005) {
        str.pluck *= 0.94;
        const arr = str.geo.attributes.position.array;
        const perpX = -Math.sin(str.angle);
        const perpZ = Math.cos(str.angle);
        for (let k = 0; k < str.basePts.length; k++) {
          const bp = str.basePts[k];
          const env = Math.sin(bp.t * Math.PI);
          const disp = env * Math.sin(time * 44.0 + str.idx * 1.4) * str.pluck * 0.14;
          arr[k * 3] = bp.x + perpX * disp;
          arr[k * 3 + 1] = bp.y;
          arr[k * 3 + 2] = bp.z + perpZ * disp;
        }
        str.geo.attributes.position.needsUpdate = true;
      }
      if (str.uniforms) {
        str.uniforms.uColor.value.copy(leyColorObj).lerp(pluckGoldObj, Math.min(1, str.pluck * 1.2));
        str.uniforms.uOpacity.value = Math.min(0.95, baseLeyOp * 0.85 + str.pluck * 0.72 * leyVis);
        str.uniforms.uPluck.value = str.pluck;
      } else {
        str.mat.color.copy(leyColorObj).lerp(pluckGoldObj, Math.min(1, str.pluck * 1.2));
        str.mat.opacity = Math.min(1, baseLeyOp + str.pluck * 0.78 * leyVis);
      }
    }
    this.voidHaloMat.opacity = (0.05 + breathHalo * 0.10) * mountainVis * (isCosmicSkyStyle ? 1 : 0);
    this.voidHalo.scale.setScalar(0.94 + breathHalo * 0.18);

    // 反重力浮尘
    if (this.debrisPoints) {
      const dPos = this.debrisPoints.geometry.attributes.position;
      for (let i = 0; i < this.debrisData.length; i++) {
        const d = this.debrisData[i];
        d.a += 0.004 * d.speed * dir;
        d.y += 0.004 * d.speed * dir;
        if (d.y > 2.2) d.y = -3.2;
        if (d.y < -3.3) d.y = 2.0;
        dPos.setXYZ(i, Math.cos(d.a) * d.r, d.y + (breathDebris - 0.5) * 0.25, Math.sin(d.a) * d.r);
      }
      dPos.needsUpdate = true;
      this.debrisMat.opacity = (0.28 + breathDebris * 0.34) * mountainVis * techVis;
    }

    // 折缝环
    if (this.foldRing) {
      const targetOp = foldActive ? 0.78 * mountainVis : 0;
      this.foldRing.material.opacity += (targetOp - this.foldRing.material.opacity) * 0.1;
      this.foldRing.visible = this.foldRing.material.opacity > 0.01;
      if (this.foldRing.visible && this._foldMoteSeeds) {
        const arr = this.foldRing.geometry.attributes.position.array;
        for (let i = 0; i < this._foldMoteSeeds.length; i++) {
          const sd = this._foldMoteSeeds[i];
          const y = sd.baseY + Math.sin(time * sd.sp * dir + sd.ph) * 0.18;
          const x = sd.xOff + Math.sin(y * 2.2 + time * 1.4) * 0.06;
          arr[i * 3] = x;
          arr[i * 3 + 1] = y;
          arr[i * 3 + 2] = sd.z + Math.cos(time * 0.45 + sd.ph) * 0.06;
        }
        this.foldRing.geometry.attributes.position.needsUpdate = true;
      }
    }

    // 蒲公英凝结与蓄力微颤
    if (this.dandelionGlowBoost > 0.005) this.dandelionGlowBoost *= 0.96;
    else this.dandelionGlowBoost = 0;
    if (this.dandelionBloom) {
      const wantShow = this.dandelionState === 'ready' || this.dandelionState === 'charging' || this.dandelionGlowBoost > 0.05;
      const targetS = wantShow ? (1.0 + this.dandelionCharge * 0.25 + this.dandelionGlowBoost * 0.18) : 0.001;
      const curS = this.dandelionBloom.scale.x;
      const nextS = curS + (targetS - curS) * 0.14;
      this.dandelionBloom.scale.setScalar(nextS);
      this.dandelionBloom.visible = nextS > 0.02;
      if (this.dandelionBloom.visible) {
        const tremble = this.dandelionCharge * 0.055;
        this.dandelionHead.position.x = Math.sin(time * 42) * tremble;
        this.dandelionHead.position.z = Math.cos(time * 38) * tremble;
        this.dandelionAuraMat.opacity = 0.5 + this.dandelionCharge * 0.45 + Math.sin(time * 4) * 0.12;
      }
    }

    // 整点 15 秒星海彗星同频 + 28 天周期彗星
    const nowDate = new Date();
    const hourStamp = `${nowDate.getFullYear()}-${nowDate.getMonth()}-${nowDate.getDate()}-${nowDate.getHours()}`;
    if (nowDate.getMinutes() === 0 && nowDate.getSeconds() < 15 && this._lastCometSyncHour !== hourStamp) {
      this._lastCometSyncHour = hourStamp;
      this.triggerCometSync(15);
    }
    let cometSyncIntensity = 0;
    if (this._cometSyncRemain > 0) {
      this._cometSyncRemain = Math.max(0, this._cometSyncRemain - 0.016);
      const prog = 1 - this._cometSyncRemain / Math.max(1, this._cometSyncTotal || 15);
      cometSyncIntensity = Math.sin(prog * Math.PI);
      const sweepSpan = sl < -1.2 ? 260 : 28;
      this.cometGroup.position.set(
        (prog - 0.5) * sweepSpan,
        (sl < -1.2 ? 32 : 7.2) + Math.sin(prog * Math.PI) * (sl < -1.2 ? 18 : 3.2),
        (sl < -1.2 ? -45 : -10) - Math.cos(prog * Math.PI) * 14
      );
      this.cometGroup.rotation.y = 0.22;
      this.cometGroup.scale.setScalar((sl < -1.2 ? 5.2 : 1.35) * (0.85 + cometSyncIntensity * 0.35));
      this.cometGroup.visible = true;
      this.cometComaMat.opacity = 0.98 * cometSyncIntensity;
      this.cometTailMat.opacity = 0.95 * cometSyncIntensity;
    } else if (this.cometGroup) {
      const cyclePos = (((s.day - 1) % 28) / 28) * Math.PI * 2 + time * 0.015 * dir;
      const nearPerihelion = 1 - Math.min(1, Math.abs(((s.day - 1) % 28) - 14) / 14);
      const cometR = sl < -1.2 ? 72 : 17.5;
      const cometScale = sl < -1.2 ? 3.2 : 0.72;
      this.cometGroup.position.set(
        Math.cos(cyclePos) * cometR,
        (sl < -1.2 ? 16 : 6.4) + Math.sin(cyclePos * 2) * (sl < -1.2 ? 10 : 2.2),
        Math.sin(cyclePos) * cometR - (sl < -1.2 ? 0 : 8)
      );
      this.cometGroup.rotation.y = -cyclePos + Math.PI / 2;
      this.cometGroup.scale.setScalar(cometScale);
      const cometVis = (0.38 + nearPerihelion * 0.62) * (1 - cosmicWebVis * 0.85);
      this.cometGroup.visible = cometVis > 0.05;
      this.cometComaMat.opacity = cometVis * 0.85;
      this.cometTailMat.opacity = cometVis * 0.72;
    }

    // 漂流灯 / 蒲公英种子 / 回响光籽 / 涟漪 / 落叶 / 流星 / 双生星
    for (let i = this.floatingLanterns.length - 1; i >= 0; i--) {
      const l = this.floatingLanterns[i];
      l.life += 0.016;
      l.mesh.position.y += 0.022;
      l.mesh.position.x += Math.sin(time * 2 + i) * 0.005;
      if (l.life > 5) {
        disposeObject(l.mesh);
        this.rootGroup.remove(l.mesh);
        this.floatingLanterns.splice(i, 1);
      }
    }

    for (let i = this.dandelionBursts.length - 1; i >= 0; i--) {
      const b = this.dandelionBursts[i];
      b.life += 0.016;
      const p = b.points.geometry.attributes.position;
      for (let k = 0; k < b.vels.length; k++) {
        const v = b.vels[k];
        p.setXYZ(
          k,
          p.getX(k) + v.vx + Math.sin(time * 2.2 + v.phase) * 0.012,
          p.getY(k) + v.vy,
          p.getZ(k) + v.vz + Math.cos(time * 2.0 + v.phase) * 0.012
        );
      }
      p.needsUpdate = true;
      b.points.material.opacity = Math.max(0, 1 - b.life / b.maxLife);
      if (b.life > b.maxLife) {
        disposeObject(b.points);
        this.rootGroup.remove(b.points);
        this.dandelionBursts.splice(i, 1);
      }
    }

    for (let i = this.dandelionReturnSeeds.length - 1; i >= 0; i--) {
      const rs = this.dandelionReturnSeeds[i];
      rs.progress += 0.016 / rs.duration;
      const t = Math.min(1, rs.progress);
      const ease = 1 - Math.pow(1 - t, 3);
      const spiralR = (1 - ease) * 2.1;
      const angle = (1 - ease) * Math.PI * 2.4;
      rs.group.position.set(Math.cos(angle) * spiralR, rs.startY + (rs.endY - rs.startY) * ease, Math.sin(angle) * spiralR);
      if (t >= 1) {
        disposeObject(rs.group);
        this.rootGroup.remove(rs.group);
        this.dandelionReturnSeeds.splice(i, 1);
        this.spawnPeakRipple(0xf6d58e, null, 0.9);
        this.dandelionState = 'idle';
        rs.onLanded?.();
      }
    }

    for (let i = this.peakRipples.length - 1; i >= 0; i--) {
      const rp = this.peakRipples[i];
      rp.life += 0.016;
      const t = rp.life / 1.1;
      rp.mesh.scale.setScalar(1 + t * 5.2);
      rp.mat.opacity = Math.max(0, (rp.baseOp ?? 0.9) * (1 - t));
      if (t >= 1) {
        disposeObject(rp.mesh);
        this.rootGroup.remove(rp.mesh);
        this.peakRipples.splice(i, 1);
      }
    }

    if (this.pendingTwinStarGroup) {
      const showStar = !s.expeditionTarget && !s.gazingTarget && !s.visitingTarget && mountainVis > 0.05;
      this.pendingTwinStarGroup.visible = showStar;
      if (showStar) {
        this.pendingTwinStarGroup.position.y = (this.peakY || 1.7) + 0.72 + Math.sin(time * 2.4) * 0.09;
        this.pendingTwinStarGroup.userData.core.rotation.y += 0.025;
        const pulse = 0.72 + Math.sin(time * 3.8) * 0.22;
        this.pendingTwinStarGroup.userData.halo.scale.setScalar(0.68 + pulse * 0.26);
        this.pendingTwinStarGroup.userData.haloMat.opacity = pulse * mountainVis;
      }
    }

    for (let i = this.touchParticles.length - 1; i >= 0; i--) {
      const tp = this.touchParticles[i];
      tp.life += 0.016;
      const p = tp.pts.geometry.attributes.position;
      for (let k = 0; k < tp.vels.length; k++) {
        const v = tp.vels[k];
        p.setXYZ(
          k,
          p.getX(k) + v.vx + Math.sin(time * 3 + v.phase) * 0.004,
          p.getY(k) + v.vy,
          p.getZ(k) + v.vz + Math.cos(time * 2.6 + v.phase) * 0.004
        );
      }
      p.needsUpdate = true;
      tp.mat.opacity = Math.max(0, 0.9 * (1 - tp.life / tp.maxLife));
      if (tp.life >= tp.maxLife) {
        disposeObject(tp.pts);
        this.rootGroup.remove(tp.pts);
        this.touchParticles.splice(i, 1);
      }
    }

    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.life += 0.016;
      m.line.position.x -= m.speed;
      m.line.position.y -= m.speed * 0.5;
      m.line.material.opacity = Math.max(0, 1 - m.life / 1.8);
      if (m.life > 1.8) {
        disposeObject(m.line);
        this.scene.remove(m.line);
        this.meteors.splice(i, 1);
      }
    }

    const wf = Math.max(0, Math.min(1, s.wormholeFlash || 0));
    if (this.wormholeGroup) {
      this.wormholeGroup.visible = wf > 0.008;
      if (this.wormholeGroup.visible) {
        this.wormholeGroup.position.copy(camera.position);
        this.wormholeGroup.quaternion.copy(camera.quaternion);
        this.wormholeMat.opacity = Math.min(1, wf * 1.05);
        this.wormholePoints.rotation.z += 0.095 * dir;
        this.wormholePoints.position.z = (1 - wf) * 6.5;
        const sc = 0.72 + (1 - wf) * 0.75;
        this.wormholePoints.scale.set(sc, sc, 1);
        for (const wr of this.wormholeRings) {
          const pulse = ((1 - wf) + wr.phase) % 1;
          wr.mat.opacity = wf * (1 - pulse) * 0.72;
          wr.mesh.scale.setScalar(0.55 + pulse * 2.2);
        }
        if (this.wormholeTunnel && this.wormholeTunnelMat) {
          this.wormholeTunnelMat.uniforms.uFlash.value = wf;
          this.wormholeTunnel.rotation.z += 0.055 * dir;
        }
      }
    }

    return cometSyncIntensity;
  }

  dispose() {
    disposeObject(this.dandelionBloom);
    disposeObject(this.leyGroup);
    disposeObject(this.leyHitGroup);
    disposeObject(this.voidHalo);
    disposeObject(this.debrisPoints);
    disposeObject(this.cometGroup);
    disposeObject(this.foldRing);
    disposeObject(this.wormholeGroup);
    if (this.pendingTwinStarGroup) disposeObject(this.pendingTwinStarGroup);
  }
}

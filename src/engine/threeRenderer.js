import * as THREE from 'three';
import { getOppositeSeasonProfile, getSeasonProfile, mulberry32 } from './seasons.js';

// 构造低多边形浮山几何体（上方层峦 + 下方倒锥悬空山根 + 顶点高度/坡度属性）
function buildFloatingMountainGeometry(seed) {
  const rand = mulberry32(seed);
  const rings = 9;
  const segs = 28;
  const positions = [];
  const uvs = [];
  const heightAttr = [];
  const indices = [];

  // 多重噪声峰群参数（让每座浮山拥有独一无二的基因）
  const peaks = Array.from({ length: 4 }, (_, i) => ({
    angle: rand() * Math.PI * 2,
    dist: i === 0 ? 0.12 : 0.42 + rand() * 0.48,
    height: i === 0 ? 1.55 + rand() * 0.4 : 0.65 + rand() * 0.55,
    width: 0.45 + rand() * 0.35
  }));

  function sampleTopHeight(x, z) {
    let h = 0.25;
    for (const p of peaks) {
      const px = Math.cos(p.angle) * p.dist;
      const pz = Math.sin(p.angle) * p.dist;
      const d2 = (x - px) ** 2 + (z - pz) ** 2;
      h += p.height * Math.exp(-d2 / (p.width * p.width));
    }
    const ridge = Math.sin(x * 3.8 + seed * 0.01) * Math.cos(z * 3.5) * 0.14;
    return h + ridge;
  }

  // 顶部中心点
  const topCenterY = sampleTopHeight(0, 0);
  positions.push(0, topCenterY, 0);
  uvs.push(0.5, 0.5);
  heightAttr.push(topCenterY);

  // 上半部山体环
  const topRings = 5;
  for (let r = 1; r <= topRings; r++) {
    const t = r / topRings;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const jitter = 0.88 + rand() * 0.26;
      const rad = t * 1.65 * jitter;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const edgeDrop = t === 1 ? -0.05 : 0;
      const y = sampleTopHeight(x, z) * (1 - t * 0.42) + edgeDrop + (rand() - 0.5) * 0.12;
      positions.push(x, y, z);
      uvs.push(0.5 + x * 0.25, 0.5 + z * 0.25);
      heightAttr.push(y);
    }
  }

  // 下半部悬空倒锥岩根
  const botRings = rings - topRings;
  for (let r = 1; r <= botRings; r++) {
    const t = r / botRings;
    const taper = Math.pow(1 - t, 0.78);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + t * 0.18;
      const jitter = 0.82 + rand() * 0.34;
      const rad = Math.max(0.14, 1.58 * taper * jitter);
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const y = -0.18 - t * 2.15 + (rand() - 0.5) * 0.18;
      positions.push(x, y, z);
      uvs.push(0.5 + x * 0.25, 0.5 + z * 0.25);
      heightAttr.push(y);
    }
  }

  // 底部岩尖
  const bottomIdx = positions.length / 3;
  positions.push((rand() - 0.5) * 0.12, -2.55 - rand() * 0.25, (rand() - 0.5) * 0.12);
  uvs.push(0.5, 0.5);
  heightAttr.push(-2.6);

  // 顶部扇面
  for (let i = 0; i < segs; i++) {
    indices.push(0, 1 + ((i + 1) % segs), 1 + i);
  }
  // 环间三角面
  for (let r = 0; r < rings - 1; r++) {
    const base = 1 + r * segs;
    const next = 1 + (r + 1) * segs;
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      indices.push(base + i, base + i2, next + i2);
      indices.push(base + i, next + i2, next + i);
    }
  }
  // 底部收敛面
  const lastBase = 1 + (rings - 1) * segs;
  for (let i = 0; i < segs; i++) {
    indices.push(lastBase + i, lastBase + ((i + 1) % segs), bottomIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heightAttr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class ThreeWebGLRenderer {
  constructor(container, sharedState, callbacks = {}) {
    this.container = container;
    this.state = sharedState;
    this.callbacks = callbacks;
    this.disposed = false;
    this.rafId = null;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 160);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();

    // 统一光照系统
    this.hemiLight = new THREE.HemisphereLight(0xaad8ff, 0x1b263b, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffe8c2, 2.2);
    this.sunLight.position.set(6, 9, 5);
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x7be3f6, 0.95);
    this.rimLight.position.set(-6, -3, -5);
    this.scene.add(this.rimLight);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.relicMeshes = [];
    this.floatingLanterns = [];
    this.dandelionBursts = [];
    this.meteors = [];
    this.visitorStones = [];

    this._buildSkyAndStars();
    this._buildMountain(this.state.currentSeed);
    this._buildCompanionIslets(this.state.currentSeed);
    this._buildLeyLinesAndVoidCloud();
    this._buildAntiGravityDebris();
    this._buildWeatherParticles();
    this._buildCelestialBody();
    this._buildFoldSeamRing();
    this._buildWormholeTunnel();

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  _buildSkyAndStars() {
    // 星空穹顶
    const count = 900;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 38 + Math.random() * 42;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xe6f2ff, size: 0.22, transparent: true, opacity: 0.78 });
    this.starField = new THREE.Points(geo, mat);
    this.scene.add(this.starField);
  }

  _buildMountain(seed) {
    if (this.mountainMesh) {
      this.rootGroup.remove(this.mountainMesh);
      this.mountainMesh.geometry.dispose();
    }
    const geo = buildFloatingMountainGeometry(seed);

    this.shaderUniforms = {
      uTopColorA: { value: new THREE.Color(0x7bc994) },
      uMidColorA: { value: new THREE.Color(0x52807a) },
      uRockColorA: { value: new THREE.Color(0x3b4d63) },
      uTopColorB: { value: new THREE.Color(0xe2eefc) },
      uMidColorB: { value: new THREE.Color(0x8ca6c4) },
      uRockColorB: { value: new THREE.Color(0x3e4f68) },
      uFoldActive: { value: 0.0 },
      uTime: { value: 0.0 }
    };

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.08,
      flatShading: true
    });

    // 自定义 GLSL 双季折叠光缝着色器
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.shaderUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
varying vec3 vLocalPos;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vLocalPos = position;`);

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vLocalPos;
          uniform vec3 uTopColorA;
          uniform vec3 uMidColorA;
          uniform vec3 uRockColorA;
          uniform vec3 uTopColorB;
          uniform vec3 uMidColorB;
          uniform vec3 uRockColorB;
          uniform float uFoldActive;
          uniform float uTime;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float h = vLocalPos.y;
          vec3 colA = mix(uRockColorA, uMidColorA, smoothstep(-0.6, 0.25, h));
          colA = mix(colA, uTopColorA, smoothstep(0.2, 1.15, h));

          vec3 colB = mix(uRockColorB, uMidColorB, smoothstep(-0.6, 0.25, h));
          colB = mix(colB, uTopColorB, smoothstep(0.2, 1.15, h));

          float seamCoord = vLocalPos.x + sin(vLocalPos.y * 2.2 + uTime * 1.4) * 0.06;
          float foldMask = smoothstep(-0.04, 0.04, seamCoord) * uFoldActive;
          vec3 baseCol = mix(colA, colB, foldMask);

          // 底部环境光遮蔽 (AO) + 边缘微光
          float ao = smoothstep(-2.7, 0.4, h) * 0.45 + 0.55;
          baseCol *= ao;

          // 双季金色光缝发光带
          float seamGlow = exp(-abs(seamCoord) * 26.0) * uFoldActive;
          baseCol += vec3(1.0, 0.84, 0.48) * seamGlow * 1.35;

          diffuseColor.rgb = baseCol;`
        );
    };

    this.mountainMesh = new THREE.Mesh(geo, mat);
    this.rootGroup.add(this.mountainMesh);

    // 晶莹雪线/微光折痕线
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      wireframe: true,
      transparent: true,
      opacity: 0.055
    });
    this.mountainWire = new THREE.Mesh(geo, wireMat);
    this.mountainMesh.add(this.mountainWire);
  }

  _buildCompanionIslets(seed) {
    if (this.isletGroup) this.rootGroup.remove(this.isletGroup);
    this.isletGroup = new THREE.Group();
    this.islets = [];
    const rand = mulberry32(seed + 77);

    for (let i = 0; i < 4; i++) {
      const radius = 0.22 + rand() * 0.18;
      const geo = new THREE.OctahedronGeometry(radius, 1);
      const pos = geo.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const y = pos.getY(v);
        pos.setY(v, y < 0 ? y * 1.7 : y * 0.75);
      }
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color: 0x5c728a,
        roughness: 0.82,
        metalness: 0.1,
        flatShading: true
      });
      const mesh = new THREE.Mesh(geo, mat);
      const orbitR = 2.45 + i * 0.48;
      const angle = (i / 4) * Math.PI * 2 + rand();
      const baseY = -0.35 + (rand() - 0.5) * 1.25;
      mesh.position.set(Math.cos(angle) * orbitR, baseY, Math.sin(angle) * orbitR);
      this.isletGroup.add(mesh);
      this.islets.push({ mesh, orbitR, angle, baseY, speed: (0.14 + rand() * 0.12) * (i % 2 ? 1 : -1) });
    }
    this.rootGroup.add(this.isletGroup);
  }

  _buildLeyLinesAndVoidCloud() {
    // 底部引力地脉光丝
    this.leyGroup = new THREE.Group();
    this.leyMat = new THREE.LineBasicMaterial({ color: 0x7be3f6, transparent: true, opacity: 0.34 });
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const pts = [];
      for (let k = 0; k <= 12; k++) {
        const t = k / 12;
        const r = (1 - t) * 0.65 + 0.08;
        pts.push(new THREE.Vector3(Math.cos(angle + t * 0.6) * r, -1.6 - t * 2.1, Math.sin(angle + t * 0.6) * r));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      this.leyGroup.add(new THREE.Line(geo, this.leyMat));
    }
    this.rootGroup.add(this.leyGroup);

    // 下方云海呼吸虚空投影光环
    const ringGeo = new THREE.RingGeometry(0.45, 2.5, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7be3f6,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide
    });
    this.voidHalo = new THREE.Mesh(ringGeo, ringMat);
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
      this.debrisData.push({ a, r, y, speed: 0.18 + Math.random() * 0.35 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xf6d58e, size: 0.065, transparent: true, opacity: 0.72 });
    this.debrisPoints = new THREE.Points(geo, mat);
    this.rootGroup.add(this.debrisPoints);
  }

  _buildWeatherParticles() {
    const count = 240;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 10;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 8;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 10;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.weatherMat = new THREE.PointsMaterial({ color: 0xffc6d9, size: 0.085, transparent: true, opacity: 0.75 });
    this.weatherPoints = new THREE.Points(geo, this.weatherMat);
    this.scene.add(this.weatherPoints);
  }

  _buildCelestialBody() {
    const geo = new THREE.SphereGeometry(0.42, 24, 24);
    this.celestialMat = new THREE.MeshBasicMaterial({ color: 0xffe6b8 });
    this.celestial = new THREE.Mesh(geo, this.celestialMat);
    this.scene.add(this.celestial);
  }

  _buildFoldSeamRing() {
    const geo = new THREE.RingGeometry(2.15, 2.23, 64);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf6d58e,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide
    });
    this.foldRing = new THREE.Mesh(geo, mat);
    this.foldRing.rotation.y = Math.PI / 2;
    this.rootGroup.add(this.foldRing);
  }

  _buildWormholeTunnel() {
    const count = 420;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.8 + Math.random() * 2.8;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = Math.sin(a) * r;
      pos[i * 3 + 2] = -Math.random() * 26;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.wormholeMat = new THREE.PointsMaterial({ color: 0xf6d58e, size: 0.14, transparent: true, opacity: 0 });
    this.wormholePoints = new THREE.Points(geo, this.wormholeMat);
    this.scene.add(this.wormholePoints);
  }

  rebuildForSeed(seed, relics = []) {
    this._buildMountain(seed);
    this._buildCompanionIslets(seed);
    this.setRelics(relics);
  }

  setRelics(relics = []) {
    for (const m of this.relicMeshes) this.rootGroup.remove(m);
    this.relicMeshes = [];
    relics.forEach((relic, idx) => {
      const group = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.16, 0),
        new THREE.MeshBasicMaterial({ color: 0xf6d58e })
      );
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.22, 0.29, 24),
        new THREE.MeshBasicMaterial({ color: 0x7be3f6, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      group.add(core, halo);
      const angle = idx * 2.2 + 0.8;
      group.position.set(Math.cos(angle) * 0.72, 1.35 + idx * 0.15, Math.sin(angle) * 0.72);
      core.userData = { relic };
      halo.userData = { relic };
      this.rootGroup.add(group);
      this.relicMeshes.push(group);
    });
  }

  setVisitorStones(stones = []) {
    for (const s of this.visitorStones) this.rootGroup.remove(s.mesh);
    this.visitorStones = [];
    stones.slice(0, 7).forEach((_, i) => {
      const mesh = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.08, 0),
        new THREE.MeshBasicMaterial({ color: 0xaef6ff })
      );
      const angle = (i / Math.max(1, stones.length)) * Math.PI * 2;
      this.rootGroup.add(mesh);
      this.visitorStones.push({ mesh, angle, radius: 2.05, y: 0.75 + (i % 3) * 0.25 });
    });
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

  spawnDandelionBurst() {
    const count = 48;
    const pos = new Float32Array(count * 3);
    const vels = [];
    for (let i = 0; i < count; i++) {
      pos[i * 3] = 0;
      pos[i * 3 + 1] = 1.4;
      pos[i * 3 + 2] = 0;
      vels.push(new THREE.Vector3((Math.random() - 0.5) * 0.04, 0.02 + Math.random() * 0.04, (Math.random() - 0.5) * 0.04));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xfff3d6, size: 0.09, transparent: true, opacity: 1 });
    const points = new THREE.Points(geo, mat);
    this.rootGroup.add(points);
    this.dandelionBursts.push({ points, vels, life: 0 });
  }

  spawnMeteorShower() {
    for (let i = 0; i < 8; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(-1.4, 0.7, 0)]);
      const mat = new THREE.LineBasicMaterial({ color: 0xffe4a8, transparent: true, opacity: 0.95 });
      const line = new THREE.Line(geo, mat);
      line.position.set(5 + Math.random() * 6, 4 + Math.random() * 4, -4 - Math.random() * 6);
      this.scene.add(line);
      this.meteors.push({ line, speed: 0.22 + Math.random() * 0.14, life: 0 });
    }
  }

  handleTap(clientX, clientY) {
    if (!this.relicMeshes.length) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.relicMeshes, true);
    if (hits.length > 0 && hits[0].object.userData?.relic) {
      this.callbacks.onRelicTap?.(hits[0].object.userData.relic);
      return true;
    }
    return false;
  }

  resize() {
    if (this.disposed) return;
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
  }

  captureCanvas() {
    return this.renderer.domElement;
  }

  start() {
    const loop = () => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(loop);
      this._renderFrame();
    };
    loop();
  }

  _renderFrame() {
    const s = this.state;
    const dir = s.reverseEntropy ? -1 : 1;
    const seasonA = getSeasonProfile(s.day);
    const seasonB = getOppositeSeasonProfile(s.day);

    // 动态天空背景渐变
    document.body.style.background = `radial-gradient(circle at 50% 35%, ${seasonA.skyBot} 0%, ${seasonA.skyMid} 45%, ${seasonA.skyTop} 100%)`;

    // 更新着色器与灯光
    if (this.shaderUniforms) {
      this.shaderUniforms.uTopColorA.value.setHex(seasonA.topHex);
      this.shaderUniforms.uMidColorA.value.setHex(seasonA.midHex);
      this.shaderUniforms.uRockColorA.value.setHex(seasonA.rockHex);
      this.shaderUniforms.uTopColorB.value.setHex(seasonB.topHex);
      this.shaderUniforms.uMidColorB.value.setHex(seasonB.midHex);
      this.shaderUniforms.uRockColorB.value.setHex(seasonB.rockHex);
      this.shaderUniforms.uFoldActive.value += ((s.foldActive ? 1 : 0) - this.shaderUniforms.uFoldActive.value) * 0.1;
      this.shaderUniforms.uTime.value = s.time;
    }

    this.hemiLight.color.setHex(seasonA.ambientHex);
    this.sunLight.color.setHex(seasonA.sunHex);
    this.leyMat.color.setHex(seasonA.leyHex);
    this.weatherMat.color.setHex(seasonA.particleHex);
    this.celestialMat.color.setHex(seasonA.sunHex);

    // 相机轨道与缩放
    const dist = 7.4 / s.zoom;
    const pitchClamped = Math.max(-0.55, Math.min(0.95, s.pitch));
    this.camera.position.set(
      Math.sin(s.yaw) * Math.cos(pitchClamped) * dist,
      Math.sin(pitchClamped) * dist + 0.15,
      Math.cos(s.yaw) * Math.cos(pitchClamped) * dist
    );
    this.camera.lookAt(0, -0.25, 0);

    // 主浮山悬浮呼吸
    this.rootGroup.position.y = Math.sin(s.time * 1.15) * 0.14;
    this.voidHalo.scale.setScalar(1 + Math.sin(s.time * 1.4) * 0.08);
    this.foldRing.material.opacity = this.shaderUniforms.uFoldActive.value * 0.65;
    this.foldRing.rotation.z = s.time * 0.35 * dir;

    // 4 块伴生浮屿绕行
    for (const item of this.islets) {
      item.angle += item.speed * 0.008 * dir;
      item.mesh.position.x = Math.cos(item.angle) * item.orbitR;
      item.mesh.position.z = Math.sin(item.angle) * item.orbitR;
      item.mesh.position.y = item.baseY + Math.sin(s.time * 1.8 + item.orbitR) * 0.12;
      item.mesh.rotation.y += 0.006 * dir;
    }

    // 绕行天体
    const sunA = s.time * 0.12 * dir + (s.day / 28) * Math.PI * 2;
    this.celestial.position.set(Math.cos(sunA) * 14, 5.2 + Math.sin(sunA) * 2.2, Math.sin(sunA) * 14 - 8);

    // 反重力碎石尾迹
    const dPos = this.debrisPoints.geometry.attributes.position;
    for (let i = 0; i < this.debrisData.length; i++) {
      const d = this.debrisData[i];
      d.y += d.speed * 0.012 * dir;
      if (d.y > 1.8) d.y = -3.3;
      if (d.y < -3.4) d.y = 1.7;
      d.a += 0.004 * dir;
      dPos.setXYZ(i, Math.cos(d.a) * d.r, d.y, Math.sin(d.a) * d.r);
    }
    dPos.needsUpdate = true;

    // 四季天气粒子
    const wPos = this.weatherPoints.geometry.attributes.position;
    for (let i = 0; i < wPos.count; i++) {
      let y = wPos.getY(i) - 0.015 * dir;
      let x = wPos.getX(i) + Math.sin(s.time + i) * 0.003;
      if (y < -4) y = 4;
      if (y > 4) y = -4;
      wPos.setXYZ(i, x, y, wPos.getZ(i));
    }
    wPos.needsUpdate = true;

    // 遗珍信标脉冲旋转
    for (const g of this.relicMeshes) {
      g.rotation.y += 0.025;
      g.position.y += Math.sin(s.time * 3.2) * 0.002;
    }

    // 访客石绕行
    for (const v of this.visitorStones) {
      v.angle += 0.005;
      v.mesh.position.set(Math.cos(v.angle) * v.radius, v.y + Math.sin(s.time * 2 + v.angle) * 0.08, Math.sin(v.angle) * v.radius);
    }

    // 升空漂流灯
    for (let i = this.floatingLanterns.length - 1; i >= 0; i--) {
      const l = this.floatingLanterns[i];
      l.life += 0.016;
      l.mesh.position.y += 0.022;
      l.mesh.position.x += Math.sin(s.time * 2 + i) * 0.005;
      if (l.life > 5) {
        this.rootGroup.remove(l.mesh);
        this.floatingLanterns.splice(i, 1);
      }
    }

    // 蒲公英星尘爆发
    for (let i = this.dandelionBursts.length - 1; i >= 0; i--) {
      const b = this.dandelionBursts[i];
      b.life += 0.016;
      const p = b.points.geometry.attributes.position;
      for (let k = 0; k < b.vels.length; k++) {
        p.setXYZ(k, p.getX(k) + b.vels[k].x, p.getY(k) + b.vels[k].y, p.getZ(k) + b.vels[k].z);
      }
      p.needsUpdate = true;
      b.points.material.opacity = Math.max(0, 1 - b.life / 3.2);
      if (b.life > 3.2) {
        this.rootGroup.remove(b.points);
        this.dandelionBursts.splice(i, 1);
      }
    }

    // 同频流星雨
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.life += 0.016;
      m.line.position.x -= m.speed;
      m.line.position.y -= m.speed * 0.5;
      m.line.material.opacity = Math.max(0, 1 - m.life / 1.8);
      if (m.life > 1.8) {
        this.scene.remove(m.line);
        this.meteors.splice(i, 1);
      }
    }

    // 虫洞隧道特效
    this.wormholeMat.opacity = s.wormholeFlash * 0.9;
    if (s.wormholeFlash > 0.01) {
      this.wormholePoints.rotation.z += 0.08;
      this.wormholePoints.position.z = (1 - s.wormholeFlash) * 14;
    }

    this.starField.rotation.y += 0.0004 * dir;
    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}

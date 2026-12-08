import * as THREE from 'three';
import { sampleBreath } from './breath.js';
import { getOppositeSeasonProfile, getSeasonProfile, getTimeOfDayPalette, mulberry32 } from './seasons.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 程序化柔光圆形粒子贴图（用于动态粒子星云与星点）
function createSoftParticleTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function buildFloatingMountainGeometry(seed, detail = 'high') {
  const rand = mulberry32(seed);
  const rings = detail === 'high' ? 9 : 5;
  const segs = detail === 'high' ? 28 : 12;
  const positions = [];
  const uvs = [];
  const heightAttr = [];
  const indices = [];
  const surfaceSpots = [];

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

  const topCenterY = sampleTopHeight(0, 0);
  positions.push(0, topCenterY, 0);
  uvs.push(0.5, 0.5);
  heightAttr.push(topCenterY);

  const topRings = detail === 'high' ? 5 : 3;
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
      if (detail === 'high' && r >= 2 && r <= 4 && y > 0.2) {
        surfaceSpots.push({ x, y, z });
      }
    }
  }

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

  const bottomIdx = positions.length / 3;
  positions.push((rand() - 0.5) * 0.12, -2.55 - rand() * 0.25, (rand() - 0.5) * 0.12);
  uvs.push(0.5, 0.5);
  heightAttr.push(-2.6);

  for (let i = 0; i < segs; i++) indices.push(0, 1 + ((i + 1) % segs), 1 + i);
  for (let r = 0; r < rings - 1; r++) {
    const base = 1 + r * segs;
    const next = 1 + (r + 1) * segs;
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      indices.push(base + i, base + i2, next + i2);
      indices.push(base + i, next + i2, next + i);
    }
  }
  const lastBase = 1 + (rings - 1) * segs;
  for (let i = 0; i < segs; i++) indices.push(lastBase + i, lastBase + ((i + 1) % segs), bottomIdx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heightAttr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, surfaceSpots };
}

// 6 大深空动态粒子星云定义（浮山星云居于原点，其余 5 座环绕于宇宙深处）
const NEBULA_DEFS = [
  { name: '浮山星云 · Fushan', cx: 0, cy: 0, cz: 0, radius: 52, count: 950, c1: 0x4fd1e8, c2: 0xf6d58e, spin: 0.018 },
  { name: '玫瑰尘埃云 · Rosette', cx: 118, cy: 22, cz: -85, radius: 46, count: 560, c1: 0xf472b6, c2: 0xc084fc, spin: -0.015 },
  { name: '琥珀旋臂 · Amber Arm', cx: -125, cy: -18, cz: -72, radius: 50, count: 580, c1: 0xf59e0b, c2: 0xfde68a, spin: 0.014 },
  { name: '幽蓝深渊 · Indigo Rift', cx: 92, cy: -28, cz: 108, radius: 48, count: 520, c1: 0x3b82f6, c2: 0x67e8f9, spin: -0.016 },
  { name: '翡翠星幕 · Jade Veil', cx: -96, cy: 26, cz: 112, radius: 44, count: 500, c1: 0x34d399, c2: 0x7be3f6, spin: 0.017 },
  { name: '银灰古星团 · Relic Halo', cx: 12, cy: 38, cz: -148, radius: 42, count: 480, c1: 0x94a3b8, c2: 0xe2e8f0, spin: -0.012 }
];

export class ThreeWebGLRenderer {
  constructor(container, sharedState, callbacks = {}) {
    this.container = container;
    this.state = sharedState;
    this.callbacks = callbacks;
    this.disposed = false;
    this.rafId = null;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0b1829, 0.01);
    this.camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 900);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    this.particleTex = createSoftParticleTexture();
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();

    // 灯光系统
    this.hemiLight = new THREE.HemisphereLight(0xaad8ff, 0x1b263b, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffe8c2, 2.2);
    this.sunLight.position.set(6, 9, 5);
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x7be3f6, 0.95);
    this.rimLight.position.set(-6, -3, -5);
    this.scene.add(this.rimLight);

    // 1) 单体浮山主容器
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // 2) 星海总图 & 群山聚合容器
    this.galaxyGroup = new THREE.Group();
    this.scene.add(this.galaxyGroup);

    // 3) 6 大动态粒子星云容器
    this.nebulaGroup = new THREE.Group();
    this.scene.add(this.nebulaGroup);

    this.relicMeshes = [];
    this.floatingLanterns = [];
    this.dandelionBursts = [];
    this.meteors = [];
    this.visitorStones = [];
    this.treeCanopies = [];
    this.galaxyNodes = [];
    this.nebulaClouds = [];
    this._projVec = new THREE.Vector3();

    this._buildSkyAndStars();
    this._buildAuroraRibbon();
    this._buildDynamicNebulae();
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
    const count = 1500;
    const pos = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const palette = [
      new THREE.Color(0xdbeafe),
      new THREE.Color(0xffffff),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfde68a)
    ];
    for (let i = 0; i < count; i++) {
      const r = 160 + Math.random() * 240;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const c = palette[i % palette.length];
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 1.5,
      map: this.particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.starField = new THREE.Points(geo, this.starMat);
    this.scene.add(this.starField);
  }

  _buildDynamicNebulae() {
    for (const def of NEBULA_DEFS) {
      const rand = mulberry32(Math.abs(def.cx * 31 + def.cz * 17 + def.count) + 99);
      const pos = new Float32Array(def.count * 3);
      const cols = new Float32Array(def.count * 3);
      const colA = new THREE.Color(def.c1);
      const colB = new THREE.Color(def.c2);
      const tmp = new THREE.Color();

      for (let i = 0; i < def.count; i++) {
        // 3 条螺旋旋臂 + 柔化团块分布
        const arm = i % 3;
        const radial = Math.pow(rand(), 0.72) * def.radius;
        const twist = (radial / def.radius) * 3.1 + (arm * Math.PI * 2) / 3;
        const spread = (rand() - 0.5) * (def.radius * 0.32);
        const x = Math.cos(twist) * radial + spread;
        const z = Math.sin(twist) * radial + (rand() - 0.5) * (def.radius * 0.32);
        const y = (rand() - 0.5) * (def.radius * 0.26) * (1 - (radial / def.radius) * 0.55);

        pos[i * 3] = x;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = z;

        const mixT = Math.min(1, radial / def.radius + (rand() - 0.5) * 0.25);
        tmp.copy(colA).lerp(colB, Math.max(0, mixT));
        const dim = 0.55 + rand() * 0.45;
        cols[i * 3] = tmp.r * dim;
        cols[i * 3 + 1] = tmp.g * dim;
        cols[i * 3 + 2] = tmp.b * dim;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

      const mat = new THREE.PointsMaterial({
        size: def.cx === 0 ? 7.5 : 10.5,
        map: this.particleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });

      const points = new THREE.Points(geo, mat);
      points.position.set(def.cx, def.cy, def.cz);
      this.nebulaGroup.add(points);
      this.nebulaClouds.push({ def, points, mat });
    }
  }

  // 构建「浮山星云」内的群山聚合与星海总图节点
  setGalaxyPlanets(planets = [], homeSeed, homePlanetId) {
    while (this.galaxyGroup.children.length > 0) {
      this.galaxyGroup.remove(this.galaxyGroup.children[0]);
    }
    this.galaxyNodes = [];

    // 合并：真实/Mock 星球 + 程序化静默陪跑活跃星（凑足星海丰盈度）
    const list = [];
    const seenSeeds = new Set();

    // 1. 你的母星置于星云中心 (0, 0, 0)
    seenSeeds.add(Number(homeSeed));
    list.push({
      planetId: homePlanetId,
      seed: Number(homeSeed),
      isHome: true,
      exiled: false,
      daysAdrift: 0,
      relicCount: 0,
      relics: [],
      x: 0,
      y: 0,
      z: 0
    });

    // 2. 后端或 Mock 返回的荒芜星 / 真实旅人星
    for (const p of planets) {
      const s = Number(p.seed || 0);
      if (!s || seenSeeds.has(s)) continue;
      seenSeeds.add(s);
      const rand = mulberry32(s + 911);
      const angle = rand() * Math.PI * 2;
      const dist = p.exiled ? (11 + rand() * 24) : (10 + rand() * 34);
      list.push({
        planetId: p.planetId,
        seed: s,
        isHome: false,
        exiled: Boolean(p.exiled),
        daysAdrift: p.daysAdrift || 95,
        relicCount: p.relicCount ?? (p.relics?.length || 0),
        relics: p.relics || [],
        x: Math.cos(angle) * dist,
        y: (rand() - 0.5) * 9,
        z: Math.sin(angle) * dist
      });
    }

    // 3. 补足 28 颗静默陪跑活跃浮山（不同季节色温）
    const ambientRand = mulberry32(20261208);
    const suffixes = ['MIST', 'VALE', 'SOL', 'ECHO', 'DRIFT', 'NOVA', 'ZEN'];
    for (let i = 0; i < 28; i++) {
      const s = 120000 + Math.floor(ambientRand() * 820000);
      if (seenSeeds.has(s)) continue;
      seenSeeds.add(s);
      const angle = ambientRand() * Math.PI * 2;
      const dist = 9.5 + Math.pow(ambientRand(), 0.8) * 36;
      const hex = s.toString(16).toUpperCase().slice(0, 4);
      list.push({
        planetId: `FS-26·${hex}·${suffixes[i % suffixes.length]}`,
        seed: s,
        isHome: false,
        exiled: false,
        daysAdrift: 0,
        relicCount: 0,
        relics: [],
        x: Math.cos(angle) * dist,
        y: (ambientRand() - 0.5) * 11,
        z: Math.sin(angle) * dist
      });
    }

    const starColors = [0x7bc994, 0x3da87e, 0xd98a4e, 0xe2eefc];

    list.forEach((p, idx) => {
      const nodeGroup = new THREE.Group();
      nodeGroup.position.set(p.x, p.y, p.z);

      const baseColor = p.isHome ? 0xf6d58e : (p.exiled ? 0xfbbf24 : starColors[idx % starColors.length]);

      // 1) 微缩 3D 浮山（仅在「群山聚合层」显现，母星在 0,0,0 由主山承接故不重复画）
      let miniMesh = null;
      if (!p.isHome) {
        const { geo } = buildFloatingMountainGeometry(p.seed, 'low');
        const mMat = new THREE.MeshStandardMaterial({
          color: baseColor,
          roughness: 0.78,
          metalness: 0.1,
          flatShading: true,
          transparent: true,
          opacity: 0
        });
        miniMesh = new THREE.Mesh(geo, mMat);
        miniMesh.scale.setScalar(0.52);
        miniMesh.userData = { galaxyPlanet: p };
        nodeGroup.add(miniMesh);
      }

      // 2) 星点光晕精灵（在「星点层」与「星云层」清晰可见，同时作为可点击命中区）
      const spriteMat = new THREE.SpriteMaterial({
        map: this.particleTex,
        color: baseColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const sprite = new THREE.Sprite(spriteMat);
      const baseSpriteScale = p.isHome ? 2.6 : (p.exiled ? 2.5 : 1.55);
      sprite.scale.setScalar(baseSpriteScale);
      sprite.userData = { galaxyPlanet: p };
      nodeGroup.add(sprite);

      // 3) 荒芜星琥珀脉冲环 / 母星金色坐标环
      let ringMesh = null;
      if (p.exiled || p.isHome) {
        const ringGeo = new THREE.RingGeometry(1.15, 1.32, 36);
        const ringMat = new THREE.MeshBasicMaterial({
          color: p.isHome ? 0xf6d58e : 0xfbbf24,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide
        });
        ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = -Math.PI / 2;
        ringMesh.userData = { galaxyPlanet: p };
        nodeGroup.add(ringMesh);
      }

      this.galaxyGroup.add(nodeGroup);
      this.galaxyNodes.push({
        planet: p,
        group: nodeGroup,
        miniMesh,
        sprite,
        spriteMat,
        baseSpriteScale,
        ringMesh,
        phaseLag: (idx % 9) * 0.42
      });
    });
  }

  _buildAuroraRibbon() {
    const geo = new THREE.PlaneGeometry(24, 3.6, 32, 4);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      pos.setZ(i, Math.sin(x * 0.35) * 2.4);
    }
    geo.computeVertexNormals();
    this.auroraMat = new THREE.MeshBasicMaterial({
      color: 0x5df2d6,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide
    });
    this.auroraMesh = new THREE.Mesh(geo, this.auroraMat);
    this.auroraMesh.position.set(0, 6.2, -16);
    this.scene.add(this.auroraMesh);
  }

  _buildMountain(seed) {
    if (this.mountainMesh) {
      this.rootGroup.remove(this.mountainMesh);
      this.mountainMesh.geometry.dispose();
    }
    if (this.floraGroup) {
      this.rootGroup.remove(this.floraGroup);
    }

    const { geo, surfaceSpots } = buildFloatingMountainGeometry(seed, 'high');

    this.shaderUniforms = {
      uTopColorA: { value: new THREE.Color(0x7bc994) },
      uMidColorA: { value: new THREE.Color(0x52807a) },
      uRockColorA: { value: new THREE.Color(0x3b4d63) },
      uTopColorB: { value: new THREE.Color(0xe2eefc) },
      uMidColorB: { value: new THREE.Color(0x8ca6c4) },
      uRockColorB: { value: new THREE.Color(0x3e4f68) },
      uFoldActive: { value: 0.0 },
      uTime: { value: 0.0 },
      uBreath: { value: 0.0 }
    };

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.08,
      flatShading: true
    });

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.shaderUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vLocalPos;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvLocalPos = position;`);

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
          uniform float uTime;
          uniform float uBreath;`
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

          // 底部 AO + 随 12 秒呼吸极轻微亮起的峰顶与边缘微光
          float ao = smoothstep(-2.7, 0.4, h) * 0.45 + 0.55;
          baseCol *= ao * (0.97 + uBreath * 0.08);

          float seamGlow = exp(-abs(seamCoord) * 26.0) * uFoldActive;
          baseCol += vec3(1.0, 0.84, 0.48) * seamGlow * 1.35;

          diffuseColor.rgb = baseCol;`
        );
    };

    this.mountainMesh = new THREE.Mesh(geo, mat);
    this.rootGroup.add(this.mountainMesh);

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      wireframe: true,
      transparent: true,
      opacity: 0.055
    });
    this.mountainWire = new THREE.Mesh(geo, wireMat);
    this.mountainMesh.add(this.mountainWire);

    // 山体表面动态生长松柏/花木 + 古碑
    this.floraGroup = new THREE.Group();
    this.treeCanopies = [];
    const rand = mulberry32(seed + 313);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4638, roughness: 0.9, flatShading: true });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x9aa8b8, roughness: 0.75, flatShading: true });

    const treeCount = Math.min(18, surfaceSpots.length);
    for (let i = 0; i < treeCount; i++) {
      const spot = surfaceSpots[Math.floor(rand() * surfaceSpots.length)];
      if (!spot) continue;
      if (i < 2) {
        const monolith = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24 + rand() * 0.14, 0.04), stoneMat);
        monolith.position.set(spot.x, spot.y + 0.08, spot.z);
        monolith.rotation.set((rand() - 0.5) * 0.2, rand() * Math.PI, (rand() - 0.5) * 0.2);
        this.floraGroup.add(monolith);
      } else {
        const tree = new THREE.Group();
        const scale = 0.65 + rand() * 0.75;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.026, 0.12, 5), trunkMat);
        trunk.position.y = 0.05;
        const canopyMat = new THREE.MeshStandardMaterial({ color: 0x4ca87a, roughness: 0.85, flatShading: true });
        const cone1 = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.24, 6), canopyMat);
        cone1.position.y = 0.19;
        const cone2 = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.18, 6), canopyMat);
        cone2.position.y = 0.30;
        tree.add(trunk, cone1, cone2);
        tree.position.set(spot.x, spot.y - 0.02, spot.z);
        tree.scale.setScalar(scale);
        this.floraGroup.add(tree);
        this.treeCanopies.push({ tree, mat: canopyMat, baseScale: scale, growDay: 1 + (i % 10) * 0.8 });
      }
    }
    this.rootGroup.add(this.floraGroup);
  }

  _buildCompanionIslets(seed) {
    if (this.isletGroup) this.rootGroup.remove(this.isletGroup);
    this.isletGroup = new THREE.Group();
    this.islets = [];
    const rand = mulberry32(seed + 77);
    const lags = [0.35, 0.55, 0.72, 0.85];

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
      this.islets.push({
        mesh,
        orbitR,
        angle,
        baseY,
        lag: lags[i],
        speed: (0.12 + rand() * 0.1) * (i % 2 ? 1 : -1)
      });
    }
    this.rootGroup.add(this.isletGroup);
  }

  _buildLeyLinesAndVoidCloud() {
    this.leyGroup = new THREE.Group();
    this.leyMat = new THREE.LineBasicMaterial({ color: 0x7be3f6, transparent: true, opacity: 0.3 });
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

    const ringGeo = new THREE.RingGeometry(0.45, 2.5, 48);
    this.voidHaloMat = new THREE.MeshBasicMaterial({
      color: 0x7be3f6,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide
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
    this.debrisMat = new THREE.PointsMaterial({ color: 0xf6d58e, size: 0.068, transparent: true, opacity: 0.68 });
    this.debrisPoints = new THREE.Points(geo, this.debrisMat);
    this.rootGroup.add(this.debrisPoints);
  }

  _buildWeatherParticles() {
    const count = 280;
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
        new THREE.OctahedronGeometry(0.17, 0),
        new THREE.MeshBasicMaterial({ color: 0xf6d58e })
      );
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.24, 0.31, 24),
        new THREE.MeshBasicMaterial({ color: 0x7be3f6, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      group.add(core, halo);
      const angle = idx * 2.2 + 0.8;
      group.position.set(Math.cos(angle) * 0.72, 1.44 + idx * 0.15, Math.sin(angle) * 0.72);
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
        new THREE.DodecahedronGeometry(0.09, 0),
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

  handleTap(clientX, clientY, isDouble = false) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // 1) 单体山层：优先检测遗珍棱晶信标
    if (this.state.scaleLog > -0.55 && this.relicMeshes.length) {
      const hits = this.raycaster.intersectObjects(this.relicMeshes, true);
      if (hits.length > 0 && hits[0].object.userData?.relic) {
        this.callbacks.onRelicTap?.(hits[0].object.userData.relic);
        return true;
      }
    }

    // 2) 星海/群山层：检测点击的星球节点（对焦或直接虫洞登岛）
    if (this.state.scaleLog <= -0.35 && this.galaxyNodes.length) {
      const hitTargets = [];
      for (const n of this.galaxyNodes) {
        hitTargets.push(n.sprite);
        if (n.miniMesh) hitTargets.push(n.miniMesh);
      }
      const hits = this.raycaster.intersectObjects(hitTargets, false);
      if (hits.length > 0 && hits[0].object.userData?.galaxyPlanet) {
        this.callbacks.onGalaxyPlanetTap?.(hits[0].object.userData.galaxyPlanet, isDouble);
        return true;
      }
    }

    return false;
  }

  // 将当前锁定星球或星云投影至屏幕坐标供极简标签渲染
  getProjectedLabels() {
    const s = this.state;
    const labels = [];
    const w = innerWidth;
    const h = innerHeight;

    // 宏观星云层（scaleLog < -1.8）：投影 6 大星云诗意名称
    if (s.scaleLog < -1.75) {
      const alpha = smoothstep(-1.75, -2.35, s.scaleLog);
      for (const nc of this.nebulaClouds) {
        this._projVec.set(nc.def.cx, nc.def.cy + 14, nc.def.cz).project(this.camera);
        if (this._projVec.z < 1) {
          labels.push({
            text: nc.def.name,
            x: (this._projVec.x * 0.5 + 0.5) * w,
            y: (-this._projVec.y * 0.5 + 0.5) * h,
            kind: 'nebula',
            alpha: alpha * 0.88
          });
        }
      }
    }

    // 星点/群山层（-2.25 < scaleLog < -0.45）：投影母星、荒芜星或已锁定星球的编号
    if (s.scaleLog < -0.45 && s.scaleLog > -2.35) {
      const alpha = smoothstep(-0.45, -0.85, s.scaleLog) * (1 - smoothstep(-1.95, -2.35, s.scaleLog));
      for (const n of this.galaxyNodes) {
        const p = n.planet;
        const isFocused = s.focusedGalaxyPlanet && s.focusedGalaxyPlanet.seed === p.seed;
        if (!p.exiled && !p.isHome && !isFocused) continue;
        this._projVec.set(p.x, p.y + 1.8, p.z).project(this.camera);
        if (this._projVec.z < 1) {
          const sx = (this._projVec.x * 0.5 + 0.5) * w;
          const sy = (-this._projVec.y * 0.5 + 0.5) * h;
          if (sx > 40 && sx < w - 40 && sy > 40 && sy < h - 40) {
            labels.push({
              text: p.isHome ? `母星 · ${p.planetId}` : (p.exiled ? `荒芜星 · ${p.planetId} (${p.relicCount}遗珍)` : p.planetId),
              x: sx,
              y: sy,
              kind: p.exiled ? 'exiled' : (p.isHome ? 'home' : 'active'),
              alpha: alpha * (isFocused ? 1.0 : 0.82)
            });
          }
        }
      }
    }

    return labels;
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
    const effectiveWeather = s.weatherOverride === 'auto' ? seasonA.defaultWeather : s.weatherOverride;
    const tod = getTimeOfDayPalette(s.timeOfDayOverride, seasonA);

    // 12 秒非对称生命呼吸值 [0..1]
    const breathMain = sampleBreath(s.time, 0);
    const breathHalo = sampleBreath(s.time, 0.25);
    const breathDebris = sampleBreath(s.time, 0.45);
    this.callbacks.onBreathTick?.(breathMain);

    // 四层对数语义缩放权重：
    // scaleLog in [0.95 (近观) .. 0 (默认单体山) .. -1.0 (群山聚合) .. -2.0 (星海点) .. -3.2 (多星云宇宙)]
    const sl = s.scaleLog;
    const mountainVis = 1 - smoothstep(-0.75, -1.45, sl);
    const clusterVis = smoothstep(-0.22, -0.78, sl) * (1 - smoothstep(-1.55, -2.15, sl));
    const starPointVis = smoothstep(-0.45, -1.05, sl);
    const nebulaVis = smoothstep(-1.05, -2.25, sl);

    // 动态天空背景（拉入深空星海时平滑沉暗为深邃宇宙蓝黑）
    const deepSpaceBlend = smoothstep(-0.4, -1.7, sl);
    if (deepSpaceBlend > 0.65) {
      document.body.style.background = `radial-gradient(circle at 50% 42%, #0c162b 0%, #060a16 55%, #02040a 100%)`;
    } else {
      document.body.style.background = `radial-gradient(circle at 50% 35%, ${tod.skyBot} 0%, ${tod.skyMid} 45%, ${tod.skyTop} 100%)`;
    }

    // 雾效与极光（拉入星海时自然淡出雾效以免遮挡远方星云）
    const fogBase = effectiveWeather === 'fog' ? 0.052 : (effectiveWeather === 'rain' ? 0.025 : 0.01);
    const fogTarget = fogBase * (1 - deepSpaceBlend * 0.92);
    this.scene.fog.density += (fogTarget - this.scene.fog.density) * 0.06;
    this.scene.fog.color.set(deepSpaceBlend > 0.5 ? '#050914' : tod.skyMid);

    const auroraTarget = ((effectiveWeather === 'aurora' || s.timeOfDayOverride === 'night') ? 0.24 : 0.0) * mountainVis;
    this.auroraMat.opacity += (auroraTarget - this.auroraMat.opacity) * 0.04;
    this.auroraMesh.position.x = Math.sin(s.time * 0.2) * 1.4;

    // 更新主山体着色器与 12 秒呼吸光感
    if (this.shaderUniforms) {
      this.shaderUniforms.uTopColorA.value.setHex(seasonA.topHex);
      this.shaderUniforms.uMidColorA.value.setHex(seasonA.midHex);
      this.shaderUniforms.uRockColorA.value.setHex(seasonA.rockHex);
      this.shaderUniforms.uTopColorB.value.setHex(seasonB.topHex);
      this.shaderUniforms.uMidColorB.value.setHex(seasonB.midHex);
      this.shaderUniforms.uRockColorB.value.setHex(seasonB.rockHex);
      this.shaderUniforms.uFoldActive.value += ((s.foldActive ? 1 : 0) - this.shaderUniforms.uFoldActive.value) * 0.1;
      this.shaderUniforms.uTime.value = s.time;
      this.shaderUniforms.uBreath.value = breathMain;
    }

    for (const tc of this.treeCanopies) {
      tc.mat.color.setHex(seasonA.treeHex);
      const growth = Math.max(0.45, Math.min(1.15, (s.day + 4) / (tc.growDay + 5)));
      tc.tree.scale.setScalar(tc.baseScale * growth);
    }

    this.hemiLight.color.setHex(seasonA.ambientHex);
    this.sunLight.color.setHex(tod.sunHex);
    this.sunLight.intensity = tod.sunInt * (0.95 + breathMain * 0.1);
    this.starMat.opacity = Math.max(tod.starOpacity, 0.55 + deepSpaceBlend * 0.4);
    this.leyMat.color.setHex(seasonA.leyHex);
    this.leyMat.opacity = (0.22 + breathMain * 0.26) * mountainVis;
    this.voidHaloMat.opacity = (0.06 + breathHalo * 0.12) * mountainVis;
    this.celestialMat.color.setHex(tod.sunHex);
    this.celestial.visible = mountainVis > 0.05;

    // 独立天气粒子（拉远至星海时渐隐）
    if (effectiveWeather === 'rain') {
      this.weatherMat.color.setHex(0x88c9f9);
      this.weatherMat.size = 0.06;
    } else if (effectiveWeather === 'snow') {
      this.weatherMat.color.setHex(0xffffff);
      this.weatherMat.size = 0.095;
    } else if (effectiveWeather === 'fog') {
      this.weatherMat.color.setHex(0xd6e4f0);
      this.weatherMat.size = 0.16;
    } else {
      this.weatherMat.color.setHex(seasonA.particleHex);
      this.weatherMat.size = 0.085;
    }
    this.weatherMat.opacity = 0.72 * mountainVis;

    // 对数距离轨道相机（单体山 dist≈7.4；拉远至星云全景 dist≈280）
    const dist = 7.4 * Math.exp(-sl * 1.15);
    const pitchClamped = Math.max(-0.52, Math.min(1.18, s.pitch + deepSpaceBlend * 0.35));
    const lookX = s.panX * deepSpaceBlend;
    const lookZ = s.panZ * deepSpaceBlend;

    this.camera.position.set(
      lookX + Math.sin(s.yaw) * Math.cos(pitchClamped) * dist,
      Math.sin(pitchClamped) * dist + 0.15,
      lookZ + Math.cos(s.yaw) * Math.cos(pitchClamped) * dist
    );
    this.camera.lookAt(lookX, -0.25 * mountainVis, lookZ);

    // 主浮山 12 秒非对称生命呼吸（轻缓起伏 + 极轻微舒展）
    this.rootGroup.visible = mountainVis > 0.02;
    this.rootGroup.position.y = (breathMain - 0.5) * 0.36;
    this.rootGroup.scale.setScalar((0.985 + breathMain * 0.03) * (0.35 + 0.65 * mountainVis));

    // 云海光环微滞后呼吸
    this.voidHalo.scale.setScalar(0.94 + breathHalo * 0.18);
    this.foldRing.material.opacity = this.shaderUniforms.uFoldActive.value * 0.65 * mountainVis;
    this.foldRing.rotation.z = s.time * 0.35 * dir;

    // 4 块伴生浮屿按 0.35s / 0.55s / 0.72s / 0.85s 相位延迟柔和跟随呼吸
    for (const item of this.islets) {
      item.angle += item.speed * 0.008 * dir;
      const bLag = sampleBreath(s.time, item.lag);
      item.mesh.position.x = Math.cos(item.angle) * item.orbitR;
      item.mesh.position.z = Math.sin(item.angle) * item.orbitR;
      item.mesh.position.y = item.baseY + (bLag - 0.5) * 0.42;
      item.mesh.rotation.y += 0.005 * dir;
    }

    // 绕行天体
    const sunA = s.time * 0.1 * dir + (s.day / 28) * Math.PI * 2;
    this.celestial.position.set(Math.cos(sunA) * 14, 5.2 + Math.sin(sunA) * 2.2, Math.sin(sunA) * 14 - 8);

    // 反重力碎石尾迹（随呼吸明暗与浮升）
    this.debrisMat.opacity = (0.45 + breathDebris * 0.38) * mountainVis;
    const dPos = this.debrisPoints.geometry.attributes.position;
    for (let i = 0; i < this.debrisData.length; i++) {
      const d = this.debrisData[i];
      d.y += d.speed * (0.008 + breathDebris * 0.008) * dir;
      if (d.y > 1.8) d.y = -3.3;
      if (d.y < -3.4) d.y = 1.7;
      d.a += 0.0035 * dir;
      dPos.setXYZ(i, Math.cos(d.a) * d.r, d.y, Math.sin(d.a) * d.r);
    }
    dPos.needsUpdate = true;

    // 四季天气粒子
    const wPos = this.weatherPoints.geometry.attributes.position;
    const fallSpeed = effectiveWeather === 'rain' ? 0.085 : (effectiveWeather === 'fog' ? -0.006 : 0.016);
    for (let i = 0; i < wPos.count; i++) {
      let y = wPos.getY(i) - fallSpeed * dir;
      let x = wPos.getX(i) + (effectiveWeather === 'rain' ? -0.01 : Math.sin(s.time + i) * 0.003);
      if (y < -4) y = 4;
      if (y > 4) y = -4;
      if (x < -5) x = 5;
      wPos.setXYZ(i, x, y, wPos.getZ(i));
    }
    wPos.needsUpdate = true;

    // 遗珍信标脉冲旋转
    for (const g of this.relicMeshes) {
      g.rotation.y += 0.025;
      g.position.y += Math.sin(s.time * 3.0) * 0.0018;
    }

    // 访客石绕行
    for (const v of this.visitorStones) {
      v.angle += 0.005;
      v.mesh.position.set(Math.cos(v.angle) * v.radius, v.y + Math.sin(s.time * 2 + v.angle) * 0.08, Math.sin(v.angle) * v.radius);
    }

    // 星海总图 & 群山聚合层更新
    this.galaxyGroup.visible = starPointVis > 0.01 || clusterVis > 0.01;
    if (this.galaxyGroup.visible) {
      for (const n of this.galaxyNodes) {
        const bNode = sampleBreath(s.time, n.phaseLag);
        n.group.position.y = n.planet.y + (bNode - 0.5) * 0.55;
        if (n.miniMesh) {
          n.miniMesh.visible = clusterVis > 0.02;
          n.miniMesh.material.opacity = clusterVis * 0.94;
          n.miniMesh.rotation.y += 0.004 * dir;
        }
        const pulse = n.planet.exiled ? (0.85 + 0.35 * Math.sin(s.time * 2.8 + n.phaseLag)) : (0.9 + bNode * 0.2);
        n.spriteMat.opacity = starPointVis * (n.planet.exiled ? 0.95 : 0.78);
        n.sprite.scale.setScalar(n.baseSpriteScale * pulse * (1 + deepSpaceBlend * 0.8));

        if (n.ringMesh) {
          n.ringMesh.material.opacity = starPointVis * (n.planet.exiled ? (0.45 + 0.35 * Math.sin(s.time * 2.6)) : 0.6);
          n.ringMesh.scale.setScalar(1 + (n.planet.exiled ? Math.sin(s.time * 2.6) * 0.22 : bNode * 0.14));
        }
      }
    }

    // 6 大动态粒子星云更新（旋转 + 呼吸明暗 + 推近自然溶解）
    this.nebulaGroup.visible = nebulaVis > 0.01;
    if (this.nebulaGroup.visible) {
      for (const nc of this.nebulaClouds) {
        nc.points.rotation.y += nc.def.spin * 0.016 * dir;
        const bNeb = sampleBreath(s.time, nc.def.cx === 0 ? 0 : 1.5);
        nc.mat.opacity = nebulaVis * (0.46 + bNeb * 0.18);
      }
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

    this.starField.rotation.y += 0.00028 * dir;
    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}

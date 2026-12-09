import { inferRelicKind } from './relics.js';
import * as THREE from 'three';
import { sampleBreath } from './breath.js';
import { getOppositeSeasonProfile, getSeasonProfile, getTimeOfDayPalette, mulberry32 } from './seasons.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 锐利柔光星点贴图
function createSoftParticleTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.26, 'rgba(255,255,255,0.78)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// 蓬松多层星云气团贴图（解决 WebGL PointsMaterial 远距缩成小点、缺少云气感的问题）
function createNebulaCloudTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.82)');
  g.addColorStop(0.24, 'rgba(255,255,255,0.44)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.14)');
  g.addColorStop(0.82, 'rgba(255,255,255,0.03)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function buildFloatingMountainGeometry(seed, detail = 'high') {
  const rand = mulberry32(seed);
  const rings = detail === 'high' ? 9 : 6;
  const segs = detail === 'high' ? 28 : 16;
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

  // 预先从种子抽取与网格分辨率无关的地形谐波相位与底部尖峰偏移，确保星海低模预览与登岛高模轮廓完全一致
  const ph1 = rand() * Math.PI * 2;
  const ph2 = rand() * Math.PI * 2;
  const ph3 = rand() * Math.PI * 2;
  const botTipX = (rand() - 0.5) * 0.14;
  const botTipY = -2.55 - rand() * 0.25;
  const botTipZ = (rand() - 0.5) * 0.14;

  function sampleRadialNoise(a, t) {
    return (
      Math.sin(a * 3 + ph1 + t * 1.4) * 0.065 +
      Math.cos(a * 5 + ph2 - t * 1.1) * 0.045 +
      Math.sin(a * 2 + ph3) * 0.03
    );
  }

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
      const jitter = 1.0 + sampleRadialNoise(a, t);
      const rad = t * 1.65 * jitter;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const edgeDrop = t === 1 ? -0.05 : 0;
      const y = sampleTopHeight(x, z) * (1 - t * 0.42) + edgeDrop + Math.sin(a * 4 + ph2) * 0.04;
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
      const jitter = 1.0 + sampleRadialNoise(a, t + 1.2) * 1.25;
      const rad = Math.max(0.14, 1.58 * taper * jitter);
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const y = -0.18 - t * 2.15 + Math.cos(a * 3 + ph1) * 0.06;
      positions.push(x, y, z);
      uvs.push(0.5 + x * 0.25, 0.5 + z * 0.25);
      heightAttr.push(y);
    }
  }

  const bottomIdx = positions.length / 3;
  positions.push(botTipX, botTipY, botTipZ);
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
  return { geo, surfaceSpots, peakY: topCenterY };
}

// 与登岛着色器完全同源的三段海拔分层顶点色（岩底 → 山腰 → 峰顶 + AO），保证星海预览与实际进入颜色一致
function applyMountainSeasonColors(geo, season) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cRock = new THREE.Color(season.rockHex);
  const cMid = new THREE.Color(season.midHex);
  const cTop = new THREE.Color(season.topHex);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i);
    tmp.copy(cRock).lerp(cMid, smoothstep(-0.6, 0.25, h));
    tmp.lerp(cTop, smoothstep(0.2, 1.15, h));
    const ao = smoothstep(-2.7, 0.4, h) * 0.45 + 0.55;
    colors[i * 3] = tmp.r * ao;
    colors[i * 3 + 1] = tmp.g * ao;
    colors[i * 3 + 2] = tmp.b * ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

// 6 大深空双层星云（大幅拓宽宇宙间距，浮山星云居于原点，半径 115 容纳疏朗星海）
const NEBULA_DEFS = [
  { name: '浮山星云 · Fushan', cx: 0, cy: 0, cz: 0, radius: 115, count: 1150, c1: 0x38bdf8, c2: 0xf6d58e, spin: 0.015 },
  { name: '玫瑰尘埃云 · Rosette', cx: 245, cy: 36, cz: -175, radius: 98, count: 680, c1: 0xf472b6, c2: 0xc084fc, spin: -0.013 },
  { name: '琥珀旋臂 · Amber Arm', cx: -260, cy: -30, cz: -150, radius: 105, count: 700, c1: 0xf59e0b, c2: 0xfde68a, spin: 0.012 },
  { name: '幽蓝深渊 · Indigo Rift', cx: 210, cy: -42, cz: 225, radius: 102, count: 640, c1: 0x3b82f6, c2: 0x67e8f9, spin: -0.014 },
  { name: '翡翠星幕 · Jade Veil', cx: -215, cy: 40, cz: 230, radius: 95, count: 620, c1: 0x34d399, c2: 0x7be3f6, spin: 0.015 },
  { name: '银灰古星团 · Relic Halo', cx: 25, cy: 62, cz: -310, radius: 92, count: 580, c1: 0x94a3b8, c2: 0xe2e8f0, spin: -0.011 }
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
    this.camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.15, 24000);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    }, false);

    this.particleTex = createSoftParticleTexture();
    this.cloudTex = createNebulaCloudTexture();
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

    // 3) 6 大双层动态粒子星云容器
    this.nebulaGroup = new THREE.Group();
    this.scene.add(this.nebulaGroup);

    // 4) 超星系团容器（第 7 层级）
    this.superClusterGroup = new THREE.Group();
    this.scene.add(this.superClusterGroup);

    // 5) 宇宙大尺度纤维丝网容器（第 8 层级）
    this.cosmicWebGroup = new THREE.Group();
    this.scene.add(this.cosmicWebGroup);

    this.superClusters = [];
    this.cosmicWebNodes = [];
    this.summitSpores = null;
    this.peakY = 1.95;
    this.relicMeshes = [];
    this.placedRelicItems = [];
    this.floatingLanterns = [];
    this.dandelionBursts = [];
    this.dandelionReturnSeeds = [];
    this.peakRipples = [];
    this.meteors = [];
    this.visitorStones = [];
    this.treeCanopies = [];
    this.galaxyNodes = [];
    this.nebulaClouds = [];
    this.milkyWaySprites = [];
    this._projVec = new THREE.Vector3();

    this.dandelionState = 'idle'; // idle | ready | charging | listening | landing
    this.dandelionCharge = 0;

    this._buildSkyAndStars();
    this._buildAuroraRibbon();
    this._buildDynamicNebulae();
    this._buildSuperClusters();
    this._buildCosmicWeb();
    this._buildMountain(this.state.currentSeed);
    this._buildSummitSpores();
    this._buildDandelionBloom();
    this._buildCompanionIslets(this.state.currentSeed);
    this._buildLeyLinesAndVoidCloud();
    this._buildAntiGravityDebris();
    this._buildWeatherParticles();
    this._buildCelestialBody();
    this._buildFoldSeamRing();
    this._buildWormholeTunnel();

    this.entryEase = 0.0;
    this._firstFrameFired = false;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  triggerEntryGlide() {
    this.entryEase = 0.0;
  }

  _buildSkyAndStars() {
    const count = 2000;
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
      const r = 7600 + Math.random() * 6400;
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
      size: 2.6,
      map: this.particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.starField = new THREE.Points(geo, this.starMat);
    this.scene.add(this.starField);
  }

  // 双层混合星云：底层大尺寸柔光云气 Sprite + 上层高密度旋臂星尘粒子 + 银河斜贯尘带
  _buildDynamicNebulae() {
    // 银河斜贯深空柔光带
    const mwRand = mulberry32(88421);
    for (let i = 0; i < 14; i++) {
      const t = (i / 13) - 0.5;
      const mat = new THREE.SpriteMaterial({
        map: this.cloudTex,
        color: i % 2 === 0 ? 0x1e3a5f : 0x312e81,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(t * 720, (mwRand() - 0.5) * 90 + t * 140, -120 + (mwRand() - 0.5) * 260);
      sp.scale.setScalar(180 + mwRand() * 140);
      this.nebulaGroup.add(sp);
      this.milkyWaySprites.push({ sp, mat, baseOp: 0.14 + mwRand() * 0.08 });
    }

    for (const def of NEBULA_DEFS) {
      const rand = mulberry32(Math.abs(def.cx * 31 + def.cz * 17 + def.count) + 99);
      const group = new THREE.Group();
      group.position.set(def.cx, def.cy, def.cz);

      const colA = new THREE.Color(def.c1);
      const colB = new THREE.Color(def.c2);
      const tmp = new THREE.Color();

      // Layer A: 14 团大半径柔光星云云气 Sprite（提供远景蓬松体积感）
      const puffSprites = [];
      for (let i = 0; i < 14; i++) {
        const arm = i % 3;
        const radial = i < 2 ? rand() * def.radius * 0.18 : (0.18 + rand() * 0.72) * def.radius;
        const twist = (radial / def.radius) * 2.8 + (arm * Math.PI * 2) / 3 + (rand() - 0.5) * 0.5;
        const mixT = Math.min(1, radial / def.radius);
        tmp.copy(colA).lerp(colB, mixT * 0.85);

        const sMat = new THREE.SpriteMaterial({
          map: this.cloudTex,
          color: tmp.clone(),
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const sp = new THREE.Sprite(sMat);
        sp.position.set(
          Math.cos(twist) * radial,
          (rand() - 0.5) * def.radius * 0.22,
          Math.sin(twist) * radial
        );
        const baseScale = (i < 2 ? 1.15 : 0.65 + rand() * 0.68) * def.radius;
        sp.scale.setScalar(baseScale);
        group.add(sp);
        puffSprites.push({ sp, mat: sMat, baseScale, baseOp: i < 2 ? 0.24 : 0.13 + rand() * 0.1 });
      }

      // Layer B: 高密度双色旋臂星尘粒子
      const pos = new Float32Array(def.count * 3);
      const cols = new Float32Array(def.count * 3);
      for (let i = 0; i < def.count; i++) {
        const arm = i % 3;
        const radial = Math.pow(rand(), 0.72) * def.radius;
        const twist = (radial / def.radius) * 3.2 + (arm * Math.PI * 2) / 3;
        const spread = (rand() - 0.5) * (def.radius * 0.34);
        pos[i * 3] = Math.cos(twist) * radial + spread;
        pos[i * 3 + 1] = (rand() - 0.5) * (def.radius * 0.24) * (1 - (radial / def.radius) * 0.5);
        pos[i * 3 + 2] = Math.sin(twist) * radial + (rand() - 0.5) * (def.radius * 0.34);

        const mixT = Math.min(1, radial / def.radius + (rand() - 0.5) * 0.25);
        tmp.copy(colA).lerp(colB, Math.max(0, mixT));
        const dim = 0.6 + rand() * 0.4;
        cols[i * 3] = tmp.r * dim;
        cols[i * 3 + 1] = tmp.g * dim;
        cols[i * 3 + 2] = tmp.b * dim;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

      const dustMat = new THREE.PointsMaterial({
        size: def.cx === 0 ? 5.8 : 7.2,
        map: this.particleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });

      const points = new THREE.Points(geo, dustMat);
      group.add(points);

      this.nebulaGroup.add(group);
      this.nebulaClouds.push({ def, group, points, dustMat, puffSprites });
    }
  }

  // 构建疏朗、零重叠的「浮山星海总图」（最小星间距 18，母星周围 26 单位静谧留白）
  setGalaxyPlanets(planets = [], homeSeed, homePlanetId) {
    while (this.galaxyGroup.children.length > 0) {
      const child = this.galaxyGroup.children[0];
      child.traverse?.((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      this.galaxyGroup.remove(child);
    }
    this.galaxyNodes = [];

    // 银道平面 3D 参考同心轨道环（拓宽间距，让星海舒朗开阔）
    this.galaxyPlaneRings = [];
    for (const r of [54, 118, 186]) {
      const pts = [];
      for (let k = 0; k <= 72; k++) {
        const a = (k / 72) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      }
      const rGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const rMat = new THREE.LineBasicMaterial({
        color: r === 118 ? 0xf6d58e : 0x7be3f6,
        transparent: true,
        opacity: 0
      });
      const loop = new THREE.Line(rGeo, rMat);
      this.galaxyGroup.add(loop);
      this.galaxyPlaneRings.push({ mat: rMat, baseOp: r === 118 ? 0.16 : 0.1 });
    }

    const list = [];
    const seenSeeds = new Set();

    // 1. 母星居于原点 (0, 0, 0)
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

    function placeWithSpacing(rand, minR, maxR, minSep = 28) {
      for (let attempt = 0; attempt < 48; attempt++) {
        const angle = rand() * Math.PI * 2;
        const dist = minR + Math.pow(rand(), 0.78) * (maxR - minR);
        const x = Math.cos(angle) * dist;
        const z = Math.sin(angle) * dist;
        const y = (rand() - 0.5) * 44;
        let ok = true;
        for (const existing of list) {
          const d = Math.hypot(x - existing.x, (y - existing.y) * 1.4, z - existing.z);
          if (d < minSep) {
            ok = false;
            break;
          }
        }
        if (ok) return { x, y, z };
      }
      const fallbackA = rand() * Math.PI * 2;
      const fallbackR = maxR * 0.92;
      return { x: Math.cos(fallbackA) * fallbackR, y: (rand() - 0.5) * 32, z: Math.sin(fallbackA) * fallbackR };
    }

    // 2. 后端 / Mock 荒芜流放星（中环 44 ~ 142，互相保持 ≥30 间距）
    for (const p of planets) {
      const s = Number(p.seed || 0);
      if (!s || seenSeeds.has(s)) continue;
      seenSeeds.add(s);
      const rand = mulberry32(s + 911);
      const pt = placeWithSpacing(rand, 44, p.exiled ? 136 : 162, 30);
      list.push({
        planetId: p.planetId,
        seed: s,
        isHome: false,
        exiled: Boolean(p.exiled),
        daysAdrift: p.daysAdrift || 95,
        relicCount: p.relicCount ?? (p.relics?.length || 0),
        relics: p.relics || [],
        ...pt
      });
    }

    // 3. 26 颗静默陪跑活跃浮山（宽广分布于 52 ~ 188 之间，最小间距 28）
    const ambientRand = mulberry32(20261208);
    const suffixes = ['MIST', 'VALE', 'SOL', 'ECHO', 'DRIFT', 'NOVA', 'ZEN'];
    for (let i = 0; i < 26; i++) {
      const s = 120000 + Math.floor(ambientRand() * 820000);
      if (seenSeeds.has(s)) continue;
      seenSeeds.add(s);
      const pt = placeWithSpacing(ambientRand, 52, 188, 28);
      const hex = s.toString(16).toUpperCase().slice(0, 4);
      list.push({
        planetId: `FS-26·${hex}·${suffixes[i % suffixes.length]}`,
        seed: s,
        isHome: false,
        exiled: false,
        daysAdrift: 0,
        relicCount: 0,
        relics: [],
        ...pt
      });
    }

    list.forEach((p) => {
      const nodeGroup = new THREE.Group();
      nodeGroup.position.set(p.x, p.y, p.z);

      const planetDay = p.isHome
        ? this.state.day
        : ((Math.abs(Number(p.seed) || 1) % 28) + 1);
      const planetSeason = getSeasonProfile(planetDay);
      const spriteColor = p.isHome ? 0xf6d58e : planetSeason.topHex;

      let miniMesh = null;
      if (!p.isHome) {
        const { geo } = buildFloatingMountainGeometry(p.seed, 'low');
        applyMountainSeasonColors(geo, planetSeason);
        const mMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          vertexColors: true,
          roughness: 0.78,
          metalness: 0.08,
          flatShading: true,
          transparent: true,
          opacity: 0
        });
        miniMesh = new THREE.Mesh(geo, mMat);
        miniMesh.scale.setScalar(0.72);
        miniMesh.userData = { galaxyPlanet: p };
        nodeGroup.add(miniMesh);
      }

      const spriteMat = new THREE.SpriteMaterial({
        map: this.particleTex,
        color: spriteColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const sprite = new THREE.Sprite(spriteMat);
      const baseSpriteScale = p.isHome ? 3.2 : (p.exiled ? 3.0 : 1.9);
      sprite.scale.setScalar(baseSpriteScale);
      sprite.userData = { galaxyPlanet: p };
      nodeGroup.add(sprite);

      let ringMesh = null;
      if (p.exiled || p.isHome) {
        const ringGeo = new THREE.RingGeometry(1.5, 1.75, 36);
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

      let dropMat = null;
      if (!p.isHome && Math.abs(p.y) > 0.8) {
        const dropGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, -p.y, 0)
        ]);
        dropMat = new THREE.LineBasicMaterial({
          color: p.exiled ? 0xfbbf24 : 0x7be3f6,
          transparent: true,
          opacity: 0
        });
        nodeGroup.add(new THREE.Line(dropGeo, dropMat));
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
        dropMat,
        phaseLag: (idx % 9) * 0.42
      });
    });
  }

  // 第 7 层级：超星系团（14 座环绕本星云群的远方螺旋/椭圆星系团 + 微光引力桥）
  _buildSuperClusters() {
    const clusterNames = [
      '天琴超团 · Lyra',
      '玉衡星河 · Alioth',
      '沧溟星团 · Abyss',
      '扶摇星域 · Zephyr',
      '太微星垣 · Taiwei',
      '紫微星冠 · Ziwei',
      '玄冥星渊 · Xuanming',
      '青冥旋系 · Qingming',
      '流光星桥 · Lumina',
      '南箕星环 · Nanji',
      '归墟星幕 · Guixu',
      '星渚古团 · Aster',
      '瑶光星云团 · Alkaid',
      '昆仑星脉 · Kunlun'
    ];
    const palette = [0x60a5fa, 0xf6d58e, 0xc084fc, 0x34d399, 0xf472b6, 0x38bdf8];
    const rand = mulberry32(202607);
    const bridgePts = [];

    for (let i = 0; i < clusterNames.length; i++) {
      const a = (i / clusterNames.length) * Math.PI * 2 + (rand() - 0.5) * 0.35;
      const dist = 760 + Math.pow(rand(), 0.72) * 1450;
      const cx = Math.cos(a) * dist;
      const cz = Math.sin(a) * dist;
      const cy = (rand() - 0.5) * 580;
      const colorHex = palette[i % palette.length];

      const grp = new THREE.Group();
      grp.position.set(cx, cy, cz);

      // 柔和星系团外晕
      const haloMat = new THREE.SpriteMaterial({
        map: this.cloudTex,
        color: colorHex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const halo = new THREE.Sprite(haloMat);
      const baseScale = 240 + rand() * 190;
      halo.scale.setScalar(baseScale);
      grp.add(halo);

      // 亮核
      const coreMat = new THREE.SpriteMaterial({
        map: this.particleTex,
        color: 0xfff8dc,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const core = new THREE.Sprite(coreMat);
      core.scale.setScalar(baseScale * 0.28);
      grp.add(core);

      // 倾斜旋盘星尘
      const pCount = 110;
      const pos = new Float32Array(pCount * 3);
      for (let k = 0; k < pCount; k++) {
        const arm = k % 2;
        const r = Math.pow(rand(), 0.75) * (baseScale * 0.45);
        const tw = (r / (baseScale * 0.45)) * 3.4 + arm * Math.PI + (rand() - 0.5) * 0.45;
        pos[k * 3] = Math.cos(tw) * r;
        pos[k * 3 + 1] = (rand() - 0.5) * 26;
        pos[k * 3 + 2] = Math.sin(tw) * r;
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pMat = new THREE.PointsMaterial({
        size: 16,
        map: this.particleTex,
        color: colorHex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const disc = new THREE.Points(pGeo, pMat);
      disc.rotation.set((rand() - 0.5) * 1.1, rand() * Math.PI, (rand() - 0.5) * 1.1);
      grp.add(disc);

      this.superClusterGroup.add(grp);
      this.superClusters.push({
        name: clusterNames[i],
        x: cx, y: cy, z: cz,
        grp, halo, haloMat, coreMat, disc, pMat,
        baseScale,
        spin: (0.008 + rand() * 0.01) * (i % 2 ? 1 : -1)
      });

      // 连向原点或相邻团的微弱引力桥
      if (i % 2 === 0) {
        bridgePts.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(cx, cy, cz));
      }
    }

    const bridgeGeo = new THREE.BufferGeometry().setFromPoints(bridgePts);
    this.superBridgeMat = new THREE.LineBasicMaterial({
      color: 0x7be3f6,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending
    });
    this.superClusterGroup.add(new THREE.LineSegments(bridgeGeo, this.superBridgeMat));
  }

  // 第 8 层级：宇宙大尺度纤维丝网（鸿蒙尺度，本超星系团化作原点微光节点）
  _buildCosmicWeb() {
    const rand = mulberry32(202608);
    const nodeCount = 86;
    const pts = [{ x: 0, y: 0, z: 0, isOrigin: true }];

    for (let i = 1; i < nodeCount; i++) {
      const r = 1100 + Math.pow(rand(), 0.72) * 4100;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      pts.push({
        x: r * Math.sin(phi) * Math.cos(theta),
        y: r * Math.cos(phi) * 0.68,
        z: r * Math.sin(phi) * Math.sin(theta),
        isOrigin: false
      });
    }

    // 节点星芒粒子
    const pos = new Float32Array(pts.length * 3);
    const cols = new Float32Array(pts.length * 3);
    const cOrigin = new THREE.Color(0xf6d58e);
    const cCyan = new THREE.Color(0x67e8f9);
    const cViolet = new THREE.Color(0xc084fc);

    for (let i = 0; i < pts.length; i++) {
      pos[i * 3] = pts[i].x;
      pos[i * 3 + 1] = pts[i].y;
      pos[i * 3 + 2] = pts[i].z;
      const c = pts[i].isOrigin ? cOrigin : (i % 3 === 0 ? cViolet : cCyan);
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }

    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    nodeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.cosmicNodeMat = new THREE.PointsMaterial({
      size: 120,
      map: this.particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.cosmicWebGroup.add(new THREE.Points(nodeGeo, this.cosmicNodeMat));

    // 最近邻宇宙纤维丝网连线
    const linePts = [];
    for (let i = 0; i < pts.length; i++) {
      const dists = [];
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y, pts[i].z - pts[j].z);
        if (d < 1650) dists.push({ j, d });
      }
      dists.sort((a, b) => a.d - b.d);
      for (const nb of dists.slice(0, 3)) {
        linePts.push(
          new THREE.Vector3(pts[i].x, pts[i].y, pts[i].z),
          new THREE.Vector3(pts[nb.j].x, pts[nb.j].y, pts[nb.j].z)
        );
      }
    }

    const webGeo = new THREE.BufferGeometry().setFromPoints(linePts);
    this.cosmicWebLineMat = new THREE.LineBasicMaterial({
      color: 0x818cf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending
    });
    this.cosmicWebGroup.add(new THREE.LineSegments(webGeo, this.cosmicWebLineMat));

    // 原点本超星系团金色坐标脉冲环
    const originHaloMat = new THREE.SpriteMaterial({
      map: this.cloudTex,
      color: 0xf6d58e,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.cosmicOriginHalo = new THREE.Sprite(originHaloMat);
    this.cosmicOriginHalo.scale.setScalar(680);
    this.cosmicOriginHaloMat = originHaloMat;
    this.cosmicWebGroup.add(this.cosmicOriginHalo);
  }

  // 第 1 层级（峰顶微境）：近距离浮现的山顶微光萤火孢子
  _buildSummitSpores() {
    const count = 48;
    const pos = new Float32Array(count * 3);
    this.summitSporeData = [];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.15 + Math.random() * 1.15;
      const y = this.peakY - 0.55 + Math.random() * 1.25;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = Math.sin(a) * r;
      this.summitSporeData.push({ a, r, baseY: y, phase: Math.random() * Math.PI * 2 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.summitSporeMat = new THREE.PointsMaterial({
      color: 0xfef3c7,
      size: 0.065,
      map: this.particleTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.summitSpores = new THREE.Points(geo, this.summitSporeMat);
    this.rootGroup.add(this.summitSpores);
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

    const { geo, surfaceSpots, peakY } = buildFloatingMountainGeometry(seed, 'high');
    this.peakY = peakY;
    if (this.dandelionBloom) {
      this.dandelionBloom.position.set(0, this.peakY - 0.04, 0);
    }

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

  // 山顶凝结的 3D 微光蒲公英（用于无弹窗问风与蓄力微颤）
  _buildDandelionBloom() {
    this.dandelionBloom = new THREE.Group();
    this.dandelionBloom.position.set(0, this.peakY - 0.04, 0);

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
    headGroup.add(core);

    // 32 根微光冠毛绒丝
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
    const fluffGeo = new THREE.BufferGeometry().setFromPoints(segPts);
    const fluffLines = new THREE.LineSegments(
      fluffGeo,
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

  // 发出去动效：68 颗发光蒲公英种子从山顶炸开，随风盘旋飞向深空星海
  launchDandelionSeeds() {
    this.dandelionState = 'listening';
    this.dandelionCharge = 0;
    this.dandelionBloom.visible = false;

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

  // 收到回复动效：一颗最亮的金色光籽从星海高处缓缓盘旋降落回山顶，落定绽开金色涟漪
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

  _spawnPeakRipple() {
    const geo = new THREE.RingGeometry(0.15, 0.24, 48);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf6d58e,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, this.peakY + 0.25, 0);
    this.rootGroup.add(mesh);
    this.peakRipples.push({ mesh, mat, life: 0 });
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

    // 跃迁光环波纹（随 wormholeFlash 扩张并旋转，紧跟相机前方）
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

    this.scene.add(this.wormholeGroup);
  }

  rebuildForSeed(seed, relics = []) {
    this._buildMountain(seed);
    this._buildCompanionIslets(seed);
    this.setRelics(relics);
    this.rootGroup.position.y = -0.55;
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

  // 将岁物图鉴中已安放的 12 类遗珍实体化为 3D 浮山山坡/近空微光小物
  setPlacedRelics(relics = []) {
    for (const item of this.placedRelicItems) this.rootGroup.remove(item.group);
    this.placedRelicItems = [];
    if (!relics || !relics.length) return;

    const kindPalette = {
      amber_bottle: 0xf6d58e,
      chrono_watch: 0x7be3f6,
      wind_chime: 0xaef6ff,
      snow_seal: 0xe2eefc,
      stone_lantern: 0xffc978,
      arch: 0x94a3b8,
      monolith: 0xc4b5fd,
      bonsai: 0x6ee7b7,
      paper_boat: 0xfff8dc,
      hourglass: 0xfbbf24,
      crescent: 0xfde68a,
      bell: 0xf9a8d4
    };
    const airborneKinds = new Set(['wind_chime', 'paper_boat', 'hourglass', 'crescent', 'bell']);

    relics.slice(0, 12).forEach((relic, idx) => {
      const kind = inferRelicKind(relic);
      const colorHex = kindPalette[kind] || 0xf6d58e;
      const isAirborne = airborneKinds.has(kind);

      let hash = 0;
      const keyStr = String(relic.id || relic.name || kind || idx);
      for (let i = 0; i < keyStr.length; i++) hash = (hash * 31 + keyStr.charCodeAt(i)) | 0;
      const rand = mulberry32(Math.abs(hash) + 409 + idx * 17);

      const group = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.42,
        roughness: 0.34,
        metalness: 0.2,
        flatShading: true
      });
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x8fa3b8, roughness: 0.82, flatShading: true });

      if (kind === 'amber_bottle') {
        const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.08, 0.19, 7), mat);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.038, 0.05, 6), trimMat);
        cap.position.y = 0.12;
        group.add(bottle, cap);
      } else if (kind === 'chrono_watch') {
        const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.016, 8, 24), mat);
        const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 8, 20), mat);
        r2.rotation.x = Math.PI / 2;
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }));
        group.add(r1, r2, core);
      } else if (kind === 'wind_chime') {
        const topCone = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.12, 6), trimMat);
        topCone.position.y = 0.08;
        const botCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.058, 0), mat);
        botCrystal.position.y = -0.06;
        group.add(topCone, botCrystal);
      } else if (kind === 'snow_seal') {
        const c1 = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), mat);
        const c2 = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), mat);
        c2.position.set(0.06, -0.03, 0.04);
        c2.rotation.z = 0.5;
        group.add(c1, c2);
      } else if (kind === 'stone_lantern') {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.05, 6), trimMat);
        base.position.y = -0.07;
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), mat);
        const roof = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.07, 6), trimMat);
        roof.position.y = 0.075;
        group.add(base, lamp, roof);
      } else if (kind === 'arch') {
        const leftP = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.045), trimMat);
        leftP.position.set(-0.075, 0, 0);
        const rightP = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.045), trimMat);
        rightP.position.set(0.075, 0, 0);
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.05), mat);
        lintel.position.set(0, 0.09, 0);
        group.add(leftP, rightP, lintel);
      } else if (kind === 'monolith') {
        const slab = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.24, 0.04), trimMat);
        slab.rotation.z = -0.14;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.01, 6, 20), mat);
        ring.rotation.x = Math.PI / 3;
        group.add(slab, ring);
      } else if (kind === 'bonsai') {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.028, 0.18, 5), trimMat);
        const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.016, 0.11, 5), trimMat);
        b1.position.set(0.045, 0.04, 0);
        b1.rotation.z = -0.65;
        const bud = new THREE.Mesh(new THREE.OctahedronGeometry(0.052, 0), mat);
        bud.position.set(0.075, 0.09, 0);
        group.add(stem, b1, bud);
      } else if (kind === 'paper_boat') {
        const hull = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.065, 4), mat);
        hull.rotation.x = Math.PI;
        hull.scale.set(1.3, 0.7, 0.75);
        const sail = new THREE.Mesh(new THREE.TetrahedronGeometry(0.06, 0), mat);
        sail.position.y = 0.045;
        group.add(hull, sail);
      } else if (kind === 'hourglass') {
        const topCone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.11, 8), mat);
        topCone.rotation.x = Math.PI;
        topCone.position.y = 0.055;
        const botCone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.11, 8), mat);
        botCone.position.y = -0.055;
        group.add(topCone, botCone);
      } else if (kind === 'crescent') {
        const arc = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.022, 8, 24, Math.PI * 1.25), mat);
        arc.rotation.z = 0.4;
        group.add(arc);
      } else {
        const bellBody = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.16, 10, 1, true), mat);
        const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), trimMat);
        clapper.position.y = -0.075;
        group.add(bellBody, clapper);
      }

      const aura = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.particleTex,
          color: colorHex,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        })
      );
      aura.scale.setScalar(0.55);
      group.add(aura);

      const angle = (idx / Math.max(1, Math.min(12, relics.length))) * Math.PI * 2 + rand() * 0.5;
      const radius = isAirborne ? (1.15 + (idx % 3) * 0.35) : (0.62 + (idx % 3) * 0.28);
      const baseY = isAirborne
        ? (1.15 + (idx % 3) * 0.28 + (rand() - 0.5) * 0.14)
        : (0.72 + (1 - (radius - 0.62) * 0.45) * 0.85 + (rand() - 0.5) * 0.12);
      group.position.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius);
      this.rootGroup.add(group);
      this.placedRelicItems.push({
        group,
        aura,
        baseY,
        isAirborne,
        lag: 0.2 + (idx % 5) * 0.18,
        rotSpeed: 0.01 + rand() * 0.012
      });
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
    this.launchDandelionSeeds();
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

    if (this.state.scaleLog > -0.55 && this.relicMeshes.length) {
      const hits = this.raycaster.intersectObjects(this.relicMeshes, true);
      if (hits.length > 0 && hits[0].object.userData?.relic) {
        this.callbacks.onRelicTap?.(hits[0].object.userData.relic);
        return true;
      }
    }

    if (this.state.scaleLog <= -0.25 && this.galaxyNodes.length) {
      // 优先使用精确屏幕空间中心距离拾取（38px 容错，避免隐藏 miniMesh 或大尺寸 Sprite 抢占命中）
      let bestPlanet = null;
      let bestPx = 38;
      for (const n of this.galaxyNodes) {
        this._projVec.set(n.planet.x, n.group.position.y, n.planet.z).project(this.camera);
        if (this._projVec.z >= 1 || this._projVec.z < -1) continue;
        const sx = (this._projVec.x * 0.5 + 0.5) * rect.width + rect.left;
        const sy = (-this._projVec.y * 0.5 + 0.5) * rect.height + rect.top;
        const dPx = Math.hypot(sx - clientX, sy - clientY);
        if (dPx < bestPx) {
          bestPx = dPx;
          bestPlanet = n.planet;
        }
      }
      if (bestPlanet) {
        this.callbacks.onGalaxyPlanetTap?.(bestPlanet, isDouble);
        return true;
      }

      // 兜底：对当前可见的 3D 迷你浮山做精确射线拾取
      const hitTargets = [];
      for (const n of this.galaxyNodes) {
        if (n.miniMesh && n.miniMesh.visible) hitTargets.push(n.miniMesh);
      }
      if (hitTargets.length) {
        const hits = this.raycaster.intersectObjects(hitTargets, false);
        if (hits.length > 0 && hits[0].object.userData?.galaxyPlanet) {
          this.callbacks.onGalaxyPlanetTap?.(hits[0].object.userData.galaxyPlanet, isDouble);
          return true;
        }
      }
    }

    return false;
  }

  getProjectedLabels() {
    const s = this.state;
    const labels = [];
    const w = innerWidth;
    const h = innerHeight;

    const tr = this.callbacks.t || ((k) => k);

    // 第 8 层级：宇宙丝网原点标识
    if (s.scaleLog < -6.15) {
      const alpha = smoothstep(-6.15, -6.75, s.scaleLog);
      this._projVec.set(0, 180, 0).project(this.camera);
      if (this._projVec.z < 1) {
        labels.push({
          text: tr('cosmicOriginLabel'),
          x: (this._projVec.x * 0.5 + 0.5) * w,
          y: (-this._projVec.y * 0.5 + 0.5) * h,
          kind: 'home',
          alpha: alpha * 0.92
        });
      }
    }

    // 第 7 层级：超星系团名称投影
    if (s.scaleLog < -4.95 && s.scaleLog > -6.85) {
      const alpha = smoothstep(-4.95, -5.55, s.scaleLog) * (1 - smoothstep(-6.35, -6.85, s.scaleLog));
      for (const sc of this.superClusters) {
        this._projVec.set(sc.x, sc.y + sc.baseScale * 0.45, sc.z).project(this.camera);
        if (this._projVec.z < 1) {
          const sx = (this._projVec.x * 0.5 + 0.5) * w;
          const sy = (-this._projVec.y * 0.5 + 0.5) * h;
          if (sx > 40 && sx < w - 40 && sy > 40 && sy < h - 40) {
            labels.push({ text: sc.name, x: sx, y: sy, kind: 'nebula', alpha: alpha * 0.82 });
          }
        }
      }
    }

    // 第 6 层级：6 大星云诗意名称
    if (s.scaleLog < -3.25 && s.scaleLog > -5.55) {
      const alpha = smoothstep(-3.25, -3.95, s.scaleLog) * (1 - smoothstep(-4.95, -5.55, s.scaleLog));
      this.nebulaClouds.forEach((nc, idx) => {
        this._projVec.set(nc.def.cx, nc.def.cy + 28, nc.def.cz).project(this.camera);
        if (this._projVec.z < 1) {
          const sx = (this._projVec.x * 0.5 + 0.5) * w;
          const sy = (-this._projVec.y * 0.5 + 0.5) * h;
          if (sx > 30 && sx < w - 30 && sy > 30 && sy < h - 30) {
            labels.push({
              text: tr(`nebula_${idx}`),
              x: sx,
              y: sy,
              kind: 'nebula',
              alpha: alpha * 0.88
            });
          }
        }
      });
    }

    // 第 4~5 层级：星海星球标签（按优先级 + 屏幕防重叠稀疏化，彻底消除拥挤堆叠）
    if (s.scaleLog < -0.75 && s.scaleLog > -3.65) {
      const alpha = smoothstep(-0.75, -1.25, s.scaleLog) * (1 - smoothstep(-3.05, -3.65, s.scaleLog));
      const candidates = [];
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let i = 0; i < this.galaxyNodes.length; i++) {
        const n = this.galaxyNodes[i];
        const p = n.planet;
        const isFocused = Boolean(s.focusedGalaxyPlanet && Number(s.focusedGalaxyPlanet.seed) === Number(p.seed));
        this._projVec.set(p.x, n.group.position.y + 2.6, p.z).project(this.camera);
        if (this._projVec.z >= 1 || this._projVec.z < -1) continue;
        const sx = (this._projVec.x * 0.5 + 0.5) * w;
        const sy = (-this._projVec.y * 0.5 + 0.5) * h;
        if (sx <= 36 || sx >= w - 36 || sy <= 48 || sy >= h - 64) continue;
        const priority = isFocused ? 0 : (p.isHome ? 1 : (p.exiled ? 2 : 3));
        const centerDist = Math.hypot(sx - cx, sy - cy);
        candidates.push({ p, sx, sy, isFocused, priority, centerDist });
      }
      candidates.sort((a, b) => (a.priority - b.priority) || (a.centerDist - b.centerDist));
      const placed = [];
      const maxLabels = w < 640 ? 8 : 12;
      for (const c of candidates) {
        if (placed.length >= maxLabels && !c.isFocused) break;
        const overlaps = !c.isFocused && placed.some((o) => Math.abs(o.sx - c.sx) < 118 && Math.abs(o.sy - c.sy) < 30);
        if (overlaps) continue;
        placed.push(c);
        labels.push({
          seed: c.p.seed,
          focused: c.isFocused,
          text: c.p.isHome
            ? tr('homePlanetTag', { id: c.p.planetId })
            : (c.p.exiled ? tr('exiledPlanetTag', { id: c.p.planetId, count: c.p.relicCount }) : tr('activePlanetTag', { id: c.p.planetId })),
          x: c.sx,
          y: c.sy,
          kind: c.p.exiled ? 'exiled' : (c.p.isHome ? 'home' : 'active'),
          alpha: alpha * (c.isFocused ? 1.0 : (c.p.exiled || c.p.isHome ? 0.9 : 0.74))
        });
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
    const effectiveDay = (s.expeditionTarget || s.gazingTarget)
      ? ((Math.abs(Number(s.currentSeed) || 1) % 28) + 1)
      : s.day;
    const seasonA = getSeasonProfile(effectiveDay);
    const seasonB = getOppositeSeasonProfile(effectiveDay);
    const effectiveWeather = s.weatherOverride === 'auto' ? seasonA.defaultWeather : s.weatherOverride;
    const tod = getTimeOfDayPalette(s.timeOfDayOverride, seasonA);

    const breathMain = sampleBreath(s.time, 0);
    const breathHalo = sampleBreath(s.time, 0.25);
    const breathDebris = sampleBreath(s.time, 0.45);
    this.callbacks.onBreathTick?.(breathMain);

    // 8 级疏朗连续对数语义缩放权重（拉宽跨度 -7.6 .. +1.8，每层留足纵深不拥挤）：
    // ① 峰顶微境 (+0.85..+1.80)  ② 孤山全貌 (-0.55..+0.85)  ③ 伴星近域 (-1.45..-0.55)  ④ 群山星域 (-2.80..-1.45)
    // ⑤ 浮山星海 (-4.20..-2.80)  ⑥ 多星云域 (-5.50..-4.20)  ⑦ 超星系团 (-6.65..-5.50)  ⑧ 宇宙丝网 (-7.60..-6.65)
    const sl = s.scaleLog;
    const microVis = smoothstep(0.55, 1.35, sl);
    const mountainVis = 1 - smoothstep(-1.15, -2.05, sl);
    const clusterVis = smoothstep(-0.85, -1.55, sl) * (1 - smoothstep(-2.85, -3.55, sl));
    const starPointVis = smoothstep(-1.35, -2.15, sl) * (1 - smoothstep(-4.45, -5.25, sl));
    const nebulaVis = smoothstep(-2.65, -3.65, sl) * (1 - smoothstep(-5.45, -6.25, sl));
    const superClusterVis = smoothstep(-4.55, -5.55, sl) * (1 - smoothstep(-6.55, -7.25, sl));
    const cosmicWebVis = smoothstep(-5.85, -6.75, sl);

    const deepSpaceBlend = smoothstep(-0.75, -2.25, sl);
    if (deepSpaceBlend > 0.65) {
      document.body.style.background = `radial-gradient(circle at 50% 42%, #0c162b 0%, #050914 55%, #020308 100%)`;
    } else {
      document.body.style.background = `radial-gradient(circle at 50% 35%, ${tod.skyBot} 0%, ${tod.skyMid} 45%, ${tod.skyTop} 100%)`;
    }

    const fogBase = effectiveWeather === 'fog' ? 0.052 : (effectiveWeather === 'rain' ? 0.025 : 0.01);
    const fogTarget = fogBase * (1 - deepSpaceBlend * 0.96);
    this.scene.fog.density += (fogTarget - this.scene.fog.density) * 0.06;
    this.scene.fog.color.set(deepSpaceBlend > 0.5 ? '#040710' : tod.skyMid);

    const auroraTarget = ((effectiveWeather === 'aurora' || s.timeOfDayOverride === 'night') ? 0.24 : 0.0) * mountainVis;
    this.auroraMat.opacity += (auroraTarget - this.auroraMat.opacity) * 0.04;
    this.auroraMesh.position.x = Math.sin(s.time * 0.2) * 1.4;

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
    this.starMat.opacity = Math.max(tod.starOpacity, 0.58 + deepSpaceBlend * 0.38);
    this.leyMat.color.setHex(seasonA.leyHex);
    this.leyMat.opacity = (0.22 + breathMain * 0.26) * mountainVis;
    this.voidHaloMat.opacity = (0.06 + breathHalo * 0.12) * mountainVis;
    this.celestialMat.color.setHex(tod.sunHex);
    this.celestial.visible = mountainVis > 0.05;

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

    // 8 级广域对数轨道相机（峰顶微境 dist≈1.35；孤山≈7.4；星海≈130；星云≈520；超星系团≈1600；宇宙丝网≈6000）
    if (this.entryEase < 1) {
      this.entryEase = Math.min(1, this.entryEase + 0.018);
    }
    const easeOut = 1 - Math.pow(1 - this.entryEase, 3);
    const entryDistBoost = (1 - easeOut) * 3.8;
    const entryPitchBoost = (1 - easeOut) * 0.22;

    const rawDist = 7.4 * Math.exp(-sl * 0.96) + entryDistBoost;
    const dist = Math.max(1.2, rawDist);
    const pitchClamped = Math.max(-0.52, Math.min(1.46, s.pitch + entryPitchBoost));
    const panBlend = smoothstep(-0.85, -1.55, sl);
    const lookX = s.panX * panBlend;
    const lookZ = s.panZ * panBlend;
    // 推入「峰顶微境」时视线柔和抬升至峰顶，星海锁定目标时精准对准目标星球高度 panY
    const lookY = (s.panY || 0) * panBlend + (-0.25 * (1 - microVis) + this.peakY * 0.62 * microVis) * mountainVis;

    this.camera.position.set(
      lookX + Math.sin(s.yaw) * Math.cos(pitchClamped) * dist,
      lookY + Math.sin(pitchClamped) * dist + 0.15 * (1 - microVis),
      lookZ + Math.cos(s.yaw) * Math.cos(pitchClamped) * dist
    );
    this.camera.lookAt(lookX, lookY, lookZ);

    // 星空远景粒子尺寸自适应，确保从微观到宇宙丝网均清晰锐利
    this.starMat.size = 24 + Math.min(140, dist * 0.022);

    // 主浮山 12 秒非对称生命呼吸
    this.rootGroup.visible = mountainVis > 0.02;
    this.rootGroup.position.y = (breathMain - 0.5) * 0.36;
    this.rootGroup.scale.setScalar((0.985 + breathMain * 0.03) * (0.35 + 0.65 * mountainVis));

    // 山顶 3D 蒲公英凝结与蓄力微颤动画
    if (this.dandelionBloom) {
      const wantShow = this.dandelionState === 'ready' || this.dandelionState === 'charging';
      const targetS = wantShow ? (1.0 + this.dandelionCharge * 0.25) : 0.001;
      const curS = this.dandelionBloom.scale.x;
      const nextS = curS + (targetS - curS) * 0.14;
      this.dandelionBloom.scale.setScalar(nextS);
      this.dandelionBloom.visible = nextS > 0.02;
      if (this.dandelionBloom.visible) {
        const tremble = this.dandelionCharge * 0.055;
        this.dandelionHead.position.x = Math.sin(s.time * 42) * tremble;
        this.dandelionHead.position.z = Math.cos(s.time * 38) * tremble;
        this.dandelionHead.rotation.y += 0.015 + this.dandelionCharge * 0.08;
        this.dandelionAuraMat.opacity = 0.45 + breathMain * 0.2 + this.dandelionCharge * 0.35;
      }
    }

    this.voidHalo.scale.setScalar(0.94 + breathHalo * 0.18);
    this.foldRing.material.opacity = this.shaderUniforms.uFoldActive.value * 0.65 * mountainVis;
    this.foldRing.rotation.z = s.time * 0.35 * dir;

    for (const item of this.islets) {
      item.angle += item.speed * 0.008 * dir;
      const bLag = sampleBreath(s.time, item.lag);
      item.mesh.position.x = Math.cos(item.angle) * item.orbitR;
      item.mesh.position.z = Math.sin(item.angle) * item.orbitR;
      item.mesh.position.y = item.baseY + (bLag - 0.5) * 0.42;
      item.mesh.rotation.y += 0.005 * dir;
    }

    const sunA = s.time * 0.1 * dir + (s.day / 28) * Math.PI * 2;
    this.celestial.position.set(Math.cos(sunA) * 14, 5.2 + Math.sin(sunA) * 2.2, Math.sin(sunA) * 14 - 8);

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

    for (const g of this.relicMeshes) {
      g.rotation.y += 0.025;
      g.position.y += Math.sin(s.time * 3.0) * 0.0018;
    }

    for (const v of this.visitorStones) {
      v.angle += 0.005;
      v.mesh.position.set(Math.cos(v.angle) * v.radius, v.y + Math.sin(s.time * 2 + v.angle) * 0.08, Math.sin(v.angle) * v.radius);
    }

    for (const pr of this.placedRelicItems) {
      const bRelic = sampleBreath(s.time, pr.lag);
      pr.group.rotation.y += pr.rotSpeed * dir;
      const bobAmp = pr.isAirborne ? 0.16 : 0.035;
      pr.group.position.y = pr.baseY + (bRelic - 0.5) * bobAmp;
      pr.aura.material.opacity = (0.35 + bRelic * 0.35) * mountainVis;
    }

    // 疏朗星海 & 群山聚合层更新
    this.galaxyGroup.visible = starPointVis > 0.01 || clusterVis > 0.01;
    if (this.galaxyGroup.visible) {
      const planeVis = Math.max(starPointVis, clusterVis);
      for (const pr of this.galaxyPlaneRings || []) {
        pr.mat.opacity = planeVis * pr.baseOp;
      }
      for (const n of this.galaxyNodes) {
        const bNode = sampleBreath(s.time, n.phaseLag);
        n.group.position.y = n.planet.y + (bNode - 0.5) * 0.65;
        if (n.miniMesh) {
          const isCurrentCentered = Number(n.planet.seed) === Number(s.currentSeed) && sl > -1.35;
          n.miniMesh.visible = clusterVis > 0.02 && !isCurrentCentered;
          n.miniMesh.material.opacity = clusterVis * 0.94;
          n.miniMesh.rotation.y += 0.004 * dir;
        }
        const pulse = n.planet.exiled ? (0.88 + 0.36 * Math.sin(s.time * 2.8 + n.phaseLag)) : (0.9 + bNode * 0.2);
        n.spriteMat.opacity = starPointVis * (n.planet.exiled ? 0.96 : 0.8);
        n.sprite.scale.setScalar(n.baseSpriteScale * pulse * (1 + deepSpaceBlend * 1.15));

        if (n.dropMat) {
          n.dropMat.opacity = Math.max(starPointVis, clusterVis) * 0.24;
        }
        if (n.ringMesh) {
          n.ringMesh.material.opacity = starPointVis * (n.planet.exiled ? (0.48 + 0.36 * Math.sin(s.time * 2.6)) : 0.62);
          n.ringMesh.scale.setScalar(1 + (n.planet.exiled ? Math.sin(s.time * 2.6) * 0.24 : bNode * 0.14));
        }
      }
    }

    // 第 1 层级：峰顶微境萤火孢子粒子更新
    if (this.summitSpores) {
      this.summitSpores.visible = microVis > 0.02 && mountainVis > 0.2;
      if (this.summitSpores.visible) {
        this.summitSporeMat.opacity = microVis * (0.55 + breathMain * 0.35);
        const spPos = this.summitSpores.geometry.attributes.position;
        for (let i = 0; i < this.summitSporeData.length; i++) {
          const sd = this.summitSporeData[i];
          sd.a += 0.004 * dir;
          const sy = sd.baseY + Math.sin(s.time * 1.4 + sd.phase) * 0.12 + (breathMain - 0.5) * 0.14;
          spPos.setXYZ(i, Math.cos(sd.a) * sd.r, sy, Math.sin(sd.a) * sd.r);
        }
        spPos.needsUpdate = true;
      }
    }

    // 第 6 层级：6 大双层动态粒子星云更新（柔光云气 Sprite + 旋臂星尘 + 银河尘带）
    this.nebulaGroup.visible = nebulaVis > 0.01;
    if (this.nebulaGroup.visible) {
      for (const mw of this.milkyWaySprites) {
        mw.mat.opacity = nebulaVis * mw.baseOp;
      }
      for (const nc of this.nebulaClouds) {
        nc.group.rotation.y += nc.def.spin * 0.016 * dir;
        const bNeb = sampleBreath(s.time, nc.def.cx === 0 ? 0 : 1.5);
        nc.dustMat.opacity = nebulaVis * (0.58 + bNeb * 0.2);
        for (const puff of nc.puffSprites) {
          puff.mat.opacity = nebulaVis * puff.baseOp * (0.88 + bNeb * 0.24);
          puff.sp.scale.setScalar(puff.baseScale * (0.97 + bNeb * 0.06));
        }
      }
    }

    // 第 7 层级：超星系团更新
    this.superClusterGroup.visible = superClusterVis > 0.01;
    if (this.superClusterGroup.visible) {
      this.superBridgeMat.opacity = superClusterVis * 0.18;
      for (const sc of this.superClusters) {
        sc.disc.rotation.y += sc.spin * dir;
        sc.haloMat.opacity = superClusterVis * (0.28 + breathMain * 0.12);
        sc.coreMat.opacity = superClusterVis * 0.85;
        sc.pMat.opacity = superClusterVis * 0.72;
        sc.halo.scale.setScalar(sc.baseScale * (0.96 + breathMain * 0.08));
      }
    }

    // 第 8 层级：宇宙大尺度纤维丝网更新
    this.cosmicWebGroup.visible = cosmicWebVis > 0.01;
    if (this.cosmicWebGroup.visible) {
      this.cosmicWebGroup.rotation.y += 0.00018 * dir;
      this.cosmicWebLineMat.opacity = cosmicWebVis * (0.26 + breathMain * 0.12);
      this.cosmicNodeMat.opacity = cosmicWebVis * 0.9;
      this.cosmicOriginHaloMat.opacity = cosmicWebVis * (0.38 + breathMain * 0.22);
      this.cosmicOriginHalo.scale.setScalar(660 * (0.95 + breathMain * 0.12));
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

    // 蒲公英发出去：星尘盘旋升空飞向星海
    for (let i = this.dandelionBursts.length - 1; i >= 0; i--) {
      const b = this.dandelionBursts[i];
      b.life += 0.016;
      const p = b.points.geometry.attributes.position;
      for (let k = 0; k < b.vels.length; k++) {
        const v = b.vels[k];
        const x = p.getX(k) + v.vx + Math.sin(s.time * 2.2 + v.phase) * 0.012;
        const y = p.getY(k) + v.vy;
        const z = p.getZ(k) + v.vz + Math.cos(s.time * 2.0 + v.phase) * 0.012;
        p.setXYZ(k, x, y, z);
      }
      p.needsUpdate = true;
      b.points.material.opacity = Math.max(0, 1 - b.life / b.maxLife);
      if (b.life > b.maxLife) {
        this.rootGroup.remove(b.points);
        this.dandelionBursts.splice(i, 1);
      }
    }

    // 蒲公英收到回复：金色光籽从星海缓缓盘旋降落回山顶
    for (let i = this.dandelionReturnSeeds.length - 1; i >= 0; i--) {
      const rs = this.dandelionReturnSeeds[i];
      rs.progress += 0.016 / rs.duration;
      const t = Math.min(1, rs.progress);
      const ease = 1 - Math.pow(1 - t, 3);
      const spiralR = (1 - ease) * 2.1;
      const angle = (1 - ease) * Math.PI * 2.4;
      rs.group.position.set(
        Math.cos(angle) * spiralR,
        rs.startY + (rs.endY - rs.startY) * ease,
        Math.sin(angle) * spiralR
      );
      if (t >= 1) {
        this.rootGroup.remove(rs.group);
        this.dandelionReturnSeeds.splice(i, 1);
        this._spawnPeakRipple();
        this.dandelionState = 'idle';
        rs.onLanded?.();
      }
    }

    // 山顶落签金色涟漪扩散
    for (let i = this.peakRipples.length - 1; i >= 0; i--) {
      const rp = this.peakRipples[i];
      rp.life += 0.016;
      const t = rp.life / 1.1;
      rp.mesh.scale.setScalar(1 + t * 5.2);
      rp.mat.opacity = Math.max(0, 0.9 * (1 - t));
      if (t >= 1) {
        this.rootGroup.remove(rp.mesh);
        this.peakRipples.splice(i, 1);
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

    // 虫洞跃迁光效（锚定在相机视线前方，确保跃迁登岛与返回母星时清晰可见）
    const wf = Math.max(0, Math.min(1, s.wormholeFlash || 0));
    if (this.wormholeGroup) {
      this.wormholeGroup.visible = wf > 0.008;
      if (this.wormholeGroup.visible) {
        this.wormholeGroup.position.copy(this.camera.position);
        this.wormholeGroup.quaternion.copy(this.camera.quaternion);
        this.wormholeMat.opacity = Math.min(1, wf * 1.05);
        this.wormholePoints.rotation.z += 0.095 * dir;
        this.wormholePoints.position.z = (1 - wf) * 6.5;
        const sc = 0.72 + (1 - wf) * 0.75;
        this.wormholePoints.scale.set(sc, sc, 1);
        for (const wr of this.wormholeRings || []) {
          const pulse = ((1 - wf) + wr.phase) % 1;
          wr.mat.opacity = wf * (1 - pulse) * 0.72;
          const rScale = 0.55 + pulse * 2.2;
          wr.mesh.scale.setScalar(rScale);
        }
      }
    } else {
      this.wormholeMat.opacity = wf * 0.9;
    }

    this.starField.rotation.y += 0.00025 * dir;
    this.renderer.render(this.scene, this.camera);
    if (!this._firstFrameFired) {
      this._firstFrameFired = true;
      this.callbacks.onFirstFrame?.();
    }
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}

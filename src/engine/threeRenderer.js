import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { sampleBreath } from './breath.js';
import { getRealCelestialInfo } from './celestial.js';
import { buildCosmicWeb, buildDynamicNebulae, buildSuperClusters } from './cosmicLayers.js';
import { disposeObject } from './dispose.js';
import { createMicroWorld } from './microWorld.js';
import {
  ART_STYLE_PRESETS,
  buildErodedIsletGeometry,
  createEtherealMountainMaterial,
  createMountainEcosystem,
  createSharedEcologyUniforms,
  createStyleSkyDome,
  getStyleSeasonPalette
} from './mountainEcology.js';
import {
  applyMountainSeasonColors,
  buildFloatingMountainGeometry,
  createNebulaCloudTexture,
  createSoftParticleTexture,
  smoothstep
} from './mountainGeometry.js';
import {
  NATURAL_SEASONS,
  bakeTrailDistanceTexture,
  buildRealisticBranchingTrees,
  buildUniqueFloraSystem,
  createAAATerrainMaterial,
  deriveMountainBiome,
  getSharedPbrMaps,
  loadNaturalHdriEnv
} from './naturalAAA.js';
import { buildPlacedRelicItem } from './relicMeshes.js';
import { getOppositeSeasonProfile, getSeasonProfile, getTimeOfDayPalette, mulberry32 } from './seasons.js';
import { createWeatherSystem } from './weatherSystem.js';

export class ThreeWebGLRenderer {
  constructor(container, sharedState, callbacks = {}) {
    this.container = container;
    this.state = sharedState;
    this.callbacks = callbacks;
    this.disposed = false;
    this.rafId = null;

    const isMobileViewport = Math.min(window.innerWidth || 1024, window.innerHeight || 768) < 640;
    const isCoarsePointer = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
    const isMobileUA = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || '');
    this.isMobile = isMobileViewport || isCoarsePointer || isMobileUA;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0b1829, 0.01);
    const initAspect = innerWidth / Math.max(1, innerHeight);
    this.camera = new THREE.PerspectiveCamera(initAspect < 0.85 ? 56 : 42, initAspect, 0.15, 32000);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: false,
      powerPreference: this.isMobile ? 'default' : 'high-performance'
    });
    this._maxDpr = Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.35 : 2);
    this._currentDpr = this._maxDpr;
    this._emaFps = 60;
    this._lowFpsFrames = 0;
    this._highFpsFrames = 0;
    this._tabHidden = typeof document !== 'undefined' && document.hidden;
    this._contextLost = false;
    this.renderer.setPixelRatio(this._currentDpr);
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = !this.isMobile;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
    this._onContextLost = (e) => {
      e.preventDefault();
      this._contextLost = true;
    };
    this._onContextRestored = () => {
      this._contextLost = false;
      if (this.composer) {
        this.composer.dispose();
        this.composer = null;
        this.gtaoPass = null;
        this.bloomPass = null;
      }
      this._currentDpr = Math.min(this._currentDpr, 1.0);
      this.renderer.setPixelRatio(this._currentDpr);
      this.renderer.setSize(innerWidth, innerHeight);
      this.rebuildForSeed(this.state.currentSeed, this.state.expeditionTarget?.relics || []);
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this._onContextRestored, false);

    this.particleTex = createSoftParticleTexture();
    this.cloudTex = createNebulaCloudTexture();
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();

    this.shaderUniforms = createSharedEcologyUniforms();
    this.shaderUniforms.uMobile.value = this.isMobile ? 1.0 : 0.0;
    this.mountainMaterial = createEtherealMountainMaterial(this.shaderUniforms);
    this.styleSkyDome = createStyleSkyDome(this.shaderUniforms);
    this.scene.add(this.styleSkyDome);

    // 移动端直出渲染（跳过 HalfFloat MSAA EffectComposer 与 Bloom，避免移动 GPU 黑屏/显存溢出）
    this.composer = null;
    this.gtaoPass = null;
    this.bloomPass = null;
    this._naturalEnvMap = null;
    this._hdriLoading = false;
    this._trailMapTex = null;
    this.aaaMountainMaterial = null;
    this.aaaTrees = null;
    this.aaaFlora = null;
    this._activeBiome = null;
    if (!this.isMobile) {
      try {
        const isWebGL2 = this.renderer.capabilities.isWebGL2;
        const supportsHalfFloatRT = isWebGL2 && (
          this.renderer.extensions.has('EXT_color_buffer_float') ||
          this.renderer.extensions.has('EXT_color_buffer_half_float')
        );
        const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
          type: supportsHalfFloatRT ? THREE.HalfFloatType : THREE.UnsignedByteType,
          samples: supportsHalfFloatRT ? 4 : 0
        });
        this.composer = new EffectComposer(this.renderer, rt);
        this.composer.setPixelRatio(this._currentDpr);
        this.composer.setSize(innerWidth, innerHeight);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        try {
          this.gtaoPass = new GTAOPass(this.scene, this.camera, innerWidth, innerHeight);
          this.gtaoPass.blendIntensity = 0.62;
          this.gtaoPass.updateGtaoMaterial({
            radius: 0.24,
            distanceExponent: 1.6,
            thickness: 1.2,
            scale: 1.05,
            samples: 12
          });
          // 排除透明面片/云团/Sprite 光晕/镂空树叶卡/不可见点击碰撞体进入 GTAO 深度法线通道，避免产生方形或环形暗框
          this.gtaoPass.overrideVisibility = () => {
            const cache = this.gtaoPass._visibilityCache;
            this.scene.traverse((obj) => {
              cache.set(obj, obj.visible);
              if (!obj.visible) return;
              if (obj.isPoints || obj.isLine || obj.isSprite) {
                obj.visible = false;
                return;
              }
              const mat = obj.material;
              if (!mat) return;
              const skipMat = (m) => !m || m.visible === false || m.transparent === true || m.depthWrite === false || m.alphaTest > 0;
              if (Array.isArray(mat) ? mat.some(skipMat) : skipMat(mat)) {
                obj.visible = false;
              }
            });
          };
          this.gtaoPass.enabled = false;
          this.composer.addPass(this.gtaoPass);
        } catch {
          this.gtaoPass = null;
        }
        this.bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.36, 0.45, 0.78);
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(new OutputPass());
      } catch {
        this.composer?.dispose();
        this.composer = null;
        this.gtaoPass = null;
        this.bloomPass = null;
      }
    }

    // 灯光系统
    this.hemiLight = new THREE.HemisphereLight(0xaad8ff, 0x1b263b, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffe8c2, 2.2);
    this.sunLight.position.set(6, 9, 5);
    this.sunLight.castShadow = false;
    if (!this.isMobile) {
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.camera.near = 0.5;
      this.sunLight.shadow.camera.far = 16.0;
      const sBound = 3.2;
      this.sunLight.shadow.camera.left = -sBound;
      this.sunLight.shadow.camera.right = sBound;
      this.sunLight.shadow.camera.top = sBound;
      this.sunLight.shadow.camera.bottom = -sBound;
      this.sunLight.shadow.bias = -0.0004;
      this.sunLight.shadow.normalBias = 0.022;
    }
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
    this.synergyGroup = null;
    this.synergyState = { fireflies: null, chrono: null, halo: null };
    this.floatingLanterns = [];
    this.dandelionBursts = [];
    this.sculptGrowStart = 0;
    this.dandelionReturnSeeds = [];
    this.peakRipples = [];
    this.touchParticles = [];
    this.dandelionGlowBoost = 0;
    this.pendingTwinStar = null;
    this.pendingTwinStarGroup = null;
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
    this._buildSoundscapeFx();
    this._buildAgeMarks();
    this.microWorld = createMicroWorld({
      rootGroup: this.rootGroup,
      particleTex: this.particleTex,
      initialCompanion: this.state.companionId || 'traveler'
    });
    if (!this.isMobile) {
      this.microWorld.group.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
    }
    if (this._activeField) {
      const f = this._activeField;
      this.microWorld.setSurfaceSampler((r, a) => f.sampleSurfaceY(Math.cos(a) * r, Math.sin(a) * r, 4));
      if (this.ecologySystem?.trail) this.microWorld.setTrail(this.ecologySystem.trail);
    }
    this._buildCelestialBody();
    this._buildPeriodicComet();
    this._buildFoldSeamRing();
    this._buildWormholeTunnel();

    this.entryEase = 0.0;
    this._firstFrameFired = false;

    this._onResize = () => this.resize();
    this._onVisibilityChange = () => {
      this._tabHidden = Boolean(document.hidden);
    };
    window.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  triggerEntryGlide() {
    this.entryEase = 0.0;
  }

  triggerSculptGrow() {
    this.sculptGrowStart = performance.now();
  }

  _buildSkyAndStars() {
    // 真实星等闪烁银河星空（1 Draw Call 自定义 Shader：黑体光谱色温 + 银道带聚集 + 一等星十字星芒）
    const count = this.isMobile ? 1900 : 3400;
    const pos = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const spikes = new Float32Array(count);
    const rand = mulberry32(20261211);
    const spectral = [
      new THREE.Color(0x9bbcff),
      new THREE.Color(0xcad9ff),
      new THREE.Color(0xf8f7ff),
      new THREE.Color(0xfff4d6),
      new THREE.Color(0xffd2a1),
      new THREE.Color(0xffb56c)
    ];
    const bandAxis = new THREE.Vector3(0.32, 0.86, -0.39).normalize();
    const uAxis = new THREE.Vector3(1, 0, 0).cross(bandAxis).normalize();
    const vAxis = new THREE.Vector3().crossVectors(bandAxis, uAxis).normalize();
    const tmpV = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      const inBand = i < count * 0.40;
      const r = 7600 + rand() * 6400;
      if (inBand) {
        const lon = rand() * Math.PI * 2;
        const lat = (rand() + rand() + rand() - 1.5) * 0.28;
        tmpV.copy(uAxis).multiplyScalar(Math.cos(lon) * Math.cos(lat))
          .addScaledVector(vAxis, Math.sin(lon) * Math.cos(lat))
          .addScaledVector(bandAxis, Math.sin(lat))
          .multiplyScalar(r);
      } else {
        const theta = rand() * Math.PI * 2;
        const phi = Math.acos(2 * rand() - 1);
        tmpV.set(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
      }
      pos[i * 3] = tmpV.x;
      pos[i * 3 + 1] = tmpV.y;
      pos[i * 3 + 2] = tmpV.z;

      const c = spectral[Math.floor(Math.pow(rand(), 0.85) * spectral.length) % spectral.length];
      const bright = 0.56 + 0.44 * rand();
      cols[i * 3] = c.r * bright;
      cols[i * 3 + 1] = c.g * bright;
      cols[i * 3 + 2] = c.b * bright;

      const mag = Math.pow(rand(), 4.2);
      sizes[i] = 1.6 + mag * 13.5;
      phases[i] = rand() * Math.PI * 2;
      spikes[i] = mag > 0.62 ? 1.0 : 0.0;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSpike', new THREE.BufferAttribute(spikes, 1));

    this.starUniforms = {
      uTime: this.shaderUniforms.uTime,
      uOpacity: { value: 0.88 },
      uPixelRatio: { value: this._currentDpr }
    };
    this.starMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: this.starUniforms,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aPhase;
        attribute float aSpike;
        attribute vec3 color;
        uniform float uTime;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vTwinkle;
        varying float vSpike;
        void main() {
          vColor = color;
          vSpike = aSpike;
          vTwinkle = 0.66 + 0.34 * sin(uTime * (1.2 + fract(aPhase) * 2.4) + aPhase);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uPixelRatio * (0.85 + 0.24 * vTwinkle), 1.4, 24.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTwinkle;
        varying float vSpike;
        uniform float uOpacity;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float core = exp(-d * d * 28.0);
          float halo = exp(-d * 6.5) * 0.44;
          float sx = exp(-abs(uv.y) * 34.0) * exp(-abs(uv.x) * 6.5);
          float sy = exp(-abs(uv.x) * 34.0) * exp(-abs(uv.y) * 6.5);
          float spike = (sx + sy) * 0.52 * vSpike;
          float intensity = (core + halo + spike) * vTwinkle;
          vec3 col = mix(vColor, vec3(1.0), core * 0.62);
          gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0) * uOpacity);
        }
      `
    });
    this.starField = new THREE.Points(geo, this.starMat);
    this.scene.add(this.starField);
  }

  // 双层混合星云：由 cosmicLayers.js 构建（含 NASA 实拍按需懒加载）
  _buildDynamicNebulae() {
    const { milkyWaySprites, nebulaClouds, ensureNasaTexturesLoaded } = buildDynamicNebulae({
      nebulaGroup: this.nebulaGroup,
      cloudTex: this.cloudTex,
      particleTex: this.particleTex,
      mobile: this.isMobile
    });
    this.milkyWaySprites = milkyWaySprites;
    this.nebulaClouds = nebulaClouds;
    this._ensureNasaNebulae = ensureNasaTexturesLoaded;
  }

  // 构建疏朗、零重叠的「浮山星海总图」（最小星间距 18，母星周围 26 单位静谧留白）
  setGalaxyPlanets(planets = [], homeSeed, homePlanetId) {
    while (this.galaxyGroup.children.length > 0) {
      const child = this.galaxyGroup.children[0];
      disposeObject(child);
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

    list.forEach((p, idx) => {
      const nodeGroup = new THREE.Group();
      nodeGroup.position.set(p.x, p.y, p.z);

      const planetDay = p.isHome
        ? this.state.day
        : ((Math.abs(Number(p.seed) || 1) % 28) + 1);
      const planetSeason = getSeasonProfile(planetDay);
      const spriteColor = p.isHome ? 0xf6d58e : planetSeason.topHex;

      let miniMesh = null;
      let atmosMesh = null;
      let atmosMat = null;
      let planetRingMesh = null;
      let planetRingMat = null;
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

        // 菲涅耳行星大气外晕层
        atmosMat = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: THREE.BackSide,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uColor: { value: new THREE.Color(p.exiled ? 0xfbbf24 : planetSeason.leyHex) },
            uOpacity: { value: 0.0 }
          },
          vertexShader: /* glsl */ `
            varying vec3 vN;
            varying vec3 vV;
            void main() {
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vN = normalize(normalMatrix * normal);
              vV = normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }
          `,
          fragmentShader: /* glsl */ `
            varying vec3 vN;
            varying vec3 vV;
            uniform vec3 uColor;
            uniform float uOpacity;
            void main() {
              float rim = pow(1.0 - max(0.0, dot(vN, -vV)), 2.5);
              gl_FragColor = vec4(uColor * 1.4, rim * uOpacity);
            }
          `
        });
        atmosMesh = new THREE.Mesh(new THREE.SphereGeometry(2.15, 16, 12), atmosMat);
        nodeGroup.add(atmosMesh);

        // 约 30% 远星按种子自带倾斜光尘星环
        if ((Math.abs(Number(p.seed) || 0) % 10) < 3) {
          planetRingMat = new THREE.MeshBasicMaterial({
            color: p.exiled ? 0xf6d58e : planetSeason.leyHex,
            transparent: true,
            opacity: 0,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending
          });
          planetRingMesh = new THREE.Mesh(new THREE.RingGeometry(2.35, 3.65, 36), planetRingMat);
          planetRingMesh.rotation.set(Math.PI * 0.42 + ((p.seed % 7) - 3) * 0.08, 0.25, ((p.seed % 5) - 2) * 0.14);
          nodeGroup.add(planetRingMesh);
        }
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
      let homeOuterRing = null;
      if (p.exiled || p.isHome) {
        const ringGeo = new THREE.RingGeometry(1.5, 1.75, 36);
        const ringMat = new THREE.MeshBasicMaterial({
          color: p.isHome ? 0xf6d58e : 0xfbbf24,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = -Math.PI / 2;
        ringMesh.userData = { galaxyPlanet: p };
        nodeGroup.add(ringMesh);
      }
      if (p.isHome) {
        // 母星外圈金色柔光双环：无需文字标签也能在星海中一眼定位“我的浮山”
        const outerGeo = new THREE.RingGeometry(2.15, 2.34, 48);
        const outerMat = new THREE.MeshBasicMaterial({
          color: 0xf6d58e,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        homeOuterRing = new THREE.Mesh(outerGeo, outerMat);
        homeOuterRing.rotation.x = -Math.PI / 2;
        nodeGroup.add(homeOuterRing);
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
        atmosMesh,
        atmosMat,
        planetRingMesh,
        planetRingMat,
        sprite,
        spriteMat,
        baseSpriteScale,
        ringMesh,
        homeOuterRing,
        dropMat,
        phaseLag: (idx % 9) * 0.42
      });
    });
    this._rebuildResonanceLines();
    this._rebuildConstellationTrail();
  }

  setResonanceLinks(planetIds = []) {
    this._resonancePlanetIds = new Set((planetIds || []).filter(Boolean));
    this._rebuildResonanceLines();
    this._rebuildConstellationTrail();
  }

  setConstellationTrail(planetIds = [], visible = true) {
    this._constellationIds = Array.isArray(planetIds) ? planetIds.filter(Boolean) : [];
    this._constellationVisible = Boolean(visible);
    this._rebuildConstellationTrail();
  }

  _rebuildConstellationTrail() {
    if (this.constellationLine) {
      disposeObject(this.constellationLine);
      this.galaxyGroup.remove(this.constellationLine);
      this.constellationLine = null;
      this.constellationMat = null;
    }
    if (!this._constellationVisible || !this._constellationIds?.length || !this.galaxyNodes.length) return;
    const byId = new Map(this.galaxyNodes.map((n) => [n.planet.planetId, n]));
    const pts = [new THREE.Vector3(0, 0.7, 0)];
    for (const pid of this._constellationIds) {
      const node = byId.get(pid);
      if (node && !node.planet.isHome) {
        pts.push(new THREE.Vector3(node.planet.x, (node.planet.y || 0) + 0.7, node.planet.z));
      }
    }
    if (pts.length < 2) return;
    this.constellationMat = new THREE.LineBasicMaterial({
      color: 0x7be3f6,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending
    });
    this.constellationLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), this.constellationMat);
    this.galaxyGroup.add(this.constellationLine);
  }

  _rebuildResonanceLines() {
    if (this.resonanceLinesGroup) {
      disposeObject(this.resonanceLinesGroup);
      this.galaxyGroup.remove(this.resonanceLinesGroup);
      this.resonanceLinesGroup = null;
      this.resonanceLineMat = null;
    }
    if (!this._resonancePlanetIds?.size || !this.galaxyNodes.length) return;
    const pts = [];
    for (const n of this.galaxyNodes) {
      if (!n.planet.isHome && this._resonancePlanetIds.has(n.planet.planetId)) {
        pts.push(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(n.planet.x, (n.planet.y || 0) + 0.5, n.planet.z));
      }
    }
    if (!pts.length) return;
    this.resonanceLineMat = new THREE.LineBasicMaterial({
      color: 0xf6d58e,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending
    });
    this.resonanceLinesGroup = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), this.resonanceLineMat);
    this.galaxyGroup.add(this.resonanceLinesGroup);
  }

  // 第 7 层级：超星系团（由 cosmicLayers.js 构建）
  _buildSuperClusters() {
    const { superClusters, superBridgeMat } = buildSuperClusters({
      superClusterGroup: this.superClusterGroup,
      cloudTex: this.cloudTex,
      particleTex: this.particleTex
    });
    this.superClusters = superClusters;
    this.superBridgeMat = superBridgeMat;
  }

  // 第 8 层级：宇宙大尺度纤维丝网（由 cosmicLayers.js 构建）
  _buildCosmicWeb() {
    const { cosmicNodeMat, cosmicWebLineMat, cosmicOriginHalo, cosmicOriginHaloMat } = buildCosmicWeb({
      cosmicWebGroup: this.cosmicWebGroup,
      cloudTex: this.cloudTex,
      particleTex: this.particleTex
    });
    this.cosmicNodeMat = cosmicNodeMat;
    this.cosmicWebLineMat = cosmicWebLineMat;
    this.cosmicOriginHalo = cosmicOriginHalo;
    this.cosmicOriginHaloMat = cosmicOriginHaloMat;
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

  _buildAuroraRibbon(seed = 102) {
    if (this.auroraMesh) {
      this.auroraMesh.traverse((obj) => {
        if (obj.isMesh) {
          obj.geometry?.dispose();
          obj.material?.dispose();
        }
      });
      this.scene.remove(this.auroraMesh);
    }

    const rand = mulberry32((Math.abs(Number(seed) || 102) * 977 + 131) >>> 0);
    const AURORA_PALETTES = [
      { low: 0x34f5c5, mid: 0x22d3ee, high: 0x7c3aed }, // 极地翡青紫
      { low: 0x4ade80, mid: 0x2dd4bf, high: 0x6366f1 }, // 冰岛翠绿靛
      { low: 0x5eead4, mid: 0xf472b6, high: 0x8b5cf6 }, // 极夜霓虹玫
      { low: 0x67e8f9, mid: 0x38bdf8, high: 0xc084fc }  // 星海冰蓝紫
    ];
    const pal = AURORA_PALETTES[Math.floor(rand() * AURORA_PALETTES.length)];
    const curtainCount = this.isMobile ? 2 : 3;

    const group = new THREE.Group();
    this._auroraUniformsList = [];

    for (let c = 0; c < curtainCount; c++) {
      const span = 26 + rand() * 14;
      const height = 4.6 + rand() * 3.0;
      const geo = new THREE.PlaneGeometry(span, height, this.isMobile ? 42 : 72, 10);
      const pos = geo.attributes.position;
      const freq1 = 0.16 + rand() * 0.18;
      const freq2 = 0.34 + rand() * 0.24;
      const phase1 = rand() * Math.PI * 2;
      const phase2 = rand() * Math.PI * 2;
      const amp1 = 2.2 + rand() * 2.4;
      const amp2 = 0.9 + rand() * 1.4;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = Math.sin(x * freq1 + phase1) * amp1 + Math.cos(x * freq2 + phase2) * amp2;
        const arch = -0.012 * x * x;
        pos.setY(i, y + arch);
        pos.setZ(i, z);
      }
      geo.computeVertexNormals();

      const uniforms = {
        uTime: this.shaderUniforms.uTime,
        uOpacity: { value: 0.0 },
        uSeed: { value: rand() * 31.4 + c * 7.1 },
        uColLow: { value: new THREE.Color(pal.low) },
        uColMid: { value: new THREE.Color(pal.mid) },
        uColHigh: { value: new THREE.Color(pal.high) }
      };
      this._auroraUniformsList.push(uniforms);

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms,
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uSeed;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 p = position;
            float wave = sin(p.x * 0.26 + uTime * 0.45 + uSeed) * 0.55
                       + cos(p.x * 0.52 - uTime * 0.32 + uSeed * 1.3) * 0.28;
            p.z += wave * (0.35 + uv.y * 0.9);
            p.y += sin(p.x * 0.18 + uTime * 0.28 + uSeed) * 0.22;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uOpacity;
          uniform float uSeed;
          uniform vec3 uColLow;
          uniform vec3 uColMid;
          uniform vec3 uColHigh;
          varying vec2 vUv;

          float aHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float aNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(aHash(i), aHash(i + vec2(1,0)), f.x), mix(aHash(i + vec2(0,1)), aHash(i + vec2(1,1)), f.x), f.y);
          }
          void main() {
            float xEdge = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
            float curtainFold = sin(vUv.x * 16.0 + uTime * 0.38 + uSeed) * 0.5 + 0.5;
            float rays = aNoise(vec2(vUv.x * 28.0 + uTime * 0.18 + uSeed, vUv.y * 2.2 - uTime * 0.14)) * 0.65
                       + aNoise(vec2(vUv.x * 58.0 - uTime * 0.26 + uSeed, vUv.y * 3.5)) * 0.35;
            float rayMask = smoothstep(0.24, 0.86, rays * (0.68 + 0.45 * curtainFold));

            // 真实极光下沿锐利发光、向上羽化淡出
            float lowerBand = smoothstep(0.02, 0.20, vUv.y);
            float upperFade = pow(1.0 - smoothstep(0.18, 0.98, vUv.y), 1.45);
            float verticalProfile = lowerBand * upperFade;

            vec3 col = mix(uColLow, uColMid, smoothstep(0.08, 0.48, vUv.y));
            col = mix(col, uColHigh, smoothstep(0.42, 0.92, vUv.y));
            float shimmer = 0.78 + 0.35 * sin(vUv.x * 36.0 - uTime * 1.6 + uSeed);
            float alpha = xEdge * verticalProfile * (0.35 + 0.95 * rayMask) * shimmer * uOpacity;
            if (alpha < 0.004) discard;
            gl_FragColor = vec4(col * (1.15 + rayMask * 0.55), alpha);
          }
        `
      });

      const ribbon = new THREE.Mesh(geo, mat);
      ribbon.position.set(
        (rand() - 0.5) * 6.0,
        4.6 + c * 1.15 + rand() * 1.2,
        -13.5 - c * 3.2 - rand() * 3.0
      );
      ribbon.rotation.y = (rand() - 0.5) * 0.48;
      ribbon.rotation.z = (rand() - 0.5) * 0.12;
      group.add(ribbon);
    }

    this.auroraMat = { opacity: 0.0 };
    this.auroraMesh = group;
    this.scene.add(this.auroraMesh);
  }

  _getActiveTraits() {
    if (this.state.expeditionTarget || this.state.gazingTarget || this.state.visitingTarget) return null;
    return this.state.mountainTraits || null;
  }

  _buildMountain(seed) {
    if (this.mountainMesh) {
      this.mountainMesh.geometry?.dispose();
      this.rootGroup.remove(this.mountainMesh);
      this.mountainMesh = null;
    }
    if (this.ecologySystem) {
      this.ecologySystem.dispose();
      this.rootGroup.remove(this.ecologySystem.group);
      this.ecologySystem = null;
      this.floraGroup = null;
    }
    if (this.aaaTrees) {
      this.rootGroup.remove(this.aaaTrees.group);
      this.aaaTrees.dispose();
      this.aaaTrees = null;
    }
    if (this.aaaFlora) {
      this.rootGroup.remove(this.aaaFlora.group);
      this.aaaFlora.dispose();
      this.aaaFlora = null;
    }
    if (this.aaaMountainMaterial) {
      this.aaaMountainMaterial.dispose();
      this.aaaMountainMaterial = null;
    }
    if (this._trailMapTex) {
      this._trailMapTex.dispose();
      this._trailMapTex = null;
    }

    const traits = this._getActiveTraits();
    const { geo, peakY, peakPos, field } = buildFloatingMountainGeometry(seed, this.isMobile ? 'mobile' : 'high', traits);
    this._activeField = field;
    this.peakY = peakY;
    this.peakPos = peakPos || { x: 0, y: peakY, z: 0 };
    if (this.dandelionBloom) {
      this.dandelionBloom.position.set(this.peakPos.x, this.peakPos.y - 0.04, this.peakPos.z);
    }
    if (this.microWorld && field) {
      this.microWorld.setSurfaceSampler((r, a) => field.sampleSurfaceY(Math.cos(a) * r, Math.sin(a) * r, 4));
    }

    this._activeBiome = deriveMountainBiome(seed);
    this._trailMapTex = bakeTrailDistanceTexture(field.trail, this.isMobile);
    this.aaaMountainMaterial = createAAATerrainMaterial(this._trailMapTex, this._activeBiome, this.shaderUniforms, this.isMobile);

    this.mountainMesh = new THREE.Mesh(geo, this.mountainMaterial);
    this.mountainMesh.castShadow = !this.isMobile;
    this.mountainMesh.receiveShadow = !this.isMobile;
    this.rootGroup.add(this.mountainMesh);

    this.ecologySystem = createMountainEcosystem({
      seed,
      field,
      traits,
      sharedUniforms: this.shaderUniforms,
      mobile: this.isMobile,
      pbrMaps: getSharedPbrMaps(this.isMobile)
    });
    this.ecologySystem.setStylizedGrassVisible?.(false);
    if (!this.isMobile) {
      this.ecologySystem.pavilionGroup?.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      this.ecologySystem.trailVisual?.group?.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
    }
    if (this.microWorld && this.ecologySystem.trail) {
      this.microWorld.setTrail(this.ecologySystem.trail);
    }
    this.floraGroup = this.ecologySystem.hitGroup;
    this.rootGroup.add(this.ecologySystem.group);

    this.aaaTrees = buildRealisticBranchingTrees(seed, field, field.trail, this._activeBiome, this.shaderUniforms, this.isMobile);
    this.aaaTrees.group.visible = false;
    this.rootGroup.add(this.aaaTrees.group);

    this.aaaFlora = buildUniqueFloraSystem(seed, field, field.trail, this._activeBiome, this.shaderUniforms, this.isMobile);
    this.rootGroup.add(this.aaaFlora.group);
  }

  // 山顶凝结的 3D 微光蒲公英（用于无弹窗问风与蓄力微颤）
  _buildDandelionBloom() {
    this.dandelionBloom = new THREE.Group();
    const p = this.peakPos || { x: 0, y: this.peakY, z: 0 };
    this.dandelionBloom.position.set(p.x, p.y - 0.04, p.z);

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

  // 发出去动效（5-Beat 编排）：山巅金环破壳释放 + 68 颗发光蒲公英种子随风盘旋飞向深空星海
  launchDandelionSeeds() {
    this.dandelionState = 'listening';
    this.dandelionCharge = 0;
    this.dandelionBloom.visible = false;
    this.spawnPeakRipple(0xf6d58e, new THREE.Vector3(this.peakPos?.x || 0, (this.peakY || 1.95) + 0.32, this.peakPos?.z || 0), 1.15);
    this.spawnPeakRipple(0x7be3f6, new THREE.Vector3(this.peakPos?.x || 0, (this.peakY || 1.95) + 0.24, this.peakPos?.z || 0), 0.78);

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

  _spawnPeakRipple() {
    this.spawnPeakRipple(0xf6d58e, null, 0.9);
  }

  _spawnTouchLeaves(origin, colorHex = 0xfbcfe8) {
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

    // 悬停尾迹弧线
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

  setCompanion(id) {
    this.microWorld?.setCompanion(id);
  }

  setAgeLevel(level = 0) {
    this.ageLevel = Math.max(0, Math.min(3, Number(level || 0)));
  }

  _buildAgeMarks() {
    this.ageLevel = 0;
    // Lv.1 石缝微光青苔点
    const mossCnt = 36;
    const mPos = new Float32Array(mossCnt * 3);
    for (let i = 0; i < mossCnt; i++) {
      const a = i * 1.37;
      const r = 0.65 + (i % 5) * 0.18;
      mPos[i * 3] = Math.cos(a) * r;
      mPos[i * 3 + 1] = 0.45 + (i % 4) * 0.24;
      mPos[i * 3 + 2] = Math.sin(a) * r;
    }
    const mGeo = new THREE.BufferGeometry();
    mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
    this.ageMossMat = new THREE.PointsMaterial({
      color: 0x6ee7b7, size: 0.13, map: this.particleTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.ageMossPoints = new THREE.Points(mGeo, this.ageMossMat);
    this.ageMossPoints.visible = false;
    this.rootGroup.add(this.ageMossPoints);

    // Lv.2 山巅柔和日晕环
    this.ageSunHaloMat = new THREE.MeshBasicMaterial({
      color: 0xfde68a, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
    });
    this.ageSunHalo = new THREE.Mesh(new THREE.RingGeometry(1.45, 1.54, 64), this.ageSunHaloMat);
    this.ageSunHalo.position.set(0, 2.2, -1.2);
    this.ageSunHalo.visible = false;
    this.rootGroup.add(this.ageSunHalo);

    // Lv.3 罕见双月伴月天体
    this.ageTwinMoonMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0 });
    this.ageTwinMoon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 18), this.ageTwinMoonMat);
    this.ageTwinMoon.visible = false;
    this.scene.add(this.ageTwinMoon);
  }

  _buildSoundscapeFx() {
    // 1) 雪夜炭火：24 颗暖橘余烬火星粒子
    const emberCount = 24;
    const ePos = new Float32Array(emberCount * 3);
    this.emberSeeds = [];
    for (let i = 0; i < emberCount; i++) {
      const a = (i / emberCount) * Math.PI * 2;
      const r = 0.55 + (i % 5) * 0.22;
      ePos[i * 3] = Math.cos(a) * r;
      ePos[i * 3 + 1] = 0.2 + (i / emberCount) * 2.1;
      ePos[i * 3 + 2] = Math.sin(a) * r;
      this.emberSeeds.push({ a, r, sp: 0.008 + (i % 4) * 0.003 });
    }
    const eGeo = new THREE.BufferGeometry();
    eGeo.setAttribute('position', new THREE.BufferAttribute(ePos, 3));
    this.hearthEmberMat = new THREE.PointsMaterial({
      color: 0xff9f43,
      size: 0.14,
      map: this.particleTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.hearthEmbers = new THREE.Points(eGeo, this.hearthEmberMat);
    this.hearthEmbers.visible = false;
    this.rootGroup.add(this.hearthEmbers);

    // 2) 深海鲸歌：18 颗幽蓝微光升腾气泡
    const bubCount = 18;
    const bPos = new Float32Array(bubCount * 3);
    this.whaleSeeds = [];
    for (let i = 0; i < bubCount; i++) {
      const a = i * 1.9;
      const r = 1.4 + (i % 6) * 0.42;
      bPos[i * 3] = Math.cos(a) * r;
      bPos[i * 3 + 1] = -2.4 + (i / bubCount) * 4.8;
      bPos[i * 3 + 2] = Math.sin(a) * r;
      this.whaleSeeds.push({ a, r, sp: 0.006 + (i % 3) * 0.0025 });
    }
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
    this.whaleBubbleMat = new THREE.PointsMaterial({
      color: 0x38bdf8,
      size: 0.22,
      map: this.particleTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.whaleBubbles = new THREE.Points(bGeo, this.whaleBubbleMat);
    this.whaleBubbles.visible = false;
    this.rootGroup.add(this.whaleBubbles);
  }

  _buildCompanionIslets(seed) {
    if (this.isletGroup) {
      this.isletGroup.traverse((c) => {
        if (c.geometry) c.geometry.dispose();
      });
      this.rootGroup.remove(this.isletGroup);
    }
    this.isletGroup = new THREE.Group();
    this.islets = [];
    const rand = mulberry32(seed + 77);
    const traits = this._getActiveTraits();
    const isletVal = traits && Number.isFinite(Number(traits.islets)) ? Math.max(0, Math.min(1, Number(traits.islets))) : 0.5;
    const isletCount = Math.max(2, Math.min(7, Math.round(2 + isletVal * 4)));

    for (let i = 0; i < isletCount; i++) {
      const radius = 0.15 + rand() * 0.11;
      const geo = buildErodedIsletGeometry((seed + i * 41 + 9) >>> 0, radius);
      const mesh = new THREE.Mesh(geo, this.mountainMaterial);
      mesh.castShadow = !this.isMobile;
      mesh.receiveShadow = !this.isMobile;
      const orbitR = 2.68 + (i % 4) * 0.46 + Math.floor(i / 4) * 0.34;
      const angle = (i / isletCount) * Math.PI * 2 + rand();
      const baseY = -0.35 + (rand() - 0.5) * 1.1;
      mesh.position.set(Math.cos(angle) * orbitR, baseY, Math.sin(angle) * orbitR);
      mesh.userData = { touchType: 'islet', isletIdx: i };
      this.isletGroup.add(mesh);
      this.islets.push({
        mesh,
        orbitR,
        angle,
        baseY,
        lag: 0.3 + (i % 5) * 0.14,
        speed: (0.08 + rand() * 0.08) * (i % 2 ? 1 : -1),
        spinBoost: 0
      });
    }
    this.rootGroup.add(this.isletGroup);
  }

  _buildLeyLinesAndVoidCloud() {
    // 7 根可拨动垂落地脉光丝（划过即震颤发光并奏响五声音阶古琴泛音）
    this.leyGroup = new THREE.Group();
    this.leyHitGroup = new THREE.Group();
    this.leyStrings = [];
    this.leyMat = new THREE.LineBasicMaterial({ color: 0x7be3f6, transparent: true, opacity: 0.3 });
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitGeo = new THREE.CylinderGeometry(0.14, 0.12, 2.3, 6);

    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2;
      const basePts = [];
      const arr = new Float32Array(13 * 3);
      for (let k = 0; k <= 12; k++) {
        const t = k / 12;
        const r = (1 - t) * 0.74 + 0.10;
        const bx = Math.cos(angle + t * 0.55) * r;
        const by = -1.55 - t * 2.15;
        const bz = Math.sin(angle + t * 0.55) * r;
        basePts.push({ x: bx, y: by, z: bz, t });
        arr[k * 3] = bx;
        arr[k * 3 + 1] = by;
        arr[k * 3 + 2] = bz;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0x7be3f6,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending
      });
      const line = new THREE.Line(geo, mat);
      this.leyGroup.add(line);

      const mid = basePts[6];
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.position.set(mid.x, mid.y, mid.z);
      hitMesh.userData = { leyIdx: i };
      this.leyHitGroup.add(hitMesh);

      this.leyStrings.push({
        idx: i,
        angle,
        basePts,
        geo,
        mat,
        line,
        pluck: 0,
        lastPluckMs: 0
      });
    }
    this.rootGroup.add(this.leyGroup, this.leyHitGroup);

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

  // 手指/鼠标轻划底部垂落地脉光丝 → 抚弦成音；星海缩小时悬停单星按需显名
  handlePointerHover(clientX, clientY) {
    if (this._contextLost) return false;
    const nowMs = performance.now();
    if (nowMs - (this._lastHoverRaycastMs || 0) < 36) return false;
    this._lastHoverRaycastMs = nowMs;

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;

    // 星海纯预览态：悬停单星时仅浮现该星名牌，平时保持 0 文字干扰
    if (this.state.scaleLog <= -0.75) {
      let bestSeed = null;
      if (this.state.scaleLog > -4.2 && this.galaxyNodes.length) {
        let bestPx = 32;
        for (let i = 0; i < this.galaxyNodes.length; i++) {
          const n = this.galaxyNodes[i];
          this._projVec.set(n.planet.x, n.group.position.y, n.planet.z).project(this.camera);
          if (this._projVec.z >= 1 || this._projVec.z < -1) continue;
          const sx = (this._projVec.x * 0.5 + 0.5) * rect.width + rect.left;
          const sy = (-this._projVec.y * 0.5 + 0.5) * rect.height + rect.top;
          const dPx = Math.hypot(sx - clientX, sy - clientY);
          if (dPx < bestPx) {
            bestPx = dPx;
            bestSeed = Number(n.planet.seed);
          }
        }
      }
      this._hoveredGalaxySeed = bestSeed;
      this.renderer.domElement.style.cursor = bestSeed !== null ? 'pointer' : '';
      return bestSeed !== null;
    }

    if (this._hoveredGalaxySeed !== null && this._hoveredGalaxySeed !== undefined) {
      this._hoveredGalaxySeed = null;
      this.renderer.domElement.style.cursor = '';
    }

    if (!this.leyHitGroup || !this.leyStrings?.length) return false;
    if (this.state.scaleLog <= -0.55) return false;

    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const hits = this.raycaster.intersectObjects(this.leyHitGroup.children, false);
    if (!hits.length) return false;
    const leyIdx = hits[0].object.userData?.leyIdx;
    const str = this.leyStrings[leyIdx];
    if (!str || nowMs - str.lastPluckMs < 240) return false;

    str.lastPluckMs = nowMs;
    str.pluck = 1.0;
    const mid = str.basePts[6];
    this._spawnTouchLeaves(new THREE.Vector3(mid.x, mid.y, mid.z), 0xf6d58e);
    this.callbacks.onLeyPluck?.(leyIdx);
    return true;
  }

  clearPointerHover() {
    this._hoveredGalaxySeed = null;
    if (this.renderer?.domElement) this.renderer.domElement.style.cursor = '';
  }

  // 触发 15 秒整点星海彗星同频盛景（整点自动触发或抽屉手动预览）
  triggerCometSync(durationSec = 15) {
    this._cometSyncTotal = durationSec;
    this._cometSyncRemain = durationSec;
    this.callbacks.onCometSyncStart?.();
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

  _buildWeatherParticles() {
    this.weatherSystem = createWeatherSystem({
      scene: this.scene,
      particleCount: this.isMobile ? 160 : 280,
      particleTex: this.particleTex
    });
    this.weatherMat = this.weatherSystem.mat;
    this.weatherPoints = this.weatherSystem.points;
  }

  _buildCelestialBody() {
    const geo = new THREE.SphereGeometry(0.48, 32, 32);
    const cel = getRealCelestialInfo(new Date(), 'zh');
    this.celestialUniforms = {
      uColor: { value: new THREE.Color(0xffe6b8) },
      uPhase: { value: cel.phase } // 0=新月, 0.5=满月, 1=新月
    };
    this.celestialMat = new THREE.ShaderMaterial({
      uniforms: this.celestialUniforms,
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uPhase;
        varying vec3 vNormal;
        void main() {
          float angle = uPhase * 6.2831853;
          vec3 lightDir = normalize(vec3(sin(angle), 0.12, -cos(angle)));
          float ndl = dot(normalize(vNormal), lightDir);
          float lit = smoothstep(-0.08, 0.14, ndl);
          float maria = 0.9 + 0.1 * sin(vNormal.x * 7.0 + vNormal.y * 5.0) * cos(vNormal.z * 6.0);
          vec3 darkSide = uColor * 0.08;
          vec3 col = mix(darkSide, uColor * maria, lit);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.celestial = new THREE.Mesh(geo, this.celestialMat);
    this.celestialHaloMat = new THREE.SpriteMaterial({
      map: this.particleTex,
      color: 0xffe6b8,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.celestialHalo = new THREE.Sprite(this.celestialHaloMat);
    this.celestialHalo.scale.setScalar(2.6);
    this.celestial.add(this.celestialHalo);
    this.scene.add(this.celestial);
  }

  // 28 天周期「浮山长尾彗星」过境（孤山远空与星海总图均可见）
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
    const tail = new THREE.Points(tGeo, this.cometTailMat);
    this.cometGroup.add(head, coma, tail);
    this.cometComaMat = comaMat;
    this.scene.add(this.cometGroup);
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

    // Flowmap 虫洞光隧道（5-Beat 跃迁核心视觉层）
    const tunnelGeo = new THREE.CylinderGeometry(3.2, 0.72, 18, 28, 1, true);
    tunnelGeo.rotateX(Math.PI / 2);
    this.wormholeTunnelMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this.shaderUniforms.uTime,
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

  rebuildForSeed(seed, relics = [], opts = {}) {
    this._buildMountain(seed);
    this._buildCompanionIslets(seed);
    this._buildAuroraRibbon(seed);
    this.setRelics(relics);
    if (this._lastPlacedRelics?.length) {
      this.setPlacedRelics(this._lastPlacedRelics);
    }
    this.rootGroup.position.y = -0.55;
    if (opts?.grow) this.triggerSculptGrow();
  }

  setRelics(relics = []) {
    for (const m of this.relicMeshes) {
      disposeObject(m);
      this.rootGroup.remove(m);
    }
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
    this._lastPlacedRelics = Array.isArray(relics) ? relics.slice(0, 12) : [];
    for (const item of this.placedRelicItems) {
      disposeObject(item.group);
      this.rootGroup.remove(item.group);
    }
    this.placedRelicItems = [];
    if (this.synergyGroup) {
      disposeObject(this.synergyGroup);
      this.rootGroup.remove(this.synergyGroup);
      this.synergyGroup = null;
    }
    this.synergyState = { fireflies: null, chrono: null, halo: null };
    if (!relics || !relics.length) return;

    const list = relics.slice(0, 12);
    list.forEach((relic, idx) => {
      const item = buildPlacedRelicItem(relic, idx, list.length, this.particleTex, this._activeField);
      this.rootGroup.add(item.group);
      this.placedRelicItems.push(item);
    });

    // Phase 2: 母山遗珍 3D 微生态联动（流萤夜舞 / 逆熵星砂 / 星环清韵）
    const kinds = new Set(list.map((r) => r.kind || ''));
    const hasFireflies = kinds.has('stone_lantern') || kinds.has('bonsai') || kinds.has('amber_bottle') || kinds.has('autumn_leaf') || list.length >= 2;
    const hasChrono = kinds.has('hourglass') || kinds.has('chrono_watch');
    const hasHalo = kinds.has('wind_chime') || kinds.has('bell') || kinds.has('crescent');

    if (hasFireflies || hasChrono || hasHalo) {
      this.synergyGroup = new THREE.Group();
      if (hasFireflies) {
        const cnt = 22;
        const pos = new Float32Array(cnt * 3);
        const seeds = [];
        for (let i = 0; i < cnt; i++) {
          const a = (i / cnt) * Math.PI * 2;
          const r = 1.15 + (i % 4) * 0.24;
          const y = 0.55 + (i % 5) * 0.28;
          pos[i * 3] = Math.cos(a) * r;
          pos[i * 3 + 1] = y;
          pos[i * 3 + 2] = Math.sin(a) * r;
          seeds.push({ a, r, y, sp: 0.24 + (i % 3) * 0.12 });
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const mat = new THREE.PointsMaterial({
          color: 0xbef264,
          size: 0.16,
          map: this.particleTex,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const pts = new THREE.Points(geo, mat);
        this.synergyGroup.add(pts);
        this.synergyState.fireflies = { pts, mat, seeds };
      }
      if (hasChrono) {
        const cnt = 26;
        const pos = new Float32Array(cnt * 3);
        for (let i = 0; i < cnt; i++) {
          const a = i * 1.7;
          const r = 0.55 + (i % 5) * 0.24;
          pos[i * 3] = Math.cos(a) * r;
          pos[i * 3 + 1] = -0.6 + (i / cnt) * 3.0;
          pos[i * 3 + 2] = Math.sin(a) * r;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const mat = new THREE.PointsMaterial({
          color: 0xfde68a,
          size: 0.13,
          map: this.particleTex,
          transparent: true,
          opacity: 0.65,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const pts = new THREE.Points(geo, mat);
        this.synergyGroup.add(pts);
        this.synergyState.chrono = { pts, mat };
      }
      if (hasHalo) {
        const ringGeo = new THREE.RingGeometry(0.68, 0.74, 48);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xa5f3fc,
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const mesh = new THREE.Mesh(ringGeo, ringMat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = (this.peakY || 1.7) + 0.36;
        this.synergyGroup.add(mesh);
        this.synergyState.halo = { mesh, mat: ringMat };
      }
      this.rootGroup.add(this.synergyGroup);
    }
  }

  setVisitorStones(stones = []) {
    for (const s of this.visitorStones) {
      disposeObject(s.mesh);
      this.rootGroup.remove(s.mesh);
    }
    this.visitorStones = [];
    const STONE_COLORS = {
      frost: 0xaef6ff,
      amber: 0xfbbf24,
      stardust: 0xc4b5fd,
      moss: 0x6ee7b7
    };
    stones.slice(0, 7).forEach((stone, i) => {
      const hex = STONE_COLORS[stone?.material] || 0xaef6ff;
      const mesh = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.09, 0),
        new THREE.MeshBasicMaterial({ color: hex })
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
    this.spawnPeakRipple(0xf6d58e, new THREE.Vector3(this.peakPos?.x || 0, (this.peakY || 1.95) + 0.25, this.peakPos?.z || 0), 1.1);
    for (let i = 0; i < 8; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(-1.8, 0.9, 0)]);
      const mat = new THREE.LineBasicMaterial({ color: i % 2 === 0 ? 0xffe4a8 : 0x7be3f6, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending });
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

    if (this.state.scaleLog > -0.55) {
      if (this.relicMeshes.length) {
        const hits = this.raycaster.intersectObjects(this.relicMeshes, true);
        if (hits.length > 0 && hits[0].object.userData?.relic) {
          this.callbacks.onRelicTap?.(hits[0].object.userData.relic);
          return true;
        }
      }
      // 优先检测微观世界伴侣 / 搬星尘蚁队 / 呼吸露珠点击（伴侣优先于蚁队环形判定）
      if (this.microWorld?.group.visible && this.microWorld.interactTargets.length) {
        const mHits = this.raycaster.intersectObjects(this.microWorld.interactTargets, false);
        if (mHits.length > 0) {
          const companionHit = mHits.find((h) => h.object.userData?.microType === 'companion');
          if (companionHit) {
            this.microWorld.triggerCompanionGreet();
            this.spawnPeakRipple(0xf6d58e, companionHit.point, 0.55);
            this.callbacks.onMicroTap?.('companion', this.microWorld.getCompanion());
            return true;
          }
          const mud = mHits[0].object.userData;
          if (mud?.microType === 'ants') {
            this.microWorld.scatterAntsAt(mHits[0].point);
            this.callbacks.onMicroTap?.('ants');
            return true;
          }
          if (mud?.microType === 'dewdrop') {
            this.spawnPeakRipple(0x7be3f6, mHits[0].point, 0.65);
            this.callbacks.onMicroTap?.('dewdrop', mud.dewIndex);
            return true;
          }
        }
      }

      // 直接触摸待拆封双生尾迹星 / 山巅蒲公英 / 古松 / 伴屿的即时物理微反馈
      const touchGroups = [this.pendingTwinStarGroup, this.dandelionBloom, this.floraGroup, this.isletGroup].filter(Boolean);
      const tHits = this.raycaster.intersectObjects(touchGroups, true);
      if (tHits.length > 0) {
        const ud = tHits[0].object.userData;
        if (ud?.touchType === 'twin_star' && this.pendingTwinStar) {
          const opened = this.pendingTwinStar;
          this.setPendingTwinStar(null);
          this.spawnMeteorShower();
          this.spawnPeakRipple(0xf6d58e, null, 0.9);
          this.callbacks.onTwinStarOpen?.(opened);
          return true;
        }
        if (ud?.touchType === 'summit') {
          this.dandelionGlowBoost = 1.0;
          this.spawnPeakRipple(0xf6d58e, null, 0.78);
          this.callbacks.onMountainTouch?.('summit');
          return true;
        }
        if (ud?.touchType === 'pine') {
          const slot = this.ecologySystem?.treeSlots?.[ud.treeIdx];
          if (slot) {
            slot.shake = 1.0;
            const sProf = getSeasonProfile(this.state.day);
            this._spawnTouchLeaves(new THREE.Vector3(slot.x, slot.y + 0.3, slot.z), sProf.particleHex || 0xfbcfe8);
            this.callbacks.onMountainTouch?.('pine');
            return true;
          }
        }
        if (ud?.touchType === 'islet') {
          const item = this.islets[ud.isletIdx];
          if (item) {
            item.spinBoost = 1.0;
            this.spawnPeakRipple(0x7be3f6, item.mesh.position, 0.72);
            this.callbacks.onMountainTouch?.('islet');
            return true;
          }
        }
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

    // 纯星海画布模式（默认）：去掉全部常驻文字，仅在点选锁定或鼠标悬停时浮现那 1 颗星的名称
    if (s.scaleLog < -0.75 && s.scaleLog > -4.2) {
      const alpha = smoothstep(-0.75, -1.15, s.scaleLog) * (1 - smoothstep(-3.65, -4.2, s.scaleLog));
      const focusedSeed = s.focusedGalaxyPlanet ? Number(s.focusedGalaxyPlanet.seed) : null;
      const hoveredSeed = this._hoveredGalaxySeed != null ? Number(this._hoveredGalaxySeed) : null;

      if (focusedSeed !== null || hoveredSeed !== null) {
        const targetSeeds = [];
        if (focusedSeed !== null) targetSeeds.push(focusedSeed);
        if (hoveredSeed !== null && hoveredSeed !== focusedSeed) targetSeeds.push(hoveredSeed);

        for (let i = 0; i < this.galaxyNodes.length; i++) {
          const n = this.galaxyNodes[i];
          const p = n.planet;
          const seedNum = Number(p.seed);
          if (!targetSeeds.includes(seedNum)) continue;
          const isFocused = seedNum === focusedSeed;
          this._projVec.set(p.x, n.group.position.y + 2.6, p.z).project(this.camera);
          if (this._projVec.z >= 1 || this._projVec.z < -1) continue;
          const sx = (this._projVec.x * 0.5 + 0.5) * w;
          const sy = (-this._projVec.y * 0.5 + 0.5) * h;
          if (sx <= 28 || sx >= w - 28 || sy <= 40 || sy >= h - 56) continue;
          labels.push({
            seed: p.seed,
            focused: isFocused,
            text: p.isHome
              ? tr('homePlanetTag', { id: p.planetId })
              : (p.exiled ? tr('exiledPlanetTag', { id: p.planetId, count: p.relicCount }) : tr('activePlanetTag', { id: p.planetId })),
            x: sx,
            y: sy,
            kind: p.exiled ? 'exiled' : (p.isHome ? 'home' : 'active'),
            alpha: alpha * (isFocused ? 1.0 : 0.92)
          });
        }
      }
    }

    return labels;
  }

  resize() {
    if (this.disposed) return;
    const aspect = innerWidth / Math.max(1, innerHeight);
    this.camera.fov = aspect < 0.85 ? 56 : 42;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
    this.composer?.setSize(innerWidth, innerHeight);
  }

  _renderOutput() {
    if (this._contextLost) return;
    if (this.composer && !this.isMobile) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  captureCanvas() {
    this._renderOutput();
    return this.renderer.domElement;
  }

  _adaptPixelRatio(rawDtSec) {
    if (rawDtSec <= 0 || rawDtSec > 0.25) return;
    const instFps = 1 / rawDtSec;
    this._emaFps = this._emaFps * 0.92 + instFps * 0.08;
    if (this._emaFps < 36) {
      this._lowFpsFrames += 1;
      this._highFpsFrames = 0;
      if (this._lowFpsFrames >= 90 && this._currentDpr > 0.85) {
        this._currentDpr = Math.max(0.85, Number((this._currentDpr - 0.25).toFixed(2)));
        this.renderer.setPixelRatio(this._currentDpr);
        this.composer?.setPixelRatio(this._currentDpr);
        this._lowFpsFrames = 0;
      }
    } else if (this._emaFps > 55) {
      this._highFpsFrames += 1;
      this._lowFpsFrames = 0;
      if (this._highFpsFrames >= 240 && this._currentDpr < this._maxDpr) {
        this._currentDpr = Math.min(this._maxDpr, Number((this._currentDpr + 0.25).toFixed(2)));
        this.renderer.setPixelRatio(this._currentDpr);
        this.composer?.setPixelRatio(this._currentDpr);
        this._highFpsFrames = 0;
      }
    } else {
      this._lowFpsFrames = Math.max(0, this._lowFpsFrames - 1);
      this._highFpsFrames = Math.max(0, this._highFpsFrames - 1);
    }
  }

  start() {
    let lastTs = performance.now();
    const loop = (now) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(loop);
      if (this._tabHidden) {
        lastTs = now;
        return;
      }
      const rawDt = (now - lastTs) / 1000;
      const dt = Math.min(0.05, Math.max(0.004, rawDt));
      lastTs = now;
      this._adaptPixelRatio(rawDt);
      this.callbacks.onFrameTick?.(dt);
      this._renderFrame();
    };
    this.rafId = requestAnimationFrame(loop);
  }

  _renderFrame() {
    if (this._contextLost) return;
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
    const styleKey = s.artStyle && ART_STYLE_PRESETS[s.artStyle] ? s.artStyle : 'ethereal';
    const stylePreset = ART_STYLE_PRESETS[styleKey];
    const effectiveHudStyle = deepSpaceBlend > 0.55 ? 'ethereal' : styleKey;
    if (this._lastHudArtStyle !== effectiveHudStyle) {
      this._lastHudArtStyle = effectiveHudStyle;
      document.body.dataset.artStyle = effectiveHudStyle;
    }

    const nextBg = deepSpaceBlend > 0.65
      ? `radial-gradient(circle at 50% 42%, #0c162b 0%, #050914 55%, #020308 100%)`
      : `radial-gradient(circle at 50% 35%, ${tod.skyBot} 0%, ${tod.skyMid} 45%, ${tod.skyTop} 100%)`;
    if (nextBg !== this._lastBodyBg) {
      this._lastBodyBg = nextBg;
      document.body.style.background = nextBg;
    }

    const isCosmicSkyStyle = styleKey === 'ethereal' || styleKey === 'natural';
    const sp = getStyleSeasonPalette(styleKey, seasonA.id);
    const fogBase = isCosmicSkyStyle
      ? (effectiveWeather === 'fog' ? 0.038 : (effectiveWeather === 'rain' ? 0.022 : (effectiveWeather === 'snow' ? 0.015 : 0.0085)))
      : (effectiveWeather === 'fog' ? 0.022 : 0.0042);
    const fogTarget = fogBase * (1 - deepSpaceBlend * 0.96);
    this.scene.fog.density += (fogTarget - this.scene.fog.density) * 0.06;
    if (deepSpaceBlend > 0.5) {
      this.scene.fog.color.set('#040710');
    } else if (isCosmicSkyStyle) {
      this.scene.fog.color.set(tod.skyMid);
    } else {
      this.scene.fog.color.setHex(sp.fogCol ?? stylePreset.fogCol);
    }

    const auroraTarget = (isCosmicSkyStyle && (effectiveWeather === 'aurora' || s.timeOfDayOverride === 'night') ? (effectiveWeather === 'aurora' ? 0.62 : 0.34) : 0.0) * mountainVis;
    this.auroraMat.opacity += (auroraTarget - this.auroraMat.opacity) * 0.04;
    if (this._auroraUniformsList) {
      for (let i = 0; i < this._auroraUniformsList.length; i++) {
        this._auroraUniformsList[i].uOpacity.value = this.auroraMat.opacity * (1.0 - i * 0.16);
      }
    }
    this.auroraMesh.visible = this.auroraMat.opacity > 0.005;
    this.auroraMesh.position.x = Math.sin(s.time * 0.14) * 1.2;

    const formMap = { stone: 0, crystal: 1, earth: 2, bronze: 3, gold: 4, silver: 5 };
    const mountainFormIndex = formMap[s.mountainForm] ?? 0;

    if (this.shaderUniforms) {
      const u = this.shaderUniforms;
      u.uStyleMode.value = stylePreset.mode;
      if (u.uMountainForm) u.uMountainForm.value = mountainFormIndex;
      u.uSnowLineOffset.value = sp.snowLineOffset;
      u.uMobile.value = this.isMobile ? 1.0 : 0.0;
      u.uMountainVis.value = mountainVis;
      u.uDeepSpaceBlend.value = deepSpaceBlend;
      u.uTopColorA.value.setHex(seasonA.topHex);
      u.uRockColorA.value.setHex(seasonA.rockHex);
      u.uTopColorB.value.setHex(seasonB.topHex);
      u.uMidColorB.value.setHex(seasonB.midHex);
      u.uRockColorB.value.setHex(seasonB.rockHex);
      u.uFoldActive.value += ((s.foldActive ? 1 : 0) - u.uFoldActive.value) * 0.1;
      u.uTime.value = s.time;
      u.uBreath.value = breathMain;

      if (isCosmicSkyStyle) {
        u.uMidColorA.value.setHex(styleKey === 'natural' ? (sp.meadow ?? seasonA.midHex) : seasonA.midHex);
        u.uSkyZenith.value.set(tod.skyTop);
        u.uSkyMid.value.set(tod.skyMid);
        u.uSkyHorizon.value.set(tod.skyBot);
        u.uTreeColA.value.setHex(seasonA.midHex).multiplyScalar(0.68);
        u.uTreeColB.value.setHex(seasonA.treeHex);
        const grassMixHex = seasonA.id === 'winter' ? 0xe8f4ff : (seasonA.id === 'autumn' ? 0xf5b962 : 0xb8f5c8);
        u.uGrassTipCol.value.setHex(seasonA.treeHex).lerp(new THREE.Color(grassMixHex), 0.36);
        u.uFlowerCol.value.setHex(seasonA.particleHex || 0x9bf6ff);
        u.uVeinCol.value.setHex(seasonA.leyHex);
        u.uRimCol.value.setHex(seasonA.leyHex);
        u.uWaterDeepCol.value.setHex(seasonA.id === 'winter' ? 0x1d4d73 : 0x0f5169);
        u.uWaterFoamCol.value.setHex(seasonA.id === 'winter' ? 0xe6f6ff : 0xc8f7ff);
        u.uMistColA.value.setHex(seasonA.topHex);
        u.uMistColB.value.set(tod.skyBot);
      } else {
        u.uMidColorA.value.setHex(sp.meadow ?? stylePreset.meadow);
        u.uSkyZenith.value.setHex(sp.zenith ?? stylePreset.zenith);
        u.uSkyMid.value.setHex(sp.mid ?? stylePreset.mid);
        u.uSkyHorizon.value.setHex(sp.horizon ?? stylePreset.horizon);
        u.uTreeColA.value.setHex(sp.treeA ?? 0x1b4d44);
        u.uTreeColB.value.setHex(sp.treeB ?? 0x3b8a6b);
        u.uGrassTipCol.value.setHex(sp.grassTip ?? stylePreset.grassTip);
        u.uFlowerCol.value.setHex(sp.flower ?? stylePreset.flower);
        u.uWaterDeepCol.value.setHex(sp.waterDeep ?? stylePreset.waterDeep);
        u.uWaterFoamCol.value.setHex(sp.waterFoam ?? stylePreset.waterFoam);
        u.uMistColA.value.setHex(sp.mistA ?? stylePreset.mistA);
        u.uMistColB.value.setHex(sp.mistB ?? stylePreset.mistB);
      }
    }

    this.ecologySystem?.update({
      time: s.time,
      dir,
      mountainVis,
      stylePreset,
      flowerHex: sp.flower || seasonA.particleHex || 0x9bf6ff
    });

    this.hemiLight.color.setHex(isCosmicSkyStyle ? seasonA.ambientHex : 0xeaf4ff);
    this.sunLight.color.setHex(isCosmicSkyStyle ? tod.sunHex : 0xfff5e4);
    const weatherDim = effectiveWeather === 'rain' ? 0.78 : (effectiveWeather === 'fog' ? 0.84 : 1.0);
    this.sunLight.intensity = (isCosmicSkyStyle ? tod.sunInt : 2.15) * weatherDim * (0.95 + breathMain * 0.08);

    const isNaturalActive = styleKey === 'natural' && deepSpaceBlend < 0.72;
    const natSeason = NATURAL_SEASONS[seasonA.id] || NATURAL_SEASONS.summer;
    if (isNaturalActive) {
      if (!this._naturalEnvMap && !this._hdriLoading) {
        this._hdriLoading = true;
        loadNaturalHdriEnv(this.renderer, (env) => {
          this._naturalEnvMap = env;
        });
      }
      const isNight = s.timeOfDayOverride === 'night' || (s.timeOfDayOverride === 'auto' && (new Date().getHours() >= 20 || new Date().getHours() < 5));
      const isDuskOrDawn = s.timeOfDayOverride === 'dusk' || s.timeOfDayOverride === 'dawn';
      const envScale = isNight ? 0.42 : (isDuskOrDawn ? 0.65 : 0.88);
      this.scene.environment = this._naturalEnvMap || null;
      this.scene.environmentIntensity = (1 - deepSpaceBlend) * envScale * (mountainFormIndex >= 3 ? 1.25 : 1.0);
      if (this.mountainMesh && this.aaaMountainMaterial && this.mountainMesh.material !== this.aaaMountainMaterial) {
        this.mountainMesh.material = this.aaaMountainMaterial;
      }
      for (const isl of this.islets || []) {
        if (isl.mesh && this.aaaMountainMaterial && isl.mesh.material !== this.aaaMountainMaterial) {
          isl.mesh.material = this.aaaMountainMaterial;
        }
      }
      if (this.aaaMountainMaterial?.userData?.terrainUniforms) {
        const tu = this.aaaMountainMaterial.userData.terrainUniforms;
        tu.uMossTint.value.copy(natSeason.mossTint);
        tu.uLawnTint.value.copy(natSeason.lawnTint);
        tu.uSnowColor.value.copy(natSeason.snowColor);
        tu.uSnowAmount.value = effectiveWeather === 'snow' ? Math.max(natSeason.snowAmount, 0.78) : natSeason.snowAmount;
        tu.uSnowLine.value = effectiveWeather === 'snow' ? Math.min(natSeason.snowLine, 0.38) : natSeason.snowLine;
        tu.uWaterDeep.value.copy(natSeason.waterDeep);
        if (tu.uRainWetness) {
          const targetWet = effectiveWeather === 'rain' ? 0.92 : (effectiveWeather === 'fog' ? 0.52 : (effectiveWeather === 'snow' ? 0.24 : 0.22));
          tu.uRainWetness.value += (targetWet - tu.uRainWetness.value) * 0.06;
        }
        if (tu.uMountainForm) tu.uMountainForm.value = mountainFormIndex;
      }
      if (this.aaaTrees) {
        this.aaaTrees.group.visible = mountainVis > 0.03;
        this.aaaTrees.foliageMat.color.copy(natSeason.leafTint);
      }
      this.ecologySystem?.setStylizedTreesVisible?.(false);
      this.sunLight.castShadow = !this.isMobile && deepSpaceBlend < 0.45;
      if (this.gtaoPass) this.gtaoPass.enabled = !this.isMobile && deepSpaceBlend < 0.35;

      const azOff = this._activeBiome?.sunAzimuthOffset || 0;
      const ca = Math.cos(azOff), sa = Math.sin(azOff);
      const sunElev = isDuskOrDawn ? 2.6 : (isNight ? 5.2 : 4.6);
      this.sunLight.position.set(5.4 * ca - 4.0 * sa, sunElev, 5.4 * sa + 4.0 * ca);
      this.shaderUniforms?.uSunDir?.value?.copy(this.sunLight.position).normalize();
      this.sunLight.color.setHex(tod.sunHex);
      this.sunLight.intensity = Math.max(1.35, tod.sunInt * 1.18) * weatherDim * (0.95 + breathMain * 0.06);
      this.hemiLight.color.setHex(isNight ? 0x6c8cc4 : (isDuskOrDawn ? 0xd9a896 : 0xb4d8f5));
      this.hemiLight.groundColor.setHex(isNight ? 0x162030 : 0x364730);
      this.hemiLight.intensity = isNight ? 0.56 : 0.72;
    } else {
      if (this.scene.environment) this.scene.environment = null;
      if (this.mountainMesh && this.mountainMesh.material !== this.mountainMaterial) {
        this.mountainMesh.material = this.mountainMaterial;
      }
      for (const isl of this.islets || []) {
        if (isl.mesh && isl.mesh.material !== this.mountainMaterial) {
          isl.mesh.material = this.mountainMaterial;
        }
      }
      if (this.aaaTrees) this.aaaTrees.group.visible = false;
      this.ecologySystem?.setStylizedTreesVisible?.(true);
      this.sunLight.castShadow = false;
      if (this.gtaoPass) this.gtaoPass.enabled = false;
    }
    if (this.aaaFlora) {
      this.aaaFlora.group.visible = mountainVis > 0.03;
      this.aaaFlora.applySeason(natSeason);
    }
    const windBoost = Math.max(0, Math.min(1, Number(s.windBoost || 0)));
    if (this.shaderUniforms?.uWindStrength) {
      this.shaderUniforms.uWindStrength.value = 1.0 + windBoost * 2.8;
    }
    const baseStarOp = Math.max(tod.starOpacity, 0.58 + deepSpaceBlend * 0.38);
    if (this.starUniforms) {
      this.starUniforms.uOpacity.value = isCosmicSkyStyle ? baseStarOp : baseStarOp * smoothstep(0.18, 0.72, deepSpaceBlend);
      this.starUniforms.uPixelRatio.value = this._currentDpr;
    }

    // 7 根可拨动垂落地脉光丝：支持悬停拨弦驻波震颤 + 金青流光
    const techVis = isCosmicSkyStyle ? 1 : 0.38;
    const baseLeyOp = (0.20 + breathMain * 0.24) * mountainVis * techVis;
    const leyColorObj = new THREE.Color(seasonA.leyHex);
    const pluckGoldObj = new THREE.Color(0xfef3c7);
    for (const str of this.leyStrings || []) {
      const hasPluck = str.pluck > 0.005;
      if (hasPluck) {
        str.pluck *= 0.94;
        const arr = str.geo.attributes.position.array;
        const perpX = -Math.sin(str.angle);
        const perpZ = Math.cos(str.angle);
        for (let k = 0; k < str.basePts.length; k++) {
          const bp = str.basePts[k];
          const env = Math.sin(bp.t * Math.PI);
          const disp = env * Math.sin(s.time * 44.0 + str.idx * 1.4) * str.pluck * 0.14;
          arr[k * 3] = bp.x + perpX * disp;
          arr[k * 3 + 1] = bp.y;
          arr[k * 3 + 2] = bp.z + perpZ * disp;
        }
        str.geo.attributes.position.needsUpdate = true;
      }
      str.mat.color.copy(leyColorObj).lerp(pluckGoldObj, Math.min(1, str.pluck * 1.2));
      str.mat.opacity = Math.min(1, baseLeyOp + str.pluck * 0.78 * mountainVis);
    }
    this.voidHaloMat.opacity = (0.05 + breathHalo * 0.10) * mountainVis * (isCosmicSkyStyle ? 1 : 0);
    if (this.celestialUniforms) {
      this.celestialUniforms.uColor.value.setHex(tod.sunHex);
      const fullness = 1 - Math.abs(this.celestialUniforms.uPhase.value - 0.5) * 2;
      this.celestialHaloMat.color.setHex(tod.sunHex);
      this.celestialHaloMat.opacity = (0.18 + fullness * 0.45) * mountainVis * (isCosmicSkyStyle ? 1 : 0);
      this.celestialHalo.scale.setScalar(2.1 + fullness * 1.15);
    }
    this.celestial.visible = mountainVis > 0.05 && isCosmicSkyStyle;

    // 整点 15 秒「星海同频 · 巨型彗星掠过」检测 + 28 天周期浮山长尾彗星
    const nowDate = new Date();
    const hourStamp = `${nowDate.getFullYear()}-${nowDate.getMonth()}-${nowDate.getDate()}-${nowDate.getHours()}`;
    if (nowDate.getMinutes() === 0 && nowDate.getSeconds() < 15 && this._lastCometSyncHour !== hourStamp) {
      this._lastCometSyncHour = hourStamp;
      this.triggerCometSync(15);
    }
    let cometSyncIntensity = 0;
    if ((this._cometSyncRemain || 0) > 0) {
      this._cometSyncRemain = Math.max(0, this._cometSyncRemain - 0.016);
      const prog = 1 - this._cometSyncRemain / Math.max(1, this._cometSyncTotal || 15);
      cometSyncIntensity = Math.sin(prog * Math.PI);
      if (this.cometGroup) {
        const sweepSpan = sl < -1.2 ? 260 : 28;
        const cx = (prog - 0.5) * sweepSpan;
        const cy = (sl < -1.2 ? 32 : 7.2) + Math.sin(prog * Math.PI) * (sl < -1.2 ? 18 : 3.2);
        const cz = (sl < -1.2 ? -45 : -10) - Math.cos(prog * Math.PI) * 14;
        this.cometGroup.position.set(cx, cy, cz);
        this.cometGroup.rotation.y = 0.22;
        this.cometGroup.scale.setScalar((sl < -1.2 ? 5.2 : 1.35) * (0.85 + cometSyncIntensity * 0.35));
        this.cometGroup.visible = true;
        this.cometComaMat.opacity = 0.98 * cometSyncIntensity;
        this.cometTailMat.opacity = 0.95 * cometSyncIntensity;
      }
    } else if (this.cometGroup) {
      const cyclePos = (((s.day - 1) % 28) / 28) * Math.PI * 2 + s.time * 0.015 * dir;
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

    this.weatherSystem?.update({
      effectiveWeather,
      soundscapePreset: s.soundscapePreset || 'wind',
      seasonA,
      mountainVis,
      time: s.time,
      dir,
      windBoost
    });

    // 典藏声景视觉微粒联动（雪夜炭火暖橘余烬 / 深海鲸歌幽蓝气泡）
    const preset = s.soundscapePreset || 'wind';
    if (this.hearthEmbers) {
      const showHearth = preset === 'hearth' && mountainVis > 0.05;
      this.hearthEmbers.visible = showHearth;
      if (showHearth) {
        const arr = this.hearthEmbers.geometry.attributes.position.array;
        for (let i = 0; i < this.emberSeeds.length; i++) {
          const sd = this.emberSeeds[i];
          const ang = sd.a + s.time * 0.45;
          let y = arr[i * 3 + 1] + sd.sp;
          if (y > 2.4) y = 0.25;
          arr[i * 3] = Math.cos(ang) * (sd.r + Math.sin(s.time * 2 + i) * 0.08);
          arr[i * 3 + 1] = y;
          arr[i * 3 + 2] = Math.sin(ang) * (sd.r + Math.cos(s.time * 2 + i) * 0.08);
        }
        this.hearthEmbers.geometry.attributes.position.needsUpdate = true;
        this.hearthEmberMat.opacity = (0.55 + Math.sin(s.time * 4.5) * 0.22) * mountainVis;
      }
    }
    if (this.whaleBubbles) {
      const showWhale = preset === 'whale_song' && mountainVis > 0.05;
      this.whaleBubbles.visible = showWhale;
      if (showWhale) {
        const arr = this.whaleBubbles.geometry.attributes.position.array;
        for (let i = 0; i < this.whaleSeeds.length; i++) {
          const sd = this.whaleSeeds[i];
          let y = arr[i * 3 + 1] + sd.sp;
          if (y > 2.6) y = -2.4;
          arr[i * 3] = Math.cos(sd.a + s.time * 0.14) * sd.r + Math.sin(s.time * 1.1 + i) * 0.14;
          arr[i * 3 + 1] = y;
          arr[i * 3 + 2] = Math.sin(sd.a + s.time * 0.14) * sd.r;
        }
        this.whaleBubbles.geometry.attributes.position.needsUpdate = true;
        this.whaleBubbleMat.opacity = (0.36 + breathMain * 0.24) * mountainVis;
      }
    }

    // 8 级广域对数轨道相机（峰顶微境 dist≈1.26；孤山黄金留白≈9.8；星海≈165；星云≈680；超星系团≈2100；宇宙丝网≈8000）
    if (this.entryEase < 1) {
      this.entryEase = Math.min(1, this.entryEase + 0.018);
    }
    const easeOut = 1 - Math.pow(1 - this.entryEase, 3);
    const entryDistBoost = (1 - easeOut) * 3.4;
    const entryPitchBoost = (1 - easeOut) * 0.2;

    const aspect = innerWidth / Math.max(1, innerHeight);
    const portraitDistFactor = aspect < 0.85 ? 1.12 : 1.0;
    const zoomSlope = sl > 0 ? 1.14 : 0.96;
    const rawDist = 9.8 * portraitDistFactor * Math.exp(-sl * zoomSlope) + entryDistBoost;
    const dist = Math.max(1.2, rawDist);
    const pitchClamped = Math.max(-0.52, Math.min(1.46, s.pitch + entryPitchBoost));
    const panBlend = smoothstep(-0.85, -1.55, sl);
    const lookX = s.panX * panBlend;
    const lookZ = s.panZ * panBlend;
    // 推入「峰顶微境」时视线柔和抬升至峰顶，星海锁定目标时精准对准目标星球高度 panY
    const lookY = (s.panY || 0) * panBlend + (-0.18 * (1 - microVis) + this.peakY * 0.62 * microVis) * mountainVis;

    this.camera.position.set(
      lookX + Math.sin(s.yaw) * Math.cos(pitchClamped) * dist,
      lookY + Math.sin(pitchClamped) * dist + 0.15 * (1 - microVis),
      lookZ + Math.cos(s.yaw) * Math.cos(pitchClamped) * dist
    );
    this.camera.lookAt(lookX, lookY, lookZ);

    // 星空远景粒子尺寸自适应，确保从微观到宇宙丝网均清晰锐利
    this.starMat.size = 24 + Math.min(140, dist * 0.022);

    // 主浮山 12 秒非对称生命呼吸 + 创世落笔 420ms 生长缓动
    let growEase = 1;
    let growRiseY = 0;
    if (this.sculptGrowStart > 0) {
      const p = Math.min(1, (performance.now() - this.sculptGrowStart) / 420);
      growEase = 1 - Math.pow(1 - p, 3);
      growRiseY = -(1 - growEase) * 0.65;
      if (p >= 1) this.sculptGrowStart = 0;
    }
    this.rootGroup.visible = mountainVis > 0.02;
    this.rootGroup.position.y = (breathMain - 0.5) * 0.36 + growRiseY;
    const baseScale = (0.985 + breathMain * 0.03) * (0.35 + 0.65 * mountainVis);
    this.rootGroup.scale.set(
      baseScale * (0.92 + 0.08 * growEase),
      baseScale * (0.28 + 0.72 * growEase),
      baseScale * (0.92 + 0.08 * growEase)
    );

    // 山顶 3D 蒲公英凝结与蓄力微颤动画（轻点山巅也可短暂唤醒微光）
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
      if (item.spinBoost > 0.005) item.spinBoost *= 0.94;
      else item.spinBoost = 0;
      const bLag = sampleBreath(s.time, item.lag);
      item.mesh.position.x = Math.cos(item.angle) * item.orbitR;
      item.mesh.position.z = Math.sin(item.angle) * item.orbitR;
      item.mesh.position.y = item.baseY + (bLag - 0.5) * 0.42;
      item.mesh.rotation.y += (0.005 + item.spinBoost * 0.14) * dir;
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
      if (pr.rotSpeed) pr.group.rotation.y += pr.rotSpeed * dir;
      pr.group.position.y = pr.isAirborne ? pr.baseY + (bRelic - 0.5) * 0.14 : pr.baseY;
      pr.aura.material.opacity = (pr.isAirborne ? 0.36 : 0.24) + bRelic * 0.28;
      pr.aura.material.opacity *= mountainVis;
      pr.animTick?.(s.time);
    }

    // Phase 2: 遗珍微生态动画
    if (this.synergyState?.fireflies) {
      const { pts, mat, seeds } = this.synergyState.fireflies;
      const arr = pts.geometry.attributes.position.array;
      for (let i = 0; i < seeds.length; i++) {
        const sd = seeds[i];
        const ang = sd.a + s.time * sd.sp;
        arr[i * 3] = Math.cos(ang) * sd.r;
        arr[i * 3 + 1] = sd.y + Math.sin(s.time * 1.6 + i) * 0.16;
        arr[i * 3 + 2] = Math.sin(ang) * sd.r;
      }
      pts.geometry.attributes.position.needsUpdate = true;
      mat.opacity = (0.45 + 0.35 * Math.sin(s.time * 2.1)) * mountainVis;
    }
    if (this.synergyState?.chrono) {
      const { pts, mat } = this.synergyState.chrono;
      const arr = pts.geometry.attributes.position.array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] += 0.009;
        if (arr[i + 1] > 2.4) arr[i + 1] = -0.6;
      }
      pts.geometry.attributes.position.needsUpdate = true;
      mat.opacity = 0.65 * mountainVis;
    }
    if (this.synergyState?.halo) {
      const { mesh, mat } = this.synergyState.halo;
      mesh.position.y = (this.peakY || 1.7) + 0.36 + (breathMain - 0.5) * 0.12;
      mesh.rotation.z = s.time * 0.18;
      mat.opacity = (0.24 + breathMain * 0.24) * mountainVis;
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
          const showMini = clusterVis > 0.02 && !isCurrentCentered;
          n.miniMesh.visible = showMini;
          n.miniMesh.material.opacity = clusterVis * 0.94;
          n.miniMesh.rotation.y += 0.004 * dir;
          if (n.atmosMesh && n.atmosMat) {
            n.atmosMesh.visible = showMini;
            n.atmosMat.uniforms.uOpacity.value = clusterVis * (0.62 + cometSyncIntensity * 0.55);
          }
          if (n.planetRingMesh && n.planetRingMat) {
            n.planetRingMesh.visible = showMini;
            n.planetRingMesh.rotation.z += 0.003 * dir;
            n.planetRingMat.opacity = clusterVis * (0.58 + cometSyncIntensity * 0.35);
          }
        }
        const cometGlow = cometSyncIntensity > 0.02
          ? cometSyncIntensity * (0.65 + 0.35 * Math.sin(s.time * 4.0 + n.phaseLag))
          : 0;
        const pulse = n.planet.exiled ? (0.88 + 0.36 * Math.sin(s.time * 2.8 + n.phaseLag)) : (0.9 + bNode * 0.2);
        n.spriteMat.opacity = Math.min(1, starPointVis * (n.planet.exiled ? 0.96 : 0.8) + cometGlow * starPointVis * 0.85);
        n.sprite.scale.setScalar(n.baseSpriteScale * (pulse + cometGlow * 0.95) * (1 + deepSpaceBlend * 1.15));

        if (n.dropMat) {
          n.dropMat.opacity = Math.max(starPointVis, clusterVis) * 0.24;
        }
        if (n.ringMesh) {
          const ringVis = n.planet.isHome ? Math.max(starPointVis, clusterVis * 0.85) : starPointVis;
          n.ringMesh.material.opacity = ringVis * (n.planet.exiled ? (0.48 + 0.36 * Math.sin(s.time * 2.6)) : 0.72);
          n.ringMesh.scale.setScalar(1 + (n.planet.exiled ? Math.sin(s.time * 2.6) * 0.24 : bNode * 0.14));
        }
        if (n.homeOuterRing) {
          const homeHaloVis = Math.max(starPointVis, clusterVis * 0.85);
          n.homeOuterRing.material.opacity = homeHaloVis * (0.34 + 0.22 * Math.sin(s.time * 1.9));
          n.homeOuterRing.scale.setScalar(1 + Math.sin(s.time * 1.9) * 0.1);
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

    // 第 6 层级：6 大 NASA 实拍融合双层动态粒子星云更新（按需懒加载 + 反向自转柔边星云 + 旋臂星尘）
    this.nebulaGroup.visible = nebulaVis > 0.01;
    if (this.nebulaGroup.visible) {
      if (nebulaVis > 0.04) this._ensureNasaNebulae?.();
      for (const mw of this.milkyWaySprites) {
        mw.mat.opacity = nebulaVis * mw.baseOp;
      }
      for (let ni = 0; ni < this.nebulaClouds.length; ni++) {
        const nc = this.nebulaClouds[ni];
        nc.points.rotation.y += nc.def.spin * 0.016 * dir;
        const bNeb = sampleBreath(s.time, nc.def.cx === 0 ? 0 : 1.5);
        nc.dustMat.opacity = nebulaVis * (0.58 + bNeb * 0.2);
        if (nc.photoPlaneA && nc.photoMatA) {
          nc.photoPlaneA.lookAt(this.camera.position);
          nc.photoPlaneA.rotateZ(s.time * 0.018 * (ni % 2 ? 1 : -1));
          nc.photoMatA.uniforms.uOpacity.value = nebulaVis * (0.68 + bNeb * 0.14);
        }
        if (nc.photoPlaneB && nc.photoMatB) {
          nc.photoPlaneB.lookAt(this.camera.position);
          nc.photoPlaneB.rotateZ(-s.time * 0.026 + 1.1);
          nc.photoMatB.uniforms.uOpacity.value = nebulaVis * (0.42 + bNeb * 0.10);
        }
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
        disposeObject(l.mesh);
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
        disposeObject(b.points);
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
        disposeObject(rs.group);
        this.rootGroup.remove(rs.group);
        this.dandelionReturnSeeds.splice(i, 1);
        this._spawnPeakRipple();
        this.dandelionState = 'idle';
        rs.onLanded?.();
      }
    }

    // 山顶落签 / 触碰 / 古琴声波涟漪扩散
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

    // 微型世界箱庭（5 位伴侣 + 搬星尘蚁队 + 夜光蘑菇 + 露珠 + 星尘蝶）
    const isHomeNow = !s.expeditionTarget && !s.gazingTarget && !s.visitingTarget;
    this.microWorld?.update({
      time: s.time,
      dir,
      mountainVis,
      effectiveWeather,
      soundscapePreset: s.soundscapePreset || 'wind',
      seasonHex: seasonA.leyHex,
      focusActive: Boolean(s.focusActive),
      breathMain,
      isHome: isHomeNow
    });

    // 山体岁痕演化（Lv.1 微光青苔 / Lv.2 山巅日晕 / Lv.3 罕见双月）
    if (this.ageMossPoints) {
      this.ageMossPoints.visible = isHomeNow && this.ageLevel >= 1 && mountainVis > 0.05;
      if (this.ageMossPoints.visible) {
        this.ageMossMat.opacity = (0.35 + Math.sin(s.time * 1.8) * 0.16) * mountainVis;
      }
    }
    if (this.ageSunHalo) {
      this.ageSunHalo.visible = isHomeNow && this.ageLevel >= 2 && mountainVis > 0.05;
      if (this.ageSunHalo.visible) {
        this.ageSunHalo.rotation.z = s.time * 0.08 * dir;
        this.ageSunHaloMat.opacity = (0.14 + breathMain * 0.1) * mountainVis;
      }
    }
    if (this.ageTwinMoon) {
      this.ageTwinMoon.visible = isHomeNow && this.ageLevel >= 3 && mountainVis > 0.05;
      if (this.ageTwinMoon.visible) {
        const mA = sunA + 1.15;
        this.ageTwinMoon.position.set(Math.cos(mA) * 12.5, 6.2 + Math.sin(mA) * 1.8, Math.sin(mA) * 12.5 - 8);
        this.ageTwinMoonMat.opacity = 0.78 * mountainVis;
      }
    }
    if (this.resonanceLineMat) {
      this.resonanceLineMat.opacity = (0.28 + breathMain * 0.28) * Math.max(starPointVis, clusterVis);
    }
    if (this.constellationMat) {
      this.constellationMat.opacity = (0.34 + breathMain * 0.24) * Math.max(starPointVis, clusterVis);
    }

    // 待拆封双生尾迹星悬停脉冲动画
    if (this.pendingTwinStarGroup) {
      const showStar = !s.expeditionTarget && !s.gazingTarget && !s.visitingTarget && mountainVis > 0.05;
      this.pendingTwinStarGroup.visible = showStar;
      if (showStar) {
        this.pendingTwinStarGroup.position.y = (this.peakY || 1.7) + 0.72 + Math.sin(s.time * 2.4) * 0.09;
        this.pendingTwinStarGroup.userData.core.rotation.y += 0.025;
        const pulse = 0.72 + Math.sin(s.time * 3.8) * 0.22;
        this.pendingTwinStarGroup.userData.halo.scale.setScalar(0.68 + pulse * 0.26);
        this.pendingTwinStarGroup.userData.haloMat.opacity = pulse * mountainVis;
      }
    }

    // 轻点松树飘落的花瓣/雪屑粒子
    for (let i = this.touchParticles.length - 1; i >= 0; i--) {
      const tp = this.touchParticles[i];
      tp.life += 0.016;
      const p = tp.pts.geometry.attributes.position;
      for (let k = 0; k < tp.vels.length; k++) {
        const v = tp.vels[k];
        p.setXYZ(
          k,
          p.getX(k) + v.vx + Math.sin(s.time * 3 + v.phase) * 0.004,
          p.getY(k) + v.vy,
          p.getZ(k) + v.vz + Math.cos(s.time * 2.6 + v.phase) * 0.004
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

    // 同频流星雨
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
        if (this.wormholeTunnel && this.wormholeTunnelMat) {
          this.wormholeTunnelMat.uniforms.uFlash.value = wf;
          this.wormholeTunnel.rotation.z += 0.055 * dir;
        }
      }
    } else {
      this.wormholeMat.opacity = wf * 0.9;
    }

    if (this.styleSkyDome) {
      this.styleSkyDome.position.copy(this.camera.position);
    }
    if (this.bloomPass) {
      this.bloomPass.strength = stylePreset.bloomStrength * (0.42 + 0.58 * mountainVis) + wf * 0.38;
    }
    this.renderer.toneMappingExposure = stylePreset.exposure;

    this.starField.rotation.y += 0.00025 * dir;
    this._renderOutput();
    if (!this._firstFrameFired) {
      this._firstFrameFired = true;
      this.callbacks.onFirstFrame?.();
    }
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this.renderer.domElement?.removeEventListener('webglcontextlost', this._onContextLost);
    this.renderer.domElement?.removeEventListener('webglcontextrestored', this._onContextRestored);
    this.ecologySystem?.dispose();
    this.aaaTrees?.dispose();
    this.aaaFlora?.dispose();
    this.aaaMountainMaterial?.dispose();
    this._trailMapTex?.dispose();
    this._naturalEnvMap?.dispose();
    this.mountainMaterial?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}

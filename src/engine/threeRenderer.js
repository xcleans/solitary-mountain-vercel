import * as THREE from 'three';
import { BiomeRegistry } from './biomes/BiomeRegistry.js';
import { sampleBreath } from './breath.js';
import { getRealCelestialInfo } from './celestial.js';
import { CommandBus } from './core/CommandBus.js';
import { FEATURE_FLAGS } from './core/featureFlags.js';
import { createNebulaCloudTexture, createSoftParticleTexture, smoothstep } from './core/particleTextures.js';
import { QualityManager } from './core/QualityManager.js';
import { WorldStore } from './core/WorldStore.js';
import { disposeObject } from './dispose.js';
import { getOppositeSeasonProfile, getSeasonProfile, getTimeOfDayPalette, mulberry32 } from './seasons.js';
import { BuilderSystem } from './systems/BuilderSystem.js';
import { CameraRigSystem } from './systems/CameraRigSystem.js';
import { GalaxyCosmosSystem } from './systems/GalaxyCosmosSystem.js';
import { RitualVfxSystem } from './systems/RitualVfxSystem.js';
import { SculptSystem } from './systems/SculptSystem.js';
import { TravelerAI } from './systems/TravelerAI.js';
import { VaultAssetMountSystem } from './systems/VaultAssetMountSystem.js';
import { AssetVaultClient } from './vault/AssetVaultClient.js';
import { createWeatherSystem } from './weatherSystem.js';

// 薄渲染宿主外观层（Phase 1-B）：保持 100% 向后兼容 API，重型地貌/后处理/微缩世界/遗珍/深空星云全部按需动态拆包懒加载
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

    // 新内核底座
    this.qualityManager = new QualityManager();
    this.worldStore = new WorldStore(sharedState);
    this.apiClient = callbacks.api || null;
    this.commandBus = new CommandBus({ worldStore: this.worldStore, api: this.apiClient });
    this.assetVault = new AssetVaultClient({ api: this.apiClient });
    this.biomeRegistry = new BiomeRegistry();
    this.biomeRegistry.register('mountain', () => import('./biomes/MountainBiome.js'), { label: '原典孤山' });
    this.biomeRegistry.register('island', () => import('./biomes/IslandBiome.js'), { label: '潮汐星屿' });
    this.biomeRegistry.register('meadow', () => import('./biomes/MeadowBiome.js'), { label: '风拂星原' });
    this.biomeRegistry.register('desert', () => import('./biomes/DesertBiome.js'), { label: '琥珀沙海' });
    this.biomeRegistry.register('forest', () => import('./biomes/ForestBiome.js'), { label: '幽荧秘林' });

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0b1829, 0.01);
    this.cameraRig = new CameraRigSystem();
    this.camera = this.cameraRig.camera;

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
    this._sharedTimeUniform = { value: 0 };

    this.renderer.setPixelRatio(this._currentDpr);
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = !this.isMobile;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.assetVault.setRenderer(this.renderer);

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

    // 桌面端后处理管线按需懒加载（移动端零下载零开销）
    this.composer = null;
    this.gtaoPass = null;
    this.bloomPass = null;
    if (!this.isMobile) {
      import('./core/PostProcessingPipeline.js').then(({ createPostProcessingPipeline }) => {
        if (this.disposed || this._contextLost) return;
        const pipe = createPostProcessingPipeline({
          renderer: this.renderer,
          scene: this.scene,
          camera: this.camera,
          dpr: this._currentDpr
        });
        this.composer = pipe.composer;
        this.gtaoPass = pipe.gtaoPass;
        this.bloomPass = pipe.bloomPass;
      }).catch(() => {});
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

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // 核心子系统挂载
    this.galaxyCosmos = new GalaxyCosmosSystem({
      scene: this.scene,
      state: this.state,
      particleTex: this.particleTex,
      cloudTex: this.cloudTex,
      isMobile: this.isMobile
    });
    this.ritualVfx = new RitualVfxSystem({
      scene: this.scene,
      rootGroup: this.rootGroup,
      state: this.state,
      particleTex: this.particleTex,
      cloudTex: this.cloudTex,
      callbacks: this.callbacks,
      timeUniform: this._sharedTimeUniform
    });
    this.vaultMount = new VaultAssetMountSystem({
      rootGroup: this.rootGroup,
      worldStore: this.worldStore,
      assetVault: this.assetVault,
      isMobile: this.isMobile,
      skipGenesisPavilion: true
    });
    this.sculptSystem = new SculptSystem({
      rootGroup: this.rootGroup,
      camera: this.camera,
      domElement: this.renderer.domElement,
      getActiveBiome: () => this.activeBiome,
      commandBus: this.commandBus,
      worldStore: this.worldStore,
      onStateChange: (st) => this.callbacks.onSculptStateChange?.(st)
    });
    this.builderSystem = new BuilderSystem({
      rootGroup: this.rootGroup,
      camera: this.camera,
      domElement: this.renderer.domElement,
      getActiveBiome: () => this.activeBiome,
      commandBus: this.commandBus,
      worldStore: this.worldStore,
      onStateChange: (st) => this.callbacks.onBuilderStateChange?.(st),
      onBuildEffect: (kind, info) => this.callbacks.onBuildEffect?.(kind, info)
    });
    this.travelerAI = new TravelerAI({
      rootGroup: this.rootGroup,
      getActiveBiome: () => this.activeBiome,
      getBuilderSystem: () => this.builderSystem,
      getMicroWorld: () => this.microWorld
    });

    this.peakY = 1.95;
    this.peakPos = { x: 0, y: 1.95, z: 0 };
    this.relicMeshes = [];
    this.placedRelicItems = [];
    this.synergyGroup = null;
    this.synergyState = { fireflies: null, chrono: null, halo: null };
    this.visitorStones = [];
    this.sculptGrowStart = 0;
    this.ageLevel = 0;
    this._pendingCompanionId = this.state.companionId || 'traveler';
    this._pendingSeedRebuild = null;
    this._lastPlacedRelics = [];
    this.activeBiome = null;
    this.microWorld = null;
    this.hexRange = null;
    this._hexRangeLoading = false;
    this._hexRangeInitParams = null;
    this._rangeOverviewOn = false;
    this._lastRangeVisible = null;
    this._biomeReady = false;
    this._firstFrameFired = false;
    this.realStarfield = null;
    this._homeAnchorPoint = null;
    this._tmpAnchorVec = new THREE.Vector3();

    this._buildSkyAndStars();
    if (FEATURE_FLAGS.ENABLE_REAL_STARFIELD) {
      this._initRealStarfieldAsync();
    }
    this._buildAuroraRibbon(this.state.currentSeed);
    this._buildSummitSpores();
    this._buildWeatherParticles();
    this._buildSoundscapeFx();
    this._buildAgeMarks();
    this._buildCelestialBody();

    // 异步懒加载当前地貌插件（Feature Flag 关闭多地貌时统一稳定呈现原典孤山 mountain）
    const initBiomeId = FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE && this.biomeRegistry.has(this.state.biomeId)
      ? this.state.biomeId
      : 'mountain';
    this.state.biomeId = initBiomeId;
    this._mountInitialBiome(this.state.currentSeed, initBiomeId);

    this._onResize = () => this.resize();
    this._onVisibilityChange = () => {
      this._tabHidden = Boolean(document.hidden);
    };
    window.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  async _initRealStarfieldAsync() {
    try {
      const { RealStarfieldSystem } = await import('./systems/RealStarfieldSystem.js');
      if (this.disposed) return;
      this.realStarfield = new RealStarfieldSystem({ scene: this.scene, isMobile: this.isMobile });
      this.realStarfield.loadAsync({
        assetVault: this.assetVault,
        planetId: this.state.planetId || ''
      });
      // 远景缩小山体化作微光尘埃时的母山锚点微光
      const aMat = new THREE.SpriteMaterial({
        map: this.particleTex,
        color: 0xf6d58e,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      this._homeAnchorPoint = new THREE.Sprite(aMat);
      this._homeAnchorPoint.scale.setScalar(1.4);
      this._homeAnchorPoint.visible = false;
      this.scene.add(this._homeAnchorPoint);
    } catch (err) {
      console.warn('[FuShan] RealStarfieldSystem load skipped:', err?.message || err);
    }
  }

  triggerEntryGlide() {
    this.cameraRig.triggerEntryGlide();
  }

  enterStargazeMode() {
    if (!FEATURE_FLAGS.ENABLE_REAL_STARFIELD) return false;
    const py = this.peakY || 1.95;
    // 落位主峰一侧肩脊，抬头越过山巅剪影仰望深空银河与星座
    this.cameraRig.enterStargaze({
      x: 1.08,
      y: py,
      z: 1.26,
      yaw: Math.atan2(-1.08, -1.26)
    });
    this.callbacks.onStargazeChange?.(true);
    return true;
  }

  exitStargazeMode() {
    if (!this.cameraRig.isStargazeActive()) return false;
    this.cameraRig.exitStargaze();
    this.realStarfield?.clearSelection?.();
    this.callbacks.onStarPicked?.(null);
    this.callbacks.onStargazeChange?.(false);
    return true;
  }

  toggleStargazeMode() {
    if (this.cameraRig.isStargazeTargetOn()) {
      this.exitStargazeMode();
      return false;
    }
    return this.enterStargazeMode();
  }

  isStargazeActive() {
    return this.cameraRig.isStargazeActive();
  }

  isStargazeTargetOn() {
    return this.cameraRig.isStargazeTargetOn();
  }

  panStargaze(dYaw, dPitch) {
    this.cameraRig.panStargaze(dYaw, dPitch);
  }

  zoomStargazeFov(deltaFov) {
    const fov = this.cameraRig.zoomStargazeFov(deltaFov);
    this.callbacks.onStargazeFovChange?.(fov);
    return fov;
  }

  getStargazeFov() {
    return this.cameraRig.getStargazeFov();
  }

  setConstellationMode(mode) {
    this.realStarfield?.setConstellationMode?.(mode);
    return this.realStarfield?.getConstellationMode?.() || 'none';
  }

  getConstellationMode() {
    return this.realStarfield?.getConstellationMode?.() || 'none';
  }

  cycleConstellationMode() {
    return this.realStarfield?.cycleConstellationMode?.() || 'none';
  }

  clearSelectedStar() {
    this.realStarfield?.clearSelection?.();
  }

  getRealStarfieldStats() {
    return this.realStarfield?.getStats?.() || { ready: false, gaiaReady: false, hygCount: 0, namedCount: 0, gaiaCount: 0, constellationMode: 'none' };
  }

  getHomeAnchorScreenPos() {
    if (!FEATURE_FLAGS.ENABLE_REAL_STARFIELD || this.state.scaleLog > -1.35 || this.isStargazeActive()) {
      return null;
    }
    this._tmpAnchorVec.set(0, 0, 0).project(this.camera);
    if (this._tmpAnchorVec.z < -1 || this._tmpAnchorVec.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (this._tmpAnchorVec.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-this._tmpAnchorVec.y * 0.5 + 0.5) * rect.height
    };
  }

  get galaxyNodes() {
    return this.galaxyCosmos?.galaxyNodes || [];
  }

  async _mountInitialBiome(seed, biomeId = 'mountain') {
    try {
      const resolvedId = this.biomeRegistry.has(biomeId) ? biomeId : 'mountain';
      const biome = await this.biomeRegistry.instantiate(resolvedId);
      if (this.disposed) {
        biome.dispose();
        return;
      }
      const targetSeed = this._pendingSeedRebuild?.seed ?? seed;
      const traits = this._getActiveTraits();
      biome.mount({
        scene: this.scene,
        rootGroup: this.rootGroup,
        renderer: this.renderer,
        isMobile: this.isMobile,
        qualityTier: this.qualityManager.tier,
        seed: targetSeed,
        traits
      });
      this.activeBiome = biome;
      this.state.biomeId = resolvedId;
      if (FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT) {
        this.sculptSystem?.restoreLocalCacheIfPresent(biome);
      }
      if (FEATURE_FLAGS.ENABLE_POETIC_BUILDER) {
        this.builderSystem?.restoreLocalCacheIfPresent(biome);
      }
      this._syncBiomeGeometryRefs();
      this._biomeReady = true;

      if (this._pendingSeedRebuild) {
        const pending = this._pendingSeedRebuild;
        this._pendingSeedRebuild = null;
        this.setRelics(pending.relics || []);
        if (pending.opts?.grow) this.triggerSculptGrow();
      }
      if (this._lastPlacedRelics?.length) {
        this.setPlacedRelics(this._lastPlacedRelics);
      }

      this._loadMicroWorldAsync();
      if (this._isRangeContextActive() && !this.hexRange && !this._hexRangeLoading && this._hexRangeInitParams) {
        this._initHexRangeAsync(this._hexRangeInitParams);
      }
    } catch (err) {
      console.error('[FuShan] Failed to mount biome:', err);
    }
  }

  getActiveBiomeId() {
    return this.activeBiome?.id || this.state.biomeId || 'mountain';
  }

  async setBiome(biomeId, { syncServer = true } = {}) {
    const targetId = FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE && this.biomeRegistry.has(biomeId)
      ? biomeId
      : 'mountain';
    if (this.activeBiome?.id === targetId) return this.activeBiome;
    this.sculptSystem?.clearHistory();
    this.builderSystem?.clearHistory();
    if (this.cameraRig?.isImmersionTargetOn?.()) {
      this.exitIslandImmersion();
    }

    const nextBiome = await this.biomeRegistry.instantiate(targetId);
    if (this.disposed) {
      nextBiome.dispose();
      return null;
    }
    this.activeBiome?.dispose();
    this.activeBiome = null;

    nextBiome.mount({
      scene: this.scene,
      rootGroup: this.rootGroup,
      renderer: this.renderer,
      isMobile: this.isMobile,
      qualityTier: this.qualityManager.tier,
      seed: this.state.currentSeed,
      traits: this._getActiveTraits()
    });
    this.activeBiome = nextBiome;
    this.state.biomeId = targetId;
    try { localStorage.setItem('fushan_biome', targetId); } catch {}
    if (FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT) {
      this.sculptSystem?.restoreLocalCacheIfPresent(nextBiome);
    }
    if (FEATURE_FLAGS.ENABLE_POETIC_BUILDER) {
      this.builderSystem?.restoreLocalCacheIfPresent(nextBiome);
    }
    this._syncBiomeGeometryRefs();
    this.triggerSculptGrow();

    if (syncServer && this.worldStore?.isAuthoritative) {
      this.commandBus?.dispatch({ type: 'biome.switch', payload: { biomeId: targetId } }, { recordHistory: false, sync: true }).catch(() => {});
    }
    return nextBiome;
  }

  setSculptMode(mode) {
    if (!FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT) {
      this.sculptSystem?.setMode('off');
      return;
    }
    if (mode && mode !== 'off') this.builderSystem?.setMode?.('off');
    this.sculptSystem?.setMode(mode);
  }
  getSculptMode() { return FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? (this.sculptSystem?.getMode?.() || 'off') : 'off'; }
  undoSculpt() { return FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? (this.sculptSystem?.undo?.() || false) : false; }
  redoSculpt() { return FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? (this.sculptSystem?.redo?.() || false) : false; }
  handleSculptPointerDown(x, y) { return FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? (this.sculptSystem?.handlePointerDown?.(x, y) || false) : false; }
  handleSculptPointerMove(x, y) { return FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? (this.sculptSystem?.handlePointerMove?.(x, y) || false) : false; }
  handleSculptPointerUp() { return FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT ? (this.sculptSystem?.handlePointerUp?.() || false) : false; }

  setBuilderMode(mode) {
    if (!FEATURE_FLAGS.ENABLE_POETIC_BUILDER) {
      this.builderSystem?.setMode?.('off');
      return;
    }
    if (mode && mode !== 'off') this.sculptSystem?.setMode?.('off');
    this.builderSystem?.setMode(mode);
  }
  getBuilderMode() { return FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? (this.builderSystem?.getMode?.() || 'off') : 'off'; }
  rotateBuilderPlacement() { if (FEATURE_FLAGS.ENABLE_POETIC_BUILDER) this.builderSystem?.rotatePlacement?.(Math.PI / 4); }
  undoBuild() { return FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? (this.builderSystem?.undo?.() || false) : false; }
  redoBuild() { return FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? (this.builderSystem?.redo?.() || false) : false; }
  handleBuilderPointerDown(x, y) { return FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? (this.builderSystem?.handlePointerDown?.(x, y) || false) : false; }
  handleBuilderPointerMove(x, y) { return FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? (this.builderSystem?.handlePointerMove?.(x, y) || false) : false; }
  handleBuilderPointerUp() { return FEATURE_FLAGS.ENABLE_POETIC_BUILDER ? (this.builderSystem?.handlePointerUp?.() || false) : false; }

  // === 「降落岛心」第一人称/贴地沉浸视角 ===
  enterIslandImmersion(customAnchor = null) {
    if (!FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION) return false;
    this.setSculptMode('off');
    this.setBuilderMode('off');
    this.state.targetScaleLog = Math.max(0.25, this.state.targetScaleLog);
    const biome = this.activeBiome;
    const sampleY = (x, z) => (biome?._activeField?.sampleSurfaceY ? biome._activeField.sampleSurfaceY(x, z, 4) : 0.65);

    let ax = 0.92;
    let az = 0.96;
    if (customAnchor && Number.isFinite(customAnchor.x) && Number.isFinite(customAnchor.z)) {
      ax = customAnchor.x;
      az = customAnchor.z;
    } else {
      const paths = this.builderSystem?.getWalkablePaths?.() || [];
      const pois = this.builderSystem?.getPOIs?.() || [];
      const trav = this.travelerAI?.active ? this.travelerAI.getPosition() : this.microWorld?.getCompanionPosition?.();
      if (paths.length > 0 && paths[0].points?.length) {
        const pt = paths[0].points[0];
        ax = pt[0] * 0.92 + 0.16;
        az = pt[2] * 0.92 + 0.16;
      } else if (pois.length > 0) {
        const p = pois[pois.length - 1];
        const a = Math.atan2(p.z || 0.4, p.x || 0.6) + 0.45;
        ax = p.x + Math.cos(a) * 0.58;
        az = p.z + Math.sin(a) * 0.58;
      } else if (trav && Number.isFinite(trav.x)) {
        const r = Math.hypot(trav.x, trav.z) || 0.9;
        ax = (trav.x / r) * Math.min(1.35, r + 0.35);
        az = (trav.z / r) * Math.min(1.35, r + 0.35);
      }
    }
    const ay = sampleY(ax, az);
    const lookYaw = Math.atan2(-ax, -az);
    this.cameraRig.enterImmersion({ x: ax, y: ay, z: az, yaw: lookYaw });
    this.callbacks.onImmersionChange?.(true);
    return true;
  }

  exitIslandImmersion() {
    if (!this.cameraRig?.isImmersionTargetOn?.() && !this.cameraRig?.isImmersionActive?.()) return false;
    this.cameraRig.exitImmersion();
    this.callbacks.onImmersionChange?.(false);
    return true;
  }

  toggleIslandImmersion() {
    if (!FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION) return false;
    if (this.cameraRig?.isImmersionTargetOn?.()) return !this.exitIslandImmersion();
    return this.enterIslandImmersion();
  }

  isIslandImmersionActive() {
    return FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION && Boolean(this.cameraRig?.isImmersionActive?.());
  }

  panIslandImmersion(dYaw, dPitch) {
    if (!FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION) return;
    this.cameraRig?.panImmersion?.(dYaw, dPitch);
  }

  _syncBiomeGeometryRefs() {
    if (!this.activeBiome) return;
    this.peakY = this.activeBiome.peakY;
    this.peakPos = this.activeBiome.peakPos;
    this.ritualVfx.syncPeak(this.peakY, this.peakPos);
    if (this.activeBiome._activeField) {
      const f = this.activeBiome._activeField;
      this.vaultMount?.setHeightSampler((x, z) => f.sampleSurfaceY(x, z, 4));
      if (this.activeBiome.shaderUniforms) {
        this.vaultMount?.setHarmonizedUniforms?.(this.activeBiome.shaderUniforms);
      }
      if (this.microWorld) {
        this.microWorld.setSurfaceSampler((r, a) => f.sampleSurfaceY(Math.cos(a) * r, Math.sin(a) * r, 4));
        this.microWorld.setTrail(this.activeBiome.ecologySystem?.trail || null);
      }
      // 活体山体联动回调：雕刻/侵蚀重算山道与地形后，自动同步伴侣路网与私有建筑贴地高度
      this.activeBiome.onLivingMountainSynced = (nextTrail) => {
        if (this.microWorld) {
          this.microWorld.setSurfaceSampler((r, a) => f.sampleSurfaceY(Math.cos(a) * r, Math.sin(a) * r, 4));
          this.microWorld.setTrail(nextTrail || null);
        }
        this.vaultMount?.regroundMounted?.();
        this.builderSystem?.regroundAll?.();
      };
    }
  }

  async hydrateWorldBlueprint({ planetId, seed } = {}) {
    if (!this.apiClient) return null;
    const snap = await this.worldStore.hydrateFromServer(this.apiClient, {
      planetId,
      seed: seed ?? this.state.currentSeed
    });
    if (snap?.isAuthoritative && snap.blueprint) {
      if (FEATURE_FLAGS.ENABLE_BIOME_UNIVERSE) {
        const serverBiome = snap.blueprint.biomeId;
        if (serverBiome && this.biomeRegistry.has(serverBiome) && serverBiome !== this.getActiveBiomeId()) {
          await this.setBiome(serverBiome, { syncServer: false });
        }
      }
      if (FEATURE_FLAGS.ENABLE_TERRAIN_SCULPT) {
        this.activeBiome?.applyBlueprint?.(snap.blueprint);
      }
    }
    if (FEATURE_FLAGS.ENABLE_INFINITE_RANGE) {
      this._hexRangeInitParams = {
        planetId: planetId || `FS-26-${seed ?? this.state.currentSeed ?? 0}`,
        seed: Number(seed ?? this.state.currentSeed ?? 0)
      };
      if (this._isRangeContextActive()) {
        this._initHexRangeAsync(this._hexRangeInitParams);
      }
    }
    // 主山 3A 私有资产复用（Tripo 飞檐古亭 + 陡崖奇岩）与陪伴物 3A 热替换插槽异步拉取（离线自动优雅回退）
    const resolvedPid = planetId || `FS-26-${seed ?? this.state.currentSeed ?? 0}`;
    this._prefetchOrigin3AAssets(resolvedPid);
    this.microWorld?.setAssetVault?.(this.assetVault, resolvedPid);
    return snap;
  }

  _prefetchOrigin3AAssets(planetId, attempt = 0) {
    if (!this.assetVault || this.disposed) return;
    this._originVaultPlanetId = planetId;
    const compId = this._pendingCompanionId || 'traveler';
    const compRefMap = {
      traveler: 'companion.traveler_3a_v1',
      cat: 'companion.cat_3a_v1',
      dog: 'companion.dog_3a_v1',
      panda: 'companion.panda_3a_v1',
      deer: 'companion.deer_3a_v1'
    };
    const activeCompRef = compRefMap[compId] || null;
    const refs = [
      'range.poi.tripo_pavilion_v1',
      'range.kit.tripo_hero_rock_v1',
      'range.poi.living_vine_bridge_v1',
      ...(activeCompRef ? [activeCompRef] : [])
    ];
    this.assetVault.prefetch(refs, { planetId, parse: true }).then((res) => {
      if (this.disposed) return;
      const pavilionGltf = res?.['range.poi.tripo_pavilion_v1'] || this.assetVault.getCached('range.poi.tripo_pavilion_v1');
      const rockGltf = res?.['range.kit.tripo_hero_rock_v1'] || this.assetVault.getCached('range.kit.tripo_hero_rock_v1');
      const vineBridgeGltf = res?.['range.poi.living_vine_bridge_v1'] || this.assetVault.getCached('range.poi.living_vine_bridge_v1');
      if (pavilionGltf || rockGltf || vineBridgeGltf) {
        this.activeBiome?.applyOrigin3AAssets?.({ pavilionGltf, rockGltf, vineBridgeGltf });
      }
      if (activeCompRef) {
        const compGltf = res?.[activeCompRef] || this.assetVault.getCached(activeCompRef);
        if (compGltf?.scene && this.microWorld?.mountCompanion3AModel) {
          this.microWorld.mountCompanion3AModel(compId, compGltf);
        }
      }
      // 若首屏并发签名因页面跳转/波动未拿到 3A 古亭或活体古藤桥，自动轻量重试最多 2 次
      if ((!pavilionGltf || !vineBridgeGltf) && attempt < 2) {
        setTimeout(() => this._prefetchOrigin3AAssets(planetId, attempt + 1), 1400 * (attempt + 1));
      }
    }).catch(() => {
      if (!this.disposed && attempt < 2) {
        setTimeout(() => this._prefetchOrigin3AAssets(planetId, attempt + 1), 1400 * (attempt + 1));
      }
    });
  }

  _isRangeContextActive() {
    if (!FEATURE_FLAGS.ENABLE_INFINITE_RANGE) return false;
    if (this.state.expeditionTarget || this.state.gazingTarget || this.state.visitingTarget) return false;
    if (typeof document !== 'undefined' && document.body?.classList?.contains('in-genesis')) return false;
    return true;
  }

  async resetRangeForPlanet({ planetId, seed } = {}) {
    if (!FEATURE_FLAGS.ENABLE_INFINITE_RANGE) return null;
    const resolvedSeed = Number(seed ?? this.state.currentSeed ?? 0);
    const resolvedPlanetId = planetId || `FS-26-${resolvedSeed}`;
    this._hexRangeInitParams = { planetId: resolvedPlanetId, seed: resolvedSeed };
    this._rangeOverviewOn = false;
    if (this.hexRange) {
      this.hexRange.reset();
    }
    if (this._isRangeContextActive()) {
      return await this._initHexRangeAsync(this._hexRangeInitParams);
    }
    return null;
  }

  async _initHexRangeAsync({ planetId, seed } = {}) {
    if (!FEATURE_FLAGS.ENABLE_INFINITE_RANGE || this.disposed) return null;
    const resolvedSeed = Number(seed ?? this.state.currentSeed ?? 0);
    const resolvedPlanetId = planetId || `FS-26-${resolvedSeed}`;
    this._hexRangeInitParams = { planetId: resolvedPlanetId, seed: resolvedSeed };

    if (this.hexRange) {
      await this.hexRange.init(this._hexRangeInitParams);
      return this.hexRange;
    }
    if (this._hexRangeLoading) return null;
    this._hexRangeLoading = true;
    try {
      const { HexChunkManager } = await import('./range/HexChunkManager.js');
      if (this.disposed) return null;
      this.hexRange = new HexChunkManager({
        rootGroup: this.rootGroup,
        api: this.apiClient,
        assetVault: this.assetVault,
        cloudTex: this.cloudTex,
        particleTex: this.particleTex,
        getSharedUniforms: () => this.activeBiome?.shaderUniforms || null,
        getOriginBiome: () => this.activeBiome || null,
        qualityTier: this.qualityManager.tier,
        isMobile: this.isMobile,
        onStateChange: (stats) => this.callbacks.onRangeStateChange?.(stats),
        onChunkUnlocked: (info) => {
          this.spawnPeakRipple(0x7be3f6, null, 0.95);
          this.callbacks.onRangeChunkUnlocked?.(info);
        }
      });
      await this.hexRange.init(this._hexRangeInitParams);
      return this.hexRange;
    } catch (err) {
      console.warn('[FuShan] HexChunkManager init failed:', err);
      return null;
    } finally {
      this._hexRangeLoading = false;
    }
  }

  async unlockNextRangePeak() {
    if (!FEATURE_FLAGS.ENABLE_INFINITE_RANGE) return false;
    if (!this.hexRange) {
      await this._initHexRangeAsync(this._hexRangeInitParams || { seed: this.state.currentSeed });
    }
    return Boolean(await this.hexRange?.unlockNextFrontier?.());
  }

  getRangeStats() {
    return this.hexRange?.getStats?.() || null;
  }

  toggleRangeOverview(forceState = null) {
    if (!FEATURE_FLAGS.ENABLE_INFINITE_RANGE) return false;
    const next = typeof forceState === 'boolean' ? forceState : !this._rangeOverviewOn;
    this._rangeOverviewOn = next;
    if (next) {
      this.state.targetScaleLog = -0.44;
      this.state.targetPitch = 0.56;
    } else {
      this.state.targetScaleLog = 0.0;
      this.state.targetPitch = 0.32;
    }
    return next;
  }

  _loadMicroWorldAsync() {
    if (this.microWorld || this._microLoading) return;
    this._microLoading = true;
    import('./microWorld.js').then(({ createMicroWorld }) => {
      if (this.disposed) return;
      this.microWorld = createMicroWorld({
        rootGroup: this.rootGroup,
        particleTex: this.particleTex,
        initialCompanion: this._pendingCompanionId || 'traveler'
      });
      if (!this.isMobile) {
        this.microWorld.group.traverse((obj) => {
          if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; }
        });
      }
      this._syncBiomeGeometryRefs();
      if (this._originVaultPlanetId) {
        this.microWorld?.setAssetVault?.(this.assetVault, this._originVaultPlanetId);
      }
    }).catch(() => {
      this._microLoading = false;
    });
  }

  triggerEntryGlide() {
    this.cameraRig.triggerEntryGlide();
  }

  triggerSculptGrow() {
    this.sculptGrowStart = performance.now();
  }

  _getActiveTraits() {
    if (this.state.expeditionTarget || this.state.gazingTarget || this.state.visitingTarget) return null;
    return this.state.mountainTraits || null;
  }

  _buildSkyAndStars() {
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
      uTime: this._sharedTimeUniform,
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
      disposeObject(this.auroraMesh);
      this.scene.remove(this.auroraMesh);
    }
    const rand = mulberry32((Math.abs(Number(seed) || 102) * 977 + 131) >>> 0);
    const AURORA_PALETTES = [
      { low: 0x34f5b8, mid: 0x22d3ee, high: 0x9333ea },
      { low: 0x4ade80, mid: 0x2dd4bf, high: 0x7c3aed },
      { low: 0x5eead4, mid: 0x38bdf8, high: 0xc026d3 },
      { low: 0x34d399, mid: 0x38bdf8, high: 0xa855f7 }
    ];
    const pal = AURORA_PALETTES[Math.floor(rand() * AURORA_PALETTES.length)];
    const curtainCount = this.isMobile ? 2 : 3;

    const group = new THREE.Group();
    this._auroraUniformsList = [];
    for (let c = 0; c < curtainCount; c++) {
      const span = 28 + rand() * 12;
      const height = 5.4 + rand() * 2.4;
      const geo = new THREE.PlaneGeometry(span, height, this.isMobile ? 48 : 84, 14);
      const pos = geo.attributes.position;
      const freq1 = 0.14 + rand() * 0.14;
      const freq2 = 0.30 + rand() * 0.20;
      const phase1 = rand() * Math.PI * 2;
      const phase2 = rand() * Math.PI * 2;
      const amp1 = 2.4 + rand() * 2.2;
      const amp2 = 1.0 + rand() * 1.2;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = Math.sin(x * freq1 + phase1) * amp1 + Math.cos(x * freq2 + phase2) * amp2;
        // 优雅的弧形天穹垂幕，贴合主峰上方黄金构图，避免被屏幕上沿裁切
        pos.setY(i, y - 0.0085 * x * x);
        pos.setZ(i, z);
      }
      geo.computeVertexNormals();

      const uniforms = {
        uTime: this._sharedTimeUniform,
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
          varying float vFacing;
          void main() {
            vUv = uv;
            vec3 p = position;
            float wave = sin(p.x * 0.24 + uTime * 0.42 + uSeed) * 0.62 + cos(p.x * 0.48 - uTime * 0.30 + uSeed * 1.3) * 0.32;
            p.z += wave * (0.30 + uv.y * 0.95);
            p.y += sin(p.x * 0.16 + uTime * 0.24 + uSeed) * 0.24;
            vec4 worldPos = modelMatrix * vec4(p, 1.0);
            vec3 worldN = normalize(mat3(modelMatrix) * normal);
            vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
            vFacing = abs(dot(worldN, viewDir));
            gl_Position = projectionMatrix * viewMatrix * worldPos;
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
          varying float vFacing;
          float aHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float aNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(aHash(i), aHash(i + vec2(1,0)), f.x), mix(aHash(i + vec2(0,1)), aHash(i + vec2(1,1)), f.x), f.y);
          }
          void main() {
            float xEdge = smoothstep(0.0, 0.24, vUv.x) * (1.0 - smoothstep(0.76, 1.0, vUv.x));
            // 掠射角柔化：彻底消除极光绸带弯折切线处的竖向锐利折边线
            float grazingSoft = smoothstep(0.06, 0.36, vFacing);
            // 清晰跃动的竖向磁感线光柱 + 绸带褶皱
            float fold = sin(vUv.x * 14.0 + uTime * 0.34 + uSeed) * 0.5 + 0.5;
            float fineRays = aNoise(vec2(vUv.x * 46.0 + uTime * 0.16 + uSeed, vUv.y * 1.6 - uTime * 0.22)) * 0.58
                           + aNoise(vec2(vUv.x * 96.0 - uTime * 0.24 + uSeed * 1.7, vUv.y * 2.4)) * 0.42;
            float pillars = smoothstep(0.28, 0.84, fineRays * (0.62 + 0.52 * fold));
            // 下缘锐利亮翠绿、上缘轻盈飘散紫罗兰
            float lowRim = exp(-pow((vUv.y - 0.14) / 0.11, 2.0));
            float verticalProfile = smoothstep(0.01, 0.15, vUv.y) * pow(1.0 - smoothstep(0.16, 0.98, vUv.y), 1.35);
            vec3 col = mix(uColLow, uColMid, smoothstep(0.10, 0.46, vUv.y));
            col = mix(col, uColHigh, smoothstep(0.44, 0.88, vUv.y));
            col += uColLow * lowRim * 0.55;
            float shimmer = 0.78 + 0.32 * sin(vUv.x * 42.0 - uTime * 1.8 + uSeed);
            float alpha = xEdge * grazingSoft * verticalProfile * (0.28 + 1.05 * pillars) * shimmer * uOpacity;
            if (alpha < 0.004) discard;
            gl_FragColor = vec4(col * (1.18 + pillars * 0.65), alpha);
          }
        `
      });
      const ribbon = new THREE.Mesh(geo, mat);
      ribbon.position.set((rand() - 0.5) * 4.5, 2.35 + c * 0.68 + rand() * 0.45, -11.8 - c * 2.6 - rand() * 1.8);
      ribbon.rotation.y = (rand() - 0.5) * 0.36;
      ribbon.rotation.z = (rand() - 0.5) * 0.08;
      group.add(ribbon);
    }
    this.auroraMat = { opacity: 0.0 };
    this.auroraMesh = group;
    this.scene.add(this.auroraMesh);
  }

  _buildWeatherParticles() {
    this.weatherSystem = createWeatherSystem({
      scene: this.scene,
      particleCount: this.isMobile ? 160 : 280,
      particleTex: this.particleTex
    });
  }

  _buildAgeMarks() {
    // 旧版 36 颗悬浮粒子 ageMossPoints 已由 MountainBiome 内的 3D 立体苔藓生态（MossEcologySystem）全面取代
    this.ageMossPoints = null;
    this.ageMossMat = null;

    // 岁痕 Lv.2：山后柔和暖金日晕大气散射光（替代早期硬边 RingGeometry，无任何几何圆框，360° 始终位于山峰背光侧）
    this.ageSunHaloUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uColorCore: { value: new THREE.Color(0xfff1c9) },
      uColorOuter: { value: new THREE.Color(0xf6b96c) }
    };
    this.ageSunHaloMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: this.ageSunHaloUniforms,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uColorCore;
        uniform vec3 uColorOuter;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r >= 1.0) discard;
          // 柔和径向大气散射内核与外晕（无硬边圆圈）
          float core = exp(-r * r * 4.2);
          float corona = exp(-r * r * 1.55) * 0.44;
          // 轻微流动的丁达尔山岚微光射线
          float ang = atan(p.y, p.x);
          float rayA = 0.5 + 0.5 * sin(ang * 5.0 + uTime * 0.14);
          float rayB = 0.5 + 0.5 * cos(ang * 7.0 - uTime * 0.10 + 1.2);
          float rays = (rayA * 0.6 + rayB * 0.4) * smoothstep(0.05, 0.34, r) * exp(-r * r * 2.4) * 0.24;
          float edgeFade = 1.0 - smoothstep(0.68, 1.0, r);
          float glow = (core * 0.72 + corona + rays) * edgeFade;
          vec3 col = mix(uColorOuter, uColorCore, clamp(core * 1.25, 0.0, 1.0));
          float alpha = glow * uOpacity;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    this.ageSunHalo = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 6.6), this.ageSunHaloMat);
    this.ageSunHalo.position.set(0, 1.65, -2.25);
    this.ageSunHalo.visible = false;
    this.rootGroup.add(this.ageSunHalo);

    this.ageTwinMoonMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0 });
    this.ageTwinMoon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 18), this.ageTwinMoonMat);
    this.ageTwinMoon.visible = false;
    this.scene.add(this.ageTwinMoon);
  }

  _buildSoundscapeFx() {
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
      color: 0xff9f43, size: 0.14, map: this.particleTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.hearthEmbers = new THREE.Points(eGeo, this.hearthEmberMat);
    this.hearthEmbers.visible = false;
    this.rootGroup.add(this.hearthEmbers);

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
      color: 0x38bdf8, size: 0.22, map: this.particleTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.whaleBubbles = new THREE.Points(bGeo, this.whaleBubbleMat);
    this.whaleBubbles.visible = false;
    this.rootGroup.add(this.whaleBubbles);
  }

  _buildCelestialBody() {
    const geo = new THREE.SphereGeometry(0.48, 32, 32);
    const cel = getRealCelestialInfo(new Date(), 'zh');
    this.celestialUniforms = { uColor: { value: new THREE.Color(0xffe6b8) }, uPhase: { value: cel.phase } };
    this.celestialMat = new THREE.ShaderMaterial({
      uniforms: this.celestialUniforms,
      vertexShader: `varying vec3 vNormal; void main() { vNormal = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform vec3 uColor; uniform float uPhase; varying vec3 vNormal;
        void main() {
          float angle = uPhase * 6.2831853;
          vec3 lightDir = normalize(vec3(sin(angle), 0.12, -cos(angle)));
          float lit = smoothstep(-0.08, 0.14, dot(normalize(vNormal), lightDir));
          float maria = 0.9 + 0.1 * sin(vNormal.x * 7.0 + vNormal.y * 5.0) * cos(vNormal.z * 6.0);
          gl_FragColor = vec4(mix(uColor * 0.08, uColor * maria, lit), 1.0);
        }
      `
    });
    this.celestial = new THREE.Mesh(geo, this.celestialMat);
    this.celestialHaloMat = new THREE.SpriteMaterial({
      map: this.particleTex, color: 0xffe6b8, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.celestialHalo = new THREE.Sprite(this.celestialHaloMat);
    this.celestialHalo.scale.setScalar(2.6);
    this.celestial.add(this.celestialHalo);
    this.scene.add(this.celestial);
  }

  // === 公共外观方法（100% 保持原签名） ===
  setGalaxyPlanets(planets = [], homeSeed, homePlanetId) {
    this.galaxyCosmos.setGalaxyPlanets(planets, homeSeed, homePlanetId);
  }
  setResonanceLinks(planetIds = []) { this.galaxyCosmos.setResonanceLinks(planetIds); }
  setConstellationTrail(planetIds = [], visible = true) { this.galaxyCosmos.setConstellationTrail(planetIds, visible); }
  setDandelionState(nextState) { this.ritualVfx.setDandelionState(nextState); }
  setDandelionCharge(pct01) { this.ritualVfx.setDandelionCharge(pct01); }
  launchDandelionSeeds() { this.ritualVfx.launchDandelionSeeds(); }
  receiveDandelionReply(onLanded) { this.ritualVfx.receiveDandelionReply(onLanded); }
  spawnPeakRipple(colorHex = 0xf6d58e, origin = null, opacity = 0.82) { this.ritualVfx.spawnPeakRipple(colorHex, origin, opacity); }
  setPendingTwinStar(pulse) { this.ritualVfx.setPendingTwinStar(pulse); }
  triggerCometSync(durationSec = 15) { this.ritualVfx.triggerCometSync(durationSec); }
  spawnLantern() { this.ritualVfx.spawnLantern(); }
  spawnDandelionBurst() { this.ritualVfx.launchDandelionSeeds(); }
  spawnMeteorShower() { this.ritualVfx.spawnMeteorShower(); }
  setCompanion(id) {
    this._pendingCompanionId = id || 'traveler';
    this.microWorld?.setCompanion(this._pendingCompanionId);
  }
  setAgeLevel(level = 0) {
    this.ageLevel = Math.max(0, Math.min(3, Number(level || 0)));
    this.state.ageLevel = this.ageLevel;
  }

  rebuildForSeed(seed, relics = [], opts = {}) {
    if (!this.activeBiome) {
      this._pendingSeedRebuild = { seed, relics, opts };
      return;
    }
    this.activeBiome.rebuild(seed, this._getActiveTraits());
    this._syncBiomeGeometryRefs();
    this._buildAuroraRibbon(seed);
    this.setRelics(relics);
    if (this._lastPlacedRelics?.length) {
      this.setPlacedRelics(this._lastPlacedRelics);
    }
    this.rootGroup.position.y = -0.55;
    if (this.hexRange && !this._isRangeContextActive()) {
      this.hexRange.setVisible(false);
    }
    if (opts?.grow) this.triggerSculptGrow();
  }

  setRelics(relics = []) {
    for (const m of this.relicMeshes) {
      disposeObject(m.group || m);
      this.rootGroup.remove(m.group || m);
    }
    this.relicMeshes = [];
    const list = Array.isArray(relics) ? relics : [];
    if (!list.length) return;

    // 荒芜星直接渲染真实 3D 遗珍器物（移除旧圆环与八面体占位），点击对应物品即可直接拾取
    const token = ++this._collectRelicToken || (this._collectRelicToken = 1);
    import('./relicMeshes.js').then(({ buildPlacedRelicItem }) => {
      if (this.disposed || this._collectRelicToken !== token) return;
      const activeField = this.activeBiome?._activeField || null;
      list.forEach((relic, idx) => {
        const item = buildPlacedRelicItem(relic, idx, list.length, this.particleTex, activeField);
        item.group.scale.setScalar(1.48);
        // 降低微光贴片不透明度，突出真实器物造型（绝不画硬圆环）
        if (item.aura?.material) {
          item.aura.material.opacity = 0.22;
        }
        // 为整件 3D 物品与每个子网格挂载 relic 拾取标记，并补一个透明宽容拾取球方便点中
        item.group.traverse((obj) => {
          if (obj.isMesh || obj.isSprite) {
            obj.userData = { ...(obj.userData || {}), relic };
          }
        });
        const hitMesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.26, 8, 8),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        hitMesh.position.y = 0.12;
        hitMesh.userData = { relic };
        item.group.add(hitMesh);

        this.rootGroup.add(item.group);
        this.relicMeshes.push(item);
      });
    }).catch(() => {});
  }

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
    if (!this._lastPlacedRelics.length) return;

    const token = ++this._relicMountToken || (this._relicMountToken = 1);
    const list = this._lastPlacedRelics.slice();
    import('./relicMeshes.js').then(({ buildPlacedRelicItem }) => {
      if (this.disposed || this._relicMountToken !== token) return;
      const activeField = this.activeBiome?._activeField || null;
      list.forEach((relic, idx) => {
        const item = buildPlacedRelicItem(relic, idx, list.length, this.particleTex, activeField);
        this.rootGroup.add(item.group);
        this.placedRelicItems.push(item);
      });
      this._buildRelicSynergy(list);
    }).catch(() => {});
  }

  _buildRelicSynergy(list) {
    const kinds = new Set(list.map((r) => r.kind || ''));
    const hasFireflies = kinds.has('stone_lantern') || kinds.has('bonsai') || kinds.has('amber_bottle') || kinds.has('autumn_leaf') || list.length >= 2;
    const hasChrono = kinds.has('hourglass') || kinds.has('chrono_watch');
    const hasHalo = kinds.has('wind_chime') || kinds.has('bell') || kinds.has('crescent');
    if (!hasFireflies && !hasChrono && !hasHalo) return;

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
      const mat = new THREE.PointsMaterial({ color: 0xbef264, size: 0.16, map: this.particleTex, transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending });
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
      const mat = new THREE.PointsMaterial({ color: 0xfde68a, size: 0.13, map: this.particleTex, transparent: true, opacity: 0.65, depthWrite: false, blending: THREE.AdditiveBlending });
      const pts = new THREE.Points(geo, mat);
      this.synergyGroup.add(pts);
      this.synergyState.chrono = { pts, mat };
    }
    if (hasHalo) {
      // 遗珍共鸣「星环清韵」：环绕主峰缓缓流转的青白星尘流光粒子带（替代早期硬边青色圆环）
      const cnt = this.isMobile ? 20 : 30;
      const pos = new Float32Array(cnt * 3);
      const cols = new Float32Array(cnt * 3);
      const seeds = [];
      const cCyan = new THREE.Color(0xa5f3fc);
      const cPearl = new THREE.Color(0xe0f2fe);
      const cGold = new THREE.Color(0xfef3c7);
      const basePeakY = (this.peakY || 1.7) + 0.14;
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * Math.PI * 2 + (i % 3) * 0.18;
        const r = 0.44 + ((i * 37) % 100) / 100 * 0.46;
        const yOff = ((i * 53) % 100) / 100 * 0.48;
        pos[i * 3] = Math.cos(a) * r;
        pos[i * 3 + 1] = basePeakY + yOff;
        pos[i * 3 + 2] = Math.sin(a) * r;
        const c = i % 5 === 0 ? cGold : (i % 2 === 0 ? cCyan : cPearl);
        cols[i * 3] = c.r;
        cols[i * 3 + 1] = c.g;
        cols[i * 3 + 2] = c.b;
        seeds.push({ a, r, yOff, sp: 0.18 + (i % 4) * 0.055, ph: i * 0.73 });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      const mat = new THREE.PointsMaterial({
        size: 0.135,
        map: this.particleTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const pts = new THREE.Points(geo, mat);
      this.synergyGroup.add(pts);
      this.synergyState.halo = { pts, mat, seeds };
    }
    this.rootGroup.add(this.synergyGroup);
  }

  setVisitorStones(stones = []) {
    for (const s of this.visitorStones) {
      disposeObject(s.mesh);
      this.rootGroup.remove(s.mesh);
    }
    this.visitorStones = [];
    const STONE_COLORS = { frost: 0xaef6ff, amber: 0xfbbf24, stardust: 0xc4b5fd, moss: 0x6ee7b7 };
    stones.slice(0, 7).forEach((stone, i) => {
      const hex = STONE_COLORS[stone?.material] || 0xaef6ff;
      const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(0.09, 0), new THREE.MeshBasicMaterial({ color: hex }));
      const angle = (i / Math.max(1, stones.length)) * Math.PI * 2;
      this.rootGroup.add(mesh);
      this.visitorStones.push({ mesh, angle, radius: 2.05, y: 0.75 + (i % 3) * 0.25 });
    });
  }

  handlePointerHover(clientX, clientY) {
    if (this._contextLost) return false;
    const nowMs = performance.now();
    if (nowMs - (this._lastHoverRaycastMs || 0) < 36) return false;
    this._lastHoverRaycastMs = nowMs;

    if (this.state.scaleLog <= -0.75) {
      return this.galaxyCosmos.handleHover(clientX, clientY, this.camera, this.renderer.domElement);
    }
    this.galaxyCosmos.clearHover(this.renderer.domElement);
    if (this.sculptSystem?.getMode() !== 'off') {
      return this.sculptSystem.handleHover(clientX, clientY);
    }
    if (this.builderSystem?.getMode() !== 'off') {
      return this.builderSystem.handleHover(clientX, clientY);
    }
    if (this.state.scaleLog <= -0.68) return false;

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // 姿势 2（山巅仰望观星模式）：优先屏幕空间近角距离拾取真实亮星
    if (FEATURE_FLAGS.ENABLE_REAL_STARFIELD && this.isStargazeActive()) {
      const picked = this.realStarfield?.pickStarAt(clientX, clientY, this.camera, this.renderer.domElement) || null;
      if (!picked) this.realStarfield?.clearSelection?.();
      this.callbacks.onStarPicked?.(picked);
      return Boolean(picked);
    }
    if (this._isRangeContextActive() && this.hexRange) {
      const gateHover = this.hexRange.handleHover(this.raycaster);
      if (gateHover) {
        this.renderer.domElement.style.cursor = 'pointer';
        return true;
      }
      this.renderer.domElement.style.cursor = '';
    }
    return this.ritualVfx.handleLeyHover(this.raycaster, nowMs);
  }

  clearPointerHover() {
    this.galaxyCosmos.clearHover(this.renderer?.domElement);
  }

  handleTap(clientX, clientY, isDouble = false) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // 姿势 2（山巅仰望观星模式）：优先屏幕空间近角距离拾取真实亮星
    if (FEATURE_FLAGS.ENABLE_REAL_STARFIELD && this.isStargazeActive()) {
      const picked = this.realStarfield?.pickStarAt(clientX, clientY, this.camera, this.renderer.domElement) || null;
      if (!picked) this.realStarfield?.clearSelection?.();
      this.callbacks.onStarPicked?.(picked);
      return Boolean(picked);
    }

    if (this._isRangeContextActive() && this.hexRange && this.state.scaleLog > -0.75) {
      if (this.hexRange.handleTap(this.raycaster)) {
        return true;
      }
    }

    if (this.state.scaleLog > -0.55) {
      if (this.relicMeshes.length) {
        const relicRoots = this.relicMeshes.map((item) => item.group || item);
        const hits = this.raycaster.intersectObjects(relicRoots, true);
        if (hits.length > 0 && hits[0].object.userData?.relic) {
          this.spawnPeakRipple(0xf6d58e, hits[0].point, 0.5);
          this.callbacks.onRelicTap?.(hits[0].object.userData.relic);
          return true;
        }
      }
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

      const touchGroups = [
        this.ritualVfx.pendingTwinStarGroup,
        this.ritualVfx.dandelionBloom,
        this.activeBiome?.floraGroup,
        this.activeBiome?.isletGroup
      ].filter(Boolean);
      const tHits = this.raycaster.intersectObjects(touchGroups, true);
      if (tHits.length > 0) {
        const ud = tHits[0].object.userData;
        if (ud?.touchType === 'twin_star' && this.ritualVfx.pendingTwinStar) {
          const opened = this.ritualVfx.pendingTwinStar;
          this.setPendingTwinStar(null);
          this.spawnMeteorShower();
          this.spawnPeakRipple(0xf6d58e, null, 0.9);
          this.callbacks.onTwinStarOpen?.(opened);
          return true;
        }
        if (ud?.touchType === 'summit') {
          this.ritualVfx.dandelionGlowBoost = 1.0;
          this.spawnPeakRipple(0xf6d58e, null, 0.78);
          this.callbacks.onMountainTouch?.('summit');
          return true;
        }
        if (ud?.touchType === 'pine') {
          const slot = this.activeBiome?.ecologySystem?.treeSlots?.[ud.treeIdx];
          if (slot) {
            slot.shake = 1.0;
            const sProf = getSeasonProfile(this.state.day);
            this.ritualVfx.spawnTouchLeaves(new THREE.Vector3(slot.x, slot.y + 0.3, slot.z), sProf.particleHex || 0xfbcfe8);
            this.callbacks.onMountainTouch?.('pine');
            return true;
          }
        }
        if (ud?.touchType === 'islet') {
          const item = this.activeBiome?.islets?.[ud.isletIdx];
          if (item) {
            item.spinBoost = 1.0;
            this.spawnPeakRipple(0x7be3f6, item.mesh.position, 0.72);
            this.callbacks.onMountainTouch?.('islet');
            return true;
          }
        }
      }
      // 点击浮屿任意地面 / 石板小径 / 桥梁 → 指挥活体微缩旅人平滑寻路前往（仅建造/岛心沉浸开启时激活，关闭时保持原典孤山纯净点击体验）
      if ((FEATURE_FLAGS.ENABLE_POETIC_BUILDER || FEATURE_FLAGS.ENABLE_ISLAND_IMMERSION) && this.getSculptMode() === 'off' && this.getBuilderMode() === 'off' && !this.state.expeditionTarget && !this.state.gazingTarget) {
        const terrainMesh = this.activeBiome?.getSculptTarget?.()?.mesh || this.activeBiome?.mesh;
        const navTargets = [terrainMesh, this.builderSystem?.pathsGroup].filter(Boolean);
        if (navTargets.length > 0) {
          const gHits = this.raycaster.intersectObjects(navTargets, true);
          if (gHits.length > 0) {
            const localPt = gHits[0].point.clone();
            this.rootGroup.worldToLocal(localPt);
            if (Math.hypot(localPt.x, localPt.z) <= 2.45) {
              this.travelerAI?.commandTo(localPt.x, localPt.z, { showBeacon: true });
              if (this.isIslandImmersionActive() && isDouble) {
                const gy = this.activeBiome?._activeField?.sampleSurfaceY?.(localPt.x, localPt.z, 4) ?? localPt.y;
                this.cameraRig.moveImmersionAnchor(localPt.x, gy, localPt.z);
              }
              this.spawnPeakRipple(0x7be3f6, gHits[0].point, 0.46);
              this.callbacks.onTravelerCommand?.(localPt);
              return true;
            }
          }
        }
      }
    }

    const galaxyHit = this.galaxyCosmos.handleTap(clientX, clientY, isDouble, this.camera, this.raycaster, this.renderer.domElement, this.callbacks);
    if (galaxyHit) return true;

    // 姿势 1（缩小山体进入真实星空）或点击开阔夜空 → 拾取真实亮星浮现天文签
    if (FEATURE_FLAGS.ENABLE_REAL_STARFIELD && this.realStarfield?.ready) {
      const picked = this.realStarfield.pickStarAt(clientX, clientY, this.camera, this.renderer.domElement);
      if (picked) {
        this.callbacks.onStarPicked?.(picked);
        return true;
      }
      this.realStarfield.clearSelection?.();
      this.callbacks.onStarPicked?.(null);
    }
    return false;
  }

  getProjectedLabels() {
    const tr = this.callbacks.t || ((k) => k);
    return this.galaxyCosmos.getProjectedLabels(this.camera, tr);
  }

  resize() {
    if (this.disposed) return;
    this.cameraRig.resize(innerWidth, innerHeight);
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
    this.qualityManager.recordFrame(rawDtSec);
    const instFps = 1 / rawDtSec;
    this._emaFps = this._emaFps * 0.92 + instFps * 0.08;
    if (this._emaFps < 36) {
      this._lowFpsFrames++;
      this._highFpsFrames = 0;
      if (this._lowFpsFrames > 45 && this._currentDpr > 0.85) {
        this._currentDpr = Math.max(0.85, Number((this._currentDpr - 0.15).toFixed(2)));
        this.renderer.setPixelRatio(this._currentDpr);
        this.composer?.setPixelRatio(this._currentDpr);
        this._lowFpsFrames = 0;
      }
    } else if (this._emaFps > 54) {
      this._highFpsFrames++;
      this._lowFpsFrames = 0;
      if (this._highFpsFrames > 140 && this._currentDpr < this._maxDpr) {
        this._currentDpr = Math.min(this._maxDpr, Number((this._currentDpr + 0.1).toFixed(2)));
        this.renderer.setPixelRatio(this._currentDpr);
        this.composer?.setPixelRatio(this._currentDpr);
        this._highFpsFrames = 0;
      }
    }
  }

  start() {
    this._lastFrameTs = performance.now();
    const tick = (nowTs) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      if (this._tabHidden || this._contextLost) {
        this._lastFrameTs = nowTs;
        return;
      }
      const rawDt = Math.max(0, (nowTs - this._lastFrameTs) / 1000);
      this._lastFrameTs = nowTs;
      this._adaptPixelRatio(rawDt);
      this._renderFrame(Math.min(0.05, rawDt || 0.016));
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _renderFrame(dt = 0.016) {
    this.callbacks.onFrameTick?.(dt);
    const s = this.state;
    const dir = s.reverseEntropy ? -1 : 1;
    s.time += dt * dir;
    this._sharedTimeUniform.value = s.time;

    const effectiveDay = s.memoryRewindTarget !== null ? s.memoryRewindTarget : s.day;
    const seasonA = getSeasonProfile(effectiveDay);
    const seasonB = getOppositeSeasonProfile(effectiveDay);
    const effectiveWeather = s.weatherOverride === 'auto' ? seasonA.defaultWeather : s.weatherOverride;
    const tod = getTimeOfDayPalette(s.timeOfDayOverride, seasonA);

    const breathMain = sampleBreath(s.time, 0);
    const breathHalo = sampleBreath(s.time, 0.25);
    const breathDebris = sampleBreath(s.time, 0.45);
    this.callbacks.onBreathTick?.(breathMain);

    const sl = s.scaleLog;
    const stargazeBlend = this.cameraRig.stargazeBlend || 0;
    const microVis = smoothstep(0.55, 1.35, sl) * (1 - stargazeBlend);
    const mountainVis = Math.max(stargazeBlend, 1 - smoothstep(-1.15, -2.05, sl));
    const clusterVis = smoothstep(-0.85, -1.55, sl) * (1 - smoothstep(-2.85, -3.55, sl)) * (1 - stargazeBlend);
    const starPointVis = smoothstep(-1.35, -2.15, sl) * (1 - smoothstep(-4.45, -5.25, sl)) * (1 - stargazeBlend);
    const nebulaVis = smoothstep(-2.65, -3.65, sl) * (1 - smoothstep(-5.45, -6.25, sl)) * (1 - stargazeBlend);
    const superClusterVis = smoothstep(-4.55, -5.55, sl) * (1 - smoothstep(-6.55, -7.25, sl)) * (1 - stargazeBlend);
    const cosmicWebVis = smoothstep(-5.85, -6.75, sl) * (1 - stargazeBlend);
    const deepSpaceBlend = smoothstep(-0.75, -2.25, sl) * (1 - stargazeBlend);

    // 1) 轨道相机 / 「降落岛心」沉浸相机更新
    this.cameraRig.update({
      state: s,
      microVis,
      mountainVis,
      peakY: this.peakY,
      starMat: this.starMat,
      rootOffsetY: this.rootGroup.position.y,
      dt
    });

    // 2) 地貌插件更新
    const biomeRes = this.activeBiome?.update({
      state: s,
      seasonA,
      seasonB,
      effectiveWeather,
      tod,
      breathMain,
      dir,
      mountainVis,
      deepSpaceBlend,
      sunLight: this.sunLight,
      hemiLight: this.hemiLight,
      gtaoPass: this.gtaoPass,
      camera: this.camera
    }) || {
      styleKey: s.artStyle || 'ethereal',
      stylePreset: { bloomStrength: 0.34, exposure: 1.12 },
      isCosmicSkyStyle: true
    };

    const { styleKey, stylePreset, isCosmicSkyStyle } = biomeRes;
    if (stargazeBlend > 0.01) {
      if (this.scene.fog) {
        this.scene.fog.density *= (1 - stargazeBlend * 0.88);
      }
      // 观星模式压低日光与天空漫反射，使底部 1/5 山巅化作静谧暗剪影，凸显上方 4/5 真实深空星空
      this.sunLight.intensity *= (1 - stargazeBlend * 0.76);
      this.hemiLight.intensity *= (1 - stargazeBlend * 0.58);
      const skyU = this.activeBiome?.ecologySystem?.styleSkyUniforms;
      if (skyU?.uOpacity) {
        skyU.uOpacity.value *= (1 - stargazeBlend);
      }
      if (this.activeBiome?.ecologySystem?.styleSkyMesh && stargazeBlend > 0.88) {
        this.activeBiome.ecologySystem.styleSkyMesh.visible = false;
      }
    }
    const effectiveHudStyle = (deepSpaceBlend > 0.55 || stargazeBlend > 0.45) ? 'ethereal' : styleKey;
    if (this._lastHudArtStyle !== effectiveHudStyle) {
      this._lastHudArtStyle = effectiveHudStyle;
      document.body.dataset.artStyle = effectiveHudStyle;
    }

    const nextBg = (deepSpaceBlend > 0.65 || stargazeBlend > 0.35)
      ? 'radial-gradient(circle at 50% 42%, #0a1326 0%, #050811 58%, #020308 100%)'
      : `radial-gradient(circle at 50% 35%, ${tod.skyBot} 0%, ${tod.skyMid} 45%, ${tod.skyTop} 100%)`;
    if (nextBg !== this._lastBodyBg) {
      this._lastBodyBg = nextBg;
      document.body.style.background = nextBg;
    }

    // 极光与星空透明度（允许在任意画风中手动开启「极夜星光」或「深蓝极夜」清晰可见，不再被非宇宙画风屏蔽）
    const wantAurora = effectiveWeather === 'aurora' || s.timeOfDayOverride === 'night';
    const auroraStrength = effectiveWeather === 'aurora'
      ? (isCosmicSkyStyle ? 0.72 : 0.58)
      : (s.timeOfDayOverride === 'night' ? (isCosmicSkyStyle ? 0.36 : 0.28) : 0.0);
    const auroraTarget = (wantAurora ? auroraStrength : 0.0) * mountainVis * (1 - stargazeBlend * 0.55);
    this.auroraMat.opacity += (auroraTarget - this.auroraMat.opacity) * 0.06;
    if (this._auroraUniformsList) {
      for (let i = 0; i < this._auroraUniformsList.length; i++) {
        this._auroraUniformsList[i].uOpacity.value = this.auroraMat.opacity * (1.0 - i * 0.16);
      }
    }
    this.auroraMesh.visible = this.auroraMat.opacity > 0.005;
    this.auroraMesh.position.x = Math.sin(s.time * 0.14) * 1.2;

    const showStarsOverride = effectiveWeather === 'aurora' || s.timeOfDayOverride === 'night' || stargazeBlend > 0.12;
    const isDaytimeSky = s.timeOfDayOverride === 'noon' || (s.timeOfDayOverride === 'dawn' && effectiveWeather !== 'aurora');
    const baseStarOp = showStarsOverride
      ? Math.max(0.88, tod.starOpacity)
      : (s.timeOfDayOverride === 'noon'
        ? deepSpaceBlend * 0.94
        : (isDaytimeSky ? Math.max(tod.starOpacity, deepSpaceBlend * 0.90) : Math.max(tod.starOpacity, 0.52 + deepSpaceBlend * 0.42)));
    const finalStarOp = (isCosmicSkyStyle || showStarsOverride)
      ? baseStarOp
      : baseStarOp * smoothstep(0.18, 0.72, deepSpaceBlend);

    // Stage 1 真实星表异步就绪后 0.8s 交叉淡入替换旧程序化星空
    let legacyStarFade = 1.0;
    if (this.realStarfield) {
      this.realStarfield.update({
        dt,
        time: s.time,
        dir,
        baseStarOpacity: finalStarOp,
        deepSpaceBlend,
        stargazeBlend,
        pixelRatio: this._currentDpr,
        camera: this.camera
      });
      legacyStarFade = 1.0 - this.realStarfield.getFadeProgress();
      if (this._homeAnchorPoint) {
        const anchorVis = smoothstep(-1.35, -2.0, sl) * (1 - stargazeBlend);
        this._homeAnchorPoint.visible = anchorVis > 0.02;
        if (this._homeAnchorPoint.visible) {
          this._homeAnchorPoint.material.opacity = anchorVis * (0.65 + breathMain * 0.3);
          const sc = (0.7 + Math.exp(-sl * 0.55) * 0.35) * (0.9 + breathMain * 0.2);
          this._homeAnchorPoint.scale.setScalar(sc);
        }
      }
    }
    if (this.starUniforms) {
      this.starUniforms.uOpacity.value = finalStarOp * legacyStarFade;
      this.starUniforms.uPixelRatio.value = this._currentDpr;
      this.starField.visible = this.starUniforms.uOpacity.value > 0.005;
    }

    // 日月天体轨道（山巅观星模式下压低强光日晕，避免洗白深空星幕）
    const showCelestial = mountainVis > 0.05 && stargazeBlend < 0.72 && (isCosmicSkyStyle || showStarsOverride || s.timeOfDayOverride === 'dawn' || s.timeOfDayOverride === 'dusk');
    const sunA = s.time * 0.1 * dir + (s.day / 28) * Math.PI * 2;
    this.celestial.position.set(Math.cos(sunA) * 14, 5.2 + Math.sin(sunA) * 2.2, Math.sin(sunA) * 14 - 8);
    if (this.celestialUniforms) {
      this.celestialUniforms.uColor.value.setHex(tod.sunHex);
      const fullness = 1 - Math.abs(this.celestialUniforms.uPhase.value - 0.5) * 2;
      this.celestialHaloMat.color.setHex(tod.sunHex);
      this.celestialHaloMat.opacity = (0.18 + fullness * 0.45) * mountainVis * (1 - stargazeBlend) * (showCelestial ? 1 : 0);
      this.celestialHalo.scale.setScalar(2.1 + fullness * 1.15);
    }
    this.celestial.visible = showCelestial;

    // 天气与声景粒子（山巅观星模式退去贴脸近景落樱/粒子，保持望远镜视野纯净）
    const windBoost = Math.max(0, Math.min(1, Number(s.windBoost || 0)));
    const isBrightSky = ((!isCosmicSkyStyle || Boolean(tod.isBright)) && s.timeOfDayOverride !== 'night' && effectiveWeather !== 'aurora' && stargazeBlend < 0.25 && deepSpaceBlend < 0.35);
    const nextSkyBright = isBrightSky ? '1' : '0';
    if (this._lastSkyBright !== nextSkyBright) {
      this._lastSkyBright = nextSkyBright;
      document.body.dataset.skyBright = nextSkyBright;
    }
    const skySunVec = this.activeBiome?.shaderUniforms?.uSkySunDir?.value || this.sunLight.position;
    this.weatherSystem?.update({
      effectiveWeather,
      soundscapePreset: s.soundscapePreset || 'wind',
      seasonA,
      mountainVis: mountainVis * (1 - stargazeBlend * 0.94),
      time: s.time,
      dir,
      windBoost,
      isBrightSky,
      timeOfDay: s.timeOfDayOverride || 'auto',
      sunDir: skySunVec,
      camera: this.camera
    });
    const lBoost = this.weatherSystem?.getLightningBoost?.() || 0;
    if (this.activeBiome?.shaderUniforms?.uLightningFlash) {
      this.activeBiome.shaderUniforms.uLightningFlash.value = lBoost;
    }
    if (lBoost > 0.01) {
      this.hemiLight.intensity += lBoost * 0.42;
    }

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

    // 主山呼吸与创世生长缓动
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
    this.rootGroup.scale.set(baseScale * (0.92 + 0.08 * growEase), baseScale * (0.28 + 0.72 * growEase), baseScale * (0.92 + 0.08 * growEase));

    // 3) 仪式与交互 VFX 子系统更新
    const cometSyncIntensity = this.ritualVfx.update({
      time: s.time, dir, sl, mountainVis, cosmicWebVis, isCosmicSkyStyle,
      seasonA, breathMain, breathHalo, breathDebris, camera: this.camera, foldActive: Boolean(s.foldActive),
      stargazeBlend
    });

    // 4) 星海与深空子系统 + 私有 R2 资产挂载更新
    this.galaxyCosmos.update({
      dir, starPointVis, clusterVis, nebulaVis, superClusterVis, cosmicWebVis,
      deepSpaceBlend, cometSyncIntensity, breathMain, camera: this.camera
    });
    this.vaultMount?.update(s.time, mountainVis);
    if (FEATURE_FLAGS.ENABLE_INFINITE_RANGE) {
      const rangeActive = this._isRangeContextActive() && mountainVis > 0.03;
      if (rangeActive !== this._lastRangeVisible) {
        this._lastRangeVisible = rangeActive;
        this.callbacks.onRangeVisibilityChange?.(rangeActive);
      }
      if (this.hexRange) {
        if (rangeActive) {
          this.hexRange.update(s.time, dt, mountainVis);
        } else {
          this.hexRange.setVisible(false);
        }
      }
    }
    if (FEATURE_FLAGS.ENABLE_POETIC_BUILDER) {
      this.builderSystem?.update(s.time, mountainVis);
    } else if (this.builderSystem?.builderGroup) {
      this.builderSystem.builderGroup.visible = false;
    }

    // 峰顶萤火孢子、遗珍、访客石、微缩世界、岁痕
    if (this.summitSpores) {
      this.summitSpores.visible = microVis > 0.02 && mountainVis > 0.2;
      if (this.summitSpores.visible) {
        this.summitSporeMat.opacity = microVis * (0.55 + breathMain * 0.35);
        const spPos = this.summitSpores.geometry.attributes.position;
        for (let i = 0; i < this.summitSporeData.length; i++) {
          const sd = this.summitSporeData[i];
          sd.a += 0.004 * dir;
          spPos.setXYZ(i, Math.cos(sd.a) * sd.r, sd.baseY + Math.sin(s.time * 1.4 + sd.phase) * 0.12 + (breathMain - 0.5) * 0.14, Math.sin(sd.a) * sd.r);
        }
        spPos.needsUpdate = true;
      }
    }

    for (const rm of this.relicMeshes) {
      const g = rm.group || rm;
      if (rm.baseY !== undefined) {
        const bRelic = sampleBreath(s.time, rm.lag || 0);
        if (rm.rotSpeed) g.rotation.y += rm.rotSpeed * dir;
        g.position.y = rm.isAirborne ? rm.baseY + (bRelic - 0.5) * 0.12 : rm.baseY;
        if (rm.aura?.material) rm.aura.material.opacity = (0.18 + bRelic * 0.18) * mountainVis;
        rm.animTick?.(s.time);
      } else {
        g.rotation.y += 0.02;
      }
    }
    for (const v of this.visitorStones) {
      v.angle += 0.005;
      v.mesh.position.set(Math.cos(v.angle) * v.radius, v.y + Math.sin(s.time * 2 + v.angle) * 0.08, Math.sin(v.angle) * v.radius);
    }
    for (const pr of this.placedRelicItems) {
      const bRelic = sampleBreath(s.time, pr.lag);
      if (pr.rotSpeed) pr.group.rotation.y += pr.rotSpeed * dir;
      pr.group.position.y = pr.isAirborne ? pr.baseY + (bRelic - 0.5) * 0.14 : pr.baseY;
      pr.aura.material.opacity = ((pr.isAirborne ? 0.36 : 0.24) + bRelic * 0.28) * mountainVis;
      pr.animTick?.(s.time);
    }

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
      const { pts, mat, seeds } = this.synergyState.halo;
      const arr = pts.geometry.attributes.position.array;
      const basePeakY = (this.peakY || 1.7) + 0.14;
      for (let i = 0; i < seeds.length; i++) {
        const sd = seeds[i];
        const ang = sd.a + s.time * sd.sp * dir;
        const rad = sd.r + Math.sin(s.time * 0.8 + sd.ph) * 0.07;
        arr[i * 3] = Math.cos(ang) * rad;
        arr[i * 3 + 1] = basePeakY + sd.yOff + Math.sin(s.time * 1.15 + sd.ph) * 0.09 + (breathMain - 0.5) * 0.10;
        arr[i * 3 + 2] = Math.sin(ang) * rad;
      }
      pts.geometry.attributes.position.needsUpdate = true;
      mat.opacity = (0.48 + breathMain * 0.30) * mountainVis;
    }

    const isHomeNow = !s.expeditionTarget && !s.gazingTarget && !s.visitingTarget;
    const travelerPose = this.travelerAI?.update(dt, {
      mountainVis,
      isHome: isHomeNow,
      focusActive: Boolean(s.focusActive)
    }) || null;
    this.microWorld?.update({
      time: s.time, dir, mountainVis, effectiveWeather,
      soundscapePreset: s.soundscapePreset || 'wind',
      seasonHex: seasonA.leyHex, focusActive: Boolean(s.focusActive), breathMain, isHome: isHomeNow,
      externalPose: travelerPose
    });

    if (this.ageMossPoints) {
      this.ageMossPoints.visible = isHomeNow && this.ageLevel >= 1 && mountainVis > 0.05;
      if (this.ageMossPoints.visible) this.ageMossMat.opacity = (0.35 + Math.sin(s.time * 1.8) * 0.16) * mountainVis;
    }
    if (this.ageSunHalo) {
      this.ageSunHalo.visible = isHomeNow && this.ageLevel >= 2 && mountainVis > 0.05;
      if (this.ageSunHalo.visible) {
        const camLoc = this._tmpSunCam || (this._tmpSunCam = new THREE.Vector3());
        this.rootGroup.worldToLocal(camLoc.copy(this.camera.position));
        const lenXZ = Math.hypot(camLoc.x, camLoc.z);
        const dirX = lenXZ > 0.01 ? camLoc.x / lenXZ : 0;
        const dirZ = lenXZ > 0.01 ? camLoc.z / lenXZ : 1;
        this.ageSunHalo.position.set(-dirX * 2.25, (this.peakY || 1.65) * 0.72 + 0.32, -dirZ * 2.25);
        this.ageSunHalo.lookAt(this.camera.position);
        this.ageSunHaloUniforms.uTime.value = s.time * dir;
        this.ageSunHaloUniforms.uOpacity.value = (0.24 + breathMain * 0.10) * mountainVis;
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

    const wf = Math.max(0, Math.min(1, s.wormholeFlash || 0));
    if (this.bloomPass) {
      this.bloomPass.strength = (stylePreset.bloomStrength ?? 0.34) * (0.42 + 0.58 * mountainVis) + wf * 0.38;
    }
    this.renderer.toneMappingExposure = stylePreset.exposure ?? 1.12;

    this.starField.rotation.y += 0.00025 * dir;
    this._renderOutput();

    if (!this._firstFrameFired && this._biomeReady) {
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
    this.activeBiome?.dispose();
    this.sculptSystem?.dispose();
    this.builderSystem?.dispose();
    this.travelerAI?.dispose();
    this.vaultMount?.dispose();
    this.hexRange?.dispose();
    this.realStarfield?.dispose();
    this.assetVault?.clear();
    this.galaxyCosmos?.dispose();
    this.ritualVfx?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}

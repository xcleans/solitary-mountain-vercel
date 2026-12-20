import * as THREE from 'three';
import {
  ART_STYLE_PRESETS,
  buildErodedIsletGeometry,
  createEtherealMountainMaterial,
  createMountainEcosystem,
  createSharedEcologyUniforms,
  createStyleSkyDome,
  getStyleSeasonPalette
} from '../mountainEcology.js';
import { buildFloatingMountainGeometry } from '../mountainGeometry.js';
import {
  NATURAL_SEASONS,
  bakeTrailDistanceTexture,
  buildRealisticBranchingTrees,
  buildUniqueFloraSystem,
  createAAATerrainMaterial,
  deriveMountainBiome,
  getSharedPbrMaps,
  loadNaturalHdriEnv
} from '../naturalAAA.js';
import { mulberry32 } from '../seasons.js';
import { createSoftParticleTexture } from '../core/particleTextures.js';
import { TerrainField } from '../terrain/TerrainField.js';
import { VoidWaterfallFx } from '../terrain/VoidWaterfallFx.js';

const FORM_MAP = { stone: 0, crystal: 1, earth: 2, bronze: 3, gold: 4, silver: 5 };

// 原典浮山地貌插件（实现标准 IBiomeModule 契约，经 BiomeRegistry 动态 import() 懒加载）
export function createBiome() {
  return new MountainBiome();
}

export class MountainBiome {
  constructor() {
    this.id = 'mountain';
    this.scene = null;
    this.rootGroup = null;
    this.renderer = null;
    this.isMobile = false;

    this.shaderUniforms = createSharedEcologyUniforms();
    this.mountainMaterial = createEtherealMountainMaterial(this.shaderUniforms);
    this.styleSkyDome = createStyleSkyDome(this.shaderUniforms);

    this.mountainMesh = null;
    this.ecologySystem = null;
    this.floraGroup = null;
    this.aaaMountainMaterial = null;
    this.aaaTrees = null;
    this.aaaFlora = null;
    this._trailMapTex = null;
    this._activeField = null;
    this._activeBiome = null;
    this._naturalEnvMap = null;
    this._hdriLoading = false;

    this.isletGroup = null;
    this.islets = [];
    this.peakY = 1.95;
    this.peakPos = { x: 0, y: 1.95, z: 0 };
    this._lastSeed = 0;
    this.terrainField = null;
    this._basePositions = null;
    this._topMask = null;
    this.waterfallFx = null;
    this._particleTex = null;
  }

  mount({ scene, rootGroup, renderer, isMobile, seed, traits }) {
    this.scene = scene;
    this.rootGroup = rootGroup;
    this.renderer = renderer;
    this.isMobile = Boolean(isMobile);
    this._particleTex = createSoftParticleTexture();
    this.waterfallFx = new VoidWaterfallFx({ rootGroup: this.rootGroup, particleTex: this._particleTex });

    this.shaderUniforms.uMobile.value = this.isMobile ? 1.0 : 0.0;
    this.scene.add(this.styleSkyDome);
    this.rebuild(seed, traits);
  }

  sampleHeight(x, z, iterations = 4) {
    const base = this._activeField ? this._activeField.sampleSurfaceY(x, z, iterations) : 0;
    const delta = this.terrainField ? this.terrainField.sampleDelta(x, z) : 0;
    return base + delta;
  }

  getSculptTarget() {
    return { mesh: this.mountainMesh, terrainField: this.terrainField };
  }

  syncTerrainMesh() {
    if (!this.mountainMesh || !this.terrainField || !this._basePositions) return;
    this.terrainField.applyToFloatingGeometry(this.mountainMesh.geometry, this._basePositions, this._topMask);
    this.waterfallFx?.syncBreaches(this.terrainField.voidBreaches, 0x7be3f6);
  }

  applyBlueprint(blueprint) {
    if (!blueprint || typeof blueprint !== 'object') return;
    const nextSeed = Number(blueprint.seed || this._lastSeed || 0);
    const nextTraits = blueprint.terrain?.traits || null;
    if (nextSeed && nextSeed !== this._lastSeed) {
      this.rebuild(nextSeed, nextTraits);
    }
    if (this.terrainField) {
      const hData = blueprint.terrain?.heightDelta?.data;
      const sData = blueprint.terrain?.splatmap?.data;
      if (typeof hData === 'string' && hData.length > 0) this.terrainField.decodeHeightDeltaBase64(hData);
      if (typeof sData === 'string' && sData.length > 0) this.terrainField.decodeSplatmapBase64(sData);
      this.syncTerrainMesh();
    }
  }

  rebuild(seed, traits = null) {
    this._lastSeed = seed;
    this._disposeMountainMeshes();

    const { geo, peakY, peakPos, field } = buildFloatingMountainGeometry(seed, this.isMobile ? 'mobile' : 'high', traits);
    this._activeField = field;
    this.peakY = peakY;
    this.peakPos = peakPos || { x: 0, y: peakY, z: 0 };

    this._activeBiome = deriveMountainBiome(seed);
    this._trailMapTex = bakeTrailDistanceTexture(field.trail, this.isMobile);
    this.aaaMountainMaterial = createAAATerrainMaterial(this._trailMapTex, this._activeBiome, this.shaderUniforms, this.isMobile);

    this.mountainMesh = new THREE.Mesh(geo, this.mountainMaterial);
    this.mountainMesh.castShadow = !this.isMobile;
    this.mountainMesh.receiveShadow = !this.isMobile;
    this.rootGroup.add(this.mountainMesh);

    // 绑定可实时雕刻地形场（仅对山体上表面顶点启用雕刻权重，保护底部浮岩锥体结构）
    const posAttr = geo.attributes.position;
    this._basePositions = new Float32Array(posAttr.array);
    this._topMask = new Float32Array(posAttr.count);
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      this._topMask[i] = y > -0.15 ? Math.min(1, Math.max(0, (y + 0.15) / 0.45)) : 0;
    }
    this.terrainField?.dispose();
    this.terrainField = new TerrainField({
      grid: 64,
      worldRadius: 2.9,
      baseHeightFn: (x, z) => field.sampleSurfaceY(x, z, 3),
      waterLevel: 0.12,
      defaultChannel: 'moss'
    });
    this.waterfallFx?.syncBreaches([]);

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
        if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; }
      });
      this.ecologySystem.trailVisual?.group?.traverse((obj) => {
        if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; }
      });
    }
    this.floraGroup = this.ecologySystem.hitGroup;
    this.rootGroup.add(this.ecologySystem.group);

    this.aaaTrees = buildRealisticBranchingTrees(seed, field, field.trail, this._activeBiome, this.shaderUniforms, this.isMobile);
    this.aaaTrees.group.visible = false;
    this.rootGroup.add(this.aaaTrees.group);

    this.aaaFlora = buildUniqueFloraSystem(seed, field, field.trail, this._activeBiome, this.shaderUniforms, this.isMobile);
    this.rootGroup.add(this.aaaFlora.group);

    this._buildCompanionIslets(seed, traits);
  }

  _buildCompanionIslets(seed, traits) {
    if (this.isletGroup) {
      this.isletGroup.traverse((c) => { if (c.geometry) c.geometry.dispose(); });
      this.rootGroup.remove(this.isletGroup);
    }
    this.isletGroup = new THREE.Group();
    this.islets = [];
    const rand = mulberry32(seed + 77);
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

  update({
    state,
    seasonA,
    seasonB,
    effectiveWeather,
    tod,
    breathMain,
    dir,
    mountainVis,
    deepSpaceBlend,
    sunLight,
    hemiLight,
    gtaoPass,
    camera
  }) {
    const styleKey = state.artStyle && ART_STYLE_PRESETS[state.artStyle] ? state.artStyle : 'ethereal';
    const stylePreset = ART_STYLE_PRESETS[styleKey];
    const isCosmicSkyStyle = styleKey === 'ethereal' || styleKey === 'natural';
    const sp = getStyleSeasonPalette(styleKey, seasonA.id);
    const mountainFormIndex = FORM_MAP[state.mountainForm] ?? 0;

    // 雾效与背景色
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

    // 共享生态着色器 Uniform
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
    u.uFoldActive.value += ((state.foldActive ? 1 : 0) - u.uFoldActive.value) * 0.1;
    u.uTime.value = state.time;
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

    this.ecologySystem?.update({
      time: state.time,
      dir,
      mountainVis,
      stylePreset,
      flowerHex: sp.flower || seasonA.particleHex || 0x9bf6ff
    });

    hemiLight.color.setHex(isCosmicSkyStyle ? seasonA.ambientHex : 0xeaf4ff);
    sunLight.color.setHex(isCosmicSkyStyle ? tod.sunHex : 0xfff5e4);
    const weatherDim = effectiveWeather === 'rain' ? 0.78 : (effectiveWeather === 'fog' ? 0.84 : 1.0);
    sunLight.intensity = (isCosmicSkyStyle ? tod.sunInt : 2.15) * weatherDim * (0.95 + breathMain * 0.08);

    const isNaturalActive = styleKey === 'natural' && deepSpaceBlend < 0.72;
    const natSeason = NATURAL_SEASONS[seasonA.id] || NATURAL_SEASONS.summer;
    if (isNaturalActive) {
      if (!this._naturalEnvMap && !this._hdriLoading) {
        this._hdriLoading = true;
        loadNaturalHdriEnv(this.renderer, (env) => {
          this._naturalEnvMap = env;
        });
      }
      const isNight = state.timeOfDayOverride === 'night' || (state.timeOfDayOverride === 'auto' && (new Date().getHours() >= 20 || new Date().getHours() < 5));
      const isDuskOrDawn = state.timeOfDayOverride === 'dusk' || state.timeOfDayOverride === 'dawn';
      const envScale = isNight ? 0.42 : (isDuskOrDawn ? 0.65 : 0.88);
      this.scene.environment = this._naturalEnvMap || null;
      this.scene.environmentIntensity = (1 - deepSpaceBlend) * envScale * (mountainFormIndex >= 3 ? 1.25 : 1.0);

      if (this.mountainMesh && this.aaaMountainMaterial && this.mountainMesh.material !== this.aaaMountainMaterial) {
        this.mountainMesh.material = this.aaaMountainMaterial;
      }
      for (const isl of this.islets) {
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
      sunLight.castShadow = !this.isMobile && deepSpaceBlend < 0.45;
      if (gtaoPass) gtaoPass.enabled = !this.isMobile && deepSpaceBlend < 0.35;

      const azOff = this._activeBiome?.sunAzimuthOffset || 0;
      const ca = Math.cos(azOff), sa = Math.sin(azOff);
      const sunElev = isDuskOrDawn ? 2.6 : (isNight ? 5.2 : 4.6);
      sunLight.position.set(5.4 * ca - 4.0 * sa, sunElev, 5.4 * sa + 4.0 * ca);
      u.uSunDir?.value?.copy(sunLight.position).normalize();
      sunLight.color.setHex(tod.sunHex);
      sunLight.intensity = Math.max(1.35, tod.sunInt * 1.18) * weatherDim * (0.95 + breathMain * 0.06);
      hemiLight.color.setHex(isNight ? 0x6c8cc4 : (isDuskOrDawn ? 0xd9a896 : 0xb4d8f5));
      hemiLight.groundColor.setHex(isNight ? 0x162030 : 0x364730);
      hemiLight.intensity = isNight ? 0.56 : 0.72;
    } else {
      if (this.scene.environment) this.scene.environment = null;
      if (this.mountainMesh && this.mountainMesh.material !== this.mountainMaterial) {
        this.mountainMesh.material = this.mountainMaterial;
      }
      for (const isl of this.islets) {
        if (isl.mesh && isl.mesh.material !== this.mountainMaterial) {
          isl.mesh.material = this.mountainMaterial;
        }
      }
      if (this.aaaTrees) this.aaaTrees.group.visible = false;
      this.ecologySystem?.setStylizedTreesVisible?.(true);
      sunLight.castShadow = false;
      if (gtaoPass) gtaoPass.enabled = false;
    }

    if (this.aaaFlora) {
      this.aaaFlora.group.visible = mountainVis > 0.03;
      this.aaaFlora.applySeason(natSeason);
    }

    const windBoost = Math.max(0, Math.min(1, Number(state.windBoost || 0)));
    if (u.uWindStrength) {
      u.uWindStrength.value = 1.0 + windBoost * 2.8;
    }

    // 环绕伴屿呼吸轨道
    for (const isl of this.islets) {
      isl.angle += 0.0024 * isl.speed * dir;
      if (isl.spinBoost > 0.005) {
        isl.mesh.rotation.y += isl.spinBoost * 0.24;
        isl.spinBoost *= 0.94;
      } else {
        isl.mesh.rotation.y += 0.003 * dir;
      }
      const bob = Math.sin(state.time * 0.55 + isl.lag * 6.0) * 0.14;
      isl.mesh.position.set(Math.cos(isl.angle) * isl.orbitR, isl.baseY + bob, Math.sin(isl.angle) * isl.orbitR);
    }

    if (this.styleSkyDome && camera) {
      this.styleSkyDome.position.copy(camera.position);
    }
    this.waterfallFx?.update(state.time, mountainVis);

    return { styleKey, stylePreset, isCosmicSkyStyle, sp };
  }

  _disposeMountainMeshes() {
    if (this.mountainMesh) {
      this.mountainMesh.geometry?.dispose();
      this.rootGroup?.remove(this.mountainMesh);
      this.mountainMesh = null;
    }
    if (this.ecologySystem) {
      this.ecologySystem.dispose();
      this.rootGroup?.remove(this.ecologySystem.group);
      this.ecologySystem = null;
      this.floraGroup = null;
    }
    if (this.aaaTrees) {
      this.rootGroup?.remove(this.aaaTrees.group);
      this.aaaTrees.dispose();
      this.aaaTrees = null;
    }
    if (this.aaaFlora) {
      this.rootGroup?.remove(this.aaaFlora.group);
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
  }

  dispose() {
    this._disposeMountainMeshes();
    if (this.isletGroup) {
      this.isletGroup.traverse((c) => { if (c.geometry) c.geometry.dispose(); });
      this.rootGroup?.remove(this.isletGroup);
      this.isletGroup = null;
    }
    if (this.styleSkyDome) {
      this.scene?.remove(this.styleSkyDome);
      this.styleSkyDome.geometry?.dispose();
      this.styleSkyDome.material?.dispose();
    }
    this._naturalEnvMap?.dispose();
    this.mountainMaterial?.dispose();
    this.terrainField?.dispose();
    this.waterfallFx?.dispose();
    this._particleTex?.dispose();
  }
}

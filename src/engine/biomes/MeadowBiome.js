import * as THREE from 'three';
import { createSoftParticleTexture } from '../core/particleTextures.js';
import { disposeObject } from '../dispose.js';
import { mulberry32 } from '../seasons.js';
import { buildSculptableIslandGeometry } from '../terrain/floatingDiskGeometry.js';
import { TerrainField } from '../terrain/TerrainField.js';
import { createTriplanarSplatMaterial } from '../terrain/triplanarSplatMaterial.js';
import { VoidWaterfallFx } from '../terrain/VoidWaterfallFx.js';

// 风拂星原（MeadowBiome）：起伏日光草甸 + GPU Instancing 随风野花草浪 + 萤光花粉 + 全实时雕刻
export function createBiome() {
  return new MeadowBiome();
}

export class MeadowBiome {
  constructor() {
    this.id = 'meadow';
    this.scene = null;
    this.rootGroup = null;
    this.isMobile = false;
    this.group = new THREE.Group();
    this.terrainField = null;
    this.terrainMesh = null;
    this.terrainMat = null;
    this.grassInst = null;
    this.flowerInst = null;
    this.pollenPoints = null;
    this.waterfallFx = null;
    this.particleTex = null;
    this.peakY = 0.95;
    this.peakPos = { x: 0, y: 0.95, z: 0 };
    this._activeField = null;
  }

  mount({ scene, rootGroup, isMobile, seed }) {
    this.scene = scene;
    this.rootGroup = rootGroup;
    this.isMobile = Boolean(isMobile);
    this.particleTex = createSoftParticleTexture();
    this.rootGroup.add(this.group);
    this.waterfallFx = new VoidWaterfallFx({ rootGroup: this.group, particleTex: this.particleTex });
    this.rebuild(seed);
  }

  sampleHeight(x, z) {
    return this.terrainField ? this.terrainField.sampleHeight(x, z) : 0.3;
  }

  getSculptTarget() {
    return { mesh: this.terrainMesh, terrainField: this.terrainField };
  }

  syncTerrainMesh() {
    if (!this.terrainMesh || !this.terrainField) return;
    this.terrainField.applyToFloatingGeometry(this.terrainMesh.geometry, this._basePositions, this._topMask);
    this.waterfallFx?.syncBreaches(this.terrainField.voidBreaches, 0x7be3f6);
  }

  applyBlueprint(blueprint) {
    if (!blueprint || !this.terrainField) return;
    const hData = blueprint.terrain?.heightDelta?.data;
    const sData = blueprint.terrain?.splatmap?.data;
    if (typeof hData === 'string' && hData.length > 0) this.terrainField.decodeHeightDeltaBase64(hData);
    if (typeof sData === 'string' && sData.length > 0) this.terrainField.decodeSplatmapBase64(sData);
    this.syncTerrainMesh();
  }

  rebuild(seed = 202) {
    this._clearMeshes();
    const rand = mulberry32((Math.abs(Number(seed) || 202) * 619 + 31) >>> 0);
    const baseHeightFn = (x, z) => {
      const r = Math.hypot(x, z);
      const rolling = Math.sin(x * 1.45 + seed * 0.02) * Math.cos(z * 1.35) * 0.28
        + Math.exp(-Math.pow((r - 0.35) / 1.35, 2)) * 0.56;
      const rim = 1.0 - Math.pow(Math.min(1, r / 2.65), 3.6);
      return rolling * rim + 0.12;
    };

    this.terrainField = new TerrainField({ grid: 64, worldRadius: 2.85, baseHeightFn, waterLevel: 0.05, defaultChannel: 'moss' });
    const { geo, basePositions, topMask } = buildSculptableIslandGeometry({
      radius: 2.62, radialSegs: this.isMobile ? 22 : 28, ringSegs: this.isMobile ? 44 : 56,
      baseHeightFn, undersideDepth: 2.25, seed
    });
    this._basePositions = basePositions;
    this._topMask = topMask;

    this.terrainMat = createTriplanarSplatMaterial({
      terrainField: this.terrainField,
      palette: { rock: 0x62706b, cliff: 0x323d3b, moss: 0x4fb35e, snow: 0xf0f9ff, sand: 0xe9d3a3, waterBed: 0x1c758a }
    });
    this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    this.terrainMesh.receiveShadow = !this.isMobile;
    this.group.add(this.terrainMesh);

    this.peakY = Math.max(0.7, baseHeightFn(0, 0));
    this.peakPos = { x: 0, y: this.peakY, z: 0 };
    this._activeField = { sampleSurfaceY: (x, z) => this.sampleHeight(x, z) };

    // GPU Instanced 随风野花草束（1 Draw Call）
    const grassCount = this.isMobile ? 260 : 520;
    const bladeGeo = new THREE.ConeGeometry(0.026, 0.16, 3);
    bladeGeo.translate(0, 0.08, 0);
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x6ee777, roughness: 0.72 });
    this.grassInst = new THREE.InstancedMesh(bladeGeo, bladeMat, grassCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < grassCount; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * 2.15;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      dummy.position.set(x, baseHeightFn(x, z) - 0.01, z);
      dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
      dummy.scale.setScalar(0.7 + rand() * 0.8);
      dummy.updateMatrix();
      this.grassInst.setMatrixAt(i, dummy.matrix);
    }
    this.group.add(this.grassInst);

    const flowerCount = this.isMobile ? 55 : 110;
    const flowerGeo = new THREE.IcosahedronGeometry(0.028, 0);
    const flowerMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    this.flowerInst = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerCount);
    for (let i = 0; i < flowerCount; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * 2.05;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      dummy.position.set(x, baseHeightFn(x, z) + 0.12, z);
      dummy.rotation.set(0, rand() * Math.PI, 0);
      dummy.scale.setScalar(0.75 + rand() * 0.65);
      dummy.updateMatrix();
      this.flowerInst.setMatrixAt(i, dummy.matrix);
    }
    this.group.add(this.flowerInst);

    // 暖金浮游花粉
    const pCnt = 48;
    const pArr = new Float32Array(pCnt * 3);
    for (let i = 0; i < pCnt; i++) {
      const a = rand() * Math.PI * 2;
      const r = rand() * 2.4;
      pArr[i * 3] = Math.cos(a) * r;
      pArr[i * 3 + 1] = 0.35 + rand() * 1.4;
      pArr[i * 3 + 2] = Math.sin(a) * r;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    this.pollenMat = new THREE.PointsMaterial({ color: 0xfde68a, size: 0.11, map: this.particleTex, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending });
    this.pollenPoints = new THREE.Points(pGeo, this.pollenMat);
    this.group.add(this.pollenPoints);
  }

  update({ state, tod, breathMain, mountainVis, deepSpaceBlend, sunLight, hemiLight, gtaoPass }) {
    if (gtaoPass) gtaoPass.enabled = false;
    if (this.scene) {
      this.scene.fog.density += (0.006 * (1 - deepSpaceBlend * 0.95) - this.scene.fog.density) * 0.06;
      this.scene.fog.color.set(deepSpaceBlend > 0.5 ? '#040710' : tod.skyMid);
    }
    if (this.terrainMat?.userData?.triplanarUniforms) {
      this.terrainMat.userData.triplanarUniforms.uTime.value = state.time;
      this.terrainMat.userData.triplanarUniforms.uMountainVis.value = mountainVis;
    }
    if (this.pollenPoints) {
      this.pollenPoints.rotation.y = state.time * 0.08;
      this.pollenMat.opacity = (0.45 + breathMain * 0.32) * mountainVis;
    }
    this.waterfallFx?.update(state.time, mountainVis);
    hemiLight.color.setHex(0xd4f4dd);
    sunLight.color.setHex(tod.sunHex);
    sunLight.intensity = Math.max(1.5, tod.sunInt * 1.15);
    return { styleKey: 'ethereal', stylePreset: { bloomStrength: 0.28, exposure: 1.12 }, isCosmicSkyStyle: true };
  }

  _clearMeshes() {
    for (const obj of [this.terrainMesh, this.grassInst, this.flowerInst, this.pollenPoints]) {
      if (obj) { disposeObject(obj); this.group.remove(obj); }
    }
    this.terrainMesh = this.grassInst = this.flowerInst = this.pollenPoints = null;
    this.terrainField?.dispose();
    this.terrainField = null;
  }

  dispose() {
    this._clearMeshes();
    this.waterfallFx?.dispose();
    this.particleTex?.dispose();
    this.rootGroup?.remove(this.group);
  }
}

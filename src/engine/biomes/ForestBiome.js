import * as THREE from 'three';
import { createSoftParticleTexture } from '../core/particleTextures.js';
import { disposeObject } from '../dispose.js';
import { mulberry32 } from '../seasons.js';
import { buildSculptableIslandGeometry } from '../terrain/floatingDiskGeometry.js';
import { TerrainField } from '../terrain/TerrainField.js';
import { createTriplanarSplatMaterial } from '../terrain/triplanarSplatMaterial.js';
import { VoidWaterfallFx } from '../terrain/VoidWaterfallFx.js';

// 幽荧秘林（ForestBiome）：多层 GPU Instancing 冷杉松林 + 碧苔幽径 + 漫天流萤 + 全实时雕刻
export function createBiome() {
  return new ForestBiome();
}

export class ForestBiome {
  constructor() {
    this.id = 'forest';
    this.scene = null;
    this.rootGroup = null;
    this.isMobile = false;
    this.group = new THREE.Group();
    this.terrainField = null;
    this.terrainMesh = null;
    this.terrainMat = null;
    this.trunkInst = null;
    this.canopyLowInst = null;
    this.canopyHighInst = null;
    this.fireflies = null;
    this.waterfallFx = null;
    this.particleTex = null;
    this.peakY = 1.12;
    this.peakPos = { x: 0, y: 1.12, z: 0 };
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
    return this.terrainField ? this.terrainField.sampleHeight(x, z) : 0.35;
  }

  getSculptTarget() {
    return { mesh: this.terrainMesh, terrainField: this.terrainField };
  }

  syncTerrainMesh() {
    if (!this.terrainMesh || !this.terrainField) return;
    this.terrainField.applyToFloatingGeometry(this.terrainMesh.geometry, this._basePositions, this._topMask);
    this.waterfallFx?.syncBreaches(this.terrainField.voidBreaches, 0x34d399);
  }

  applyBlueprint(blueprint) {
    if (!blueprint || !this.terrainField) return;
    const hData = blueprint.terrain?.heightDelta?.data;
    const sData = blueprint.terrain?.splatmap?.data;
    if (typeof hData === 'string' && hData.length > 0) this.terrainField.decodeHeightDeltaBase64(hData);
    if (typeof sData === 'string' && sData.length > 0) this.terrainField.decodeSplatmapBase64(sData);
    this.syncTerrainMesh();
  }

  rebuild(seed = 404) {
    this._clearMeshes();
    const rand = mulberry32((Math.abs(Number(seed) || 404) * 547 + 43) >>> 0);
    const baseHeightFn = (x, z) => {
      const r = Math.hypot(x, z);
      const mound = Math.exp(-Math.pow(r / 1.55, 2)) * 0.85
        + Math.sin(x * 2.0 + seed * 0.03) * Math.cos(z * 1.9) * 0.18;
      const rim = 1.0 - Math.pow(Math.min(1, r / 2.65), 3.4);
      return mound * rim + 0.14;
    };

    this.terrainField = new TerrainField({ grid: 64, worldRadius: 2.85, baseHeightFn, waterLevel: 0.06, defaultChannel: 'moss' });
    const { geo, basePositions, topMask } = buildSculptableIslandGeometry({
      radius: 2.62, radialSegs: this.isMobile ? 22 : 28, ringSegs: this.isMobile ? 44 : 56,
      baseHeightFn, undersideDepth: 2.4, seed
    });
    this._basePositions = basePositions;
    this._topMask = topMask;

    this.terrainMat = createTriplanarSplatMaterial({
      terrainField: this.terrainField,
      palette: { rock: 0x3c4d49, cliff: 0x1e2c2a, moss: 0x1e6b4a, snow: 0xe6f7ff, sand: 0xd4be94, waterBed: 0x104c5c }
    });
    this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    this.group.add(this.terrainMesh);

    this.peakY = Math.max(0.85, baseHeightFn(0, 0));
    this.peakPos = { x: 0, y: this.peakY, z: 0 };
    this._activeField = { sampleSurfaceY: (x, z) => this.sampleHeight(x, z) };

    // GPU Instancing 秘境松杉群（3 Draw Calls 支撑 85 棵层次感巨树）
    const treeCount = this.isMobile ? 46 : 85;
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3424, roughness: 0.9 });
    const lowMat = new THREE.MeshStandardMaterial({ color: 0x155e43, roughness: 0.72 });
    const highMat = new THREE.MeshStandardMaterial({ color: 0x228b5d, roughness: 0.66 });

    this.trunkInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.018, 0.032, 0.24, 6), trunkMat, treeCount);
    this.canopyLowInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.16, 0.34, 7), lowMat, treeCount);
    this.canopyHighInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.11, 0.28, 7), highMat, treeCount);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < treeCount; i++) {
      const a = rand() * Math.PI * 2;
      const r = 0.26 + Math.sqrt(rand()) * 1.92;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = baseHeightFn(x, z);
      const sc = 0.72 + rand() * 0.78;

      dummy.position.set(x, y + 0.11 * sc, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      this.trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, y + 0.32 * sc, z);
      dummy.updateMatrix();
      this.canopyLowInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, y + 0.50 * sc, z);
      dummy.updateMatrix();
      this.canopyHighInst.setMatrixAt(i, dummy.matrix);
    }
    this.group.add(this.trunkInst, this.canopyLowInst, this.canopyHighInst);

    // 幽林漫天流萤
    const fCnt = this.isMobile ? 48 : 96;
    const fPos = new Float32Array(fCnt * 3);
    this._fireflySeeds = [];
    for (let i = 0; i < fCnt; i++) {
      const a = rand() * Math.PI * 2;
      const r = 0.3 + rand() * 2.1;
      const y = 0.4 + rand() * 1.45;
      fPos[i * 3] = Math.cos(a) * r;
      fPos[i * 3 + 1] = y;
      fPos[i * 3 + 2] = Math.sin(a) * r;
      this._fireflySeeds.push({ a, r, y, sp: 0.2 + rand() * 0.35, ph: rand() * Math.PI * 2 });
    }
    const fGeo = new THREE.BufferGeometry();
    fGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
    this.fireflyMat = new THREE.PointsMaterial({ color: 0xa3e635, size: 0.14, map: this.particleTex, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
    this.fireflies = new THREE.Points(fGeo, this.fireflyMat);
    this.group.add(this.fireflies);
  }

  update({ state, tod, breathMain, mountainVis, deepSpaceBlend, sunLight, hemiLight, gtaoPass }) {
    if (gtaoPass) gtaoPass.enabled = false;
    if (this.scene) {
      this.scene.fog.density += (0.0085 * (1 - deepSpaceBlend * 0.95) - this.scene.fog.density) * 0.06;
      this.scene.fog.color.set(deepSpaceBlend > 0.5 ? '#040710' : tod.skyMid);
    }
    if (this.terrainMat?.userData?.triplanarUniforms) {
      this.terrainMat.userData.triplanarUniforms.uTime.value = state.time;
      this.terrainMat.userData.triplanarUniforms.uMountainVis.value = mountainVis;
    }
    if (this.fireflies) {
      const arr = this.fireflies.geometry.attributes.position.array;
      for (let i = 0; i < this._fireflySeeds.length; i++) {
        const s = this._fireflySeeds[i];
        const ang = s.a + state.time * s.sp * 0.35;
        arr[i * 3] = Math.cos(ang) * s.r;
        arr[i * 3 + 1] = s.y + Math.sin(state.time * 1.9 + s.ph) * 0.14;
        arr[i * 3 + 2] = Math.sin(ang) * s.r;
      }
      this.fireflies.geometry.attributes.position.needsUpdate = true;
      this.fireflyMat.opacity = (0.5 + Math.sin(state.time * 2.4) * 0.32) * mountainVis;
    }
    this.waterfallFx?.update(state.time, mountainVis);
    hemiLight.color.setHex(0x8be4c1);
    sunLight.color.setHex(tod.sunHex);
    sunLight.intensity = Math.max(1.35, tod.sunInt * 1.05) * (0.95 + breathMain * 0.08);
    return { styleKey: 'ethereal', stylePreset: { bloomStrength: 0.38, exposure: 1.08 }, isCosmicSkyStyle: true };
  }

  _clearMeshes() {
    for (const obj of [this.terrainMesh, this.trunkInst, this.canopyLowInst, this.canopyHighInst, this.fireflies]) {
      if (obj) { disposeObject(obj); this.group.remove(obj); }
    }
    this.terrainMesh = this.trunkInst = this.canopyLowInst = this.canopyHighInst = this.fireflies = null;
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

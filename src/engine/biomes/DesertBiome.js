import * as THREE from 'three';
import { createSoftParticleTexture } from '../core/particleTextures.js';
import { disposeObject } from '../dispose.js';
import { mulberry32 } from '../seasons.js';
import { buildSculptableIslandGeometry } from '../terrain/floatingDiskGeometry.js';
import { TerrainField } from '../terrain/TerrainField.js';
import { createTriplanarSplatMaterial } from '../terrain/triplanarSplatMaterial.js';
import { VoidWaterfallFx } from '../terrain/VoidWaterfallFx.js';

// 琥珀沙海（DesertBiome）：风蚀弯月沙丘 + 晶粒闪烁 Triplanar 沙地 + 星夜绿洲水池 + 砂岩方尖碑
export function createBiome() {
  return new DesertBiome();
}

export class DesertBiome {
  constructor() {
    this.id = 'desert';
    this.scene = null;
    this.rootGroup = null;
    this.isMobile = false;
    this.group = new THREE.Group();
    this.terrainField = null;
    this.terrainMesh = null;
    this.terrainMat = null;
    this.oasisMesh = null;
    this.propsGroup = null;
    this.sandWisps = null;
    this.waterfallFx = null;
    this.particleTex = null;
    this.peakY = 1.05;
    this.peakPos = { x: 0, y: 1.05, z: 0 };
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
    return this.terrainField ? this.terrainField.sampleHeight(x, z) : 0.25;
  }

  getSculptTarget() {
    return { mesh: this.terrainMesh, terrainField: this.terrainField };
  }

  syncTerrainMesh() {
    if (!this.terrainMesh || !this.terrainField) return;
    this.terrainField.applyToFloatingGeometry(this.terrainMesh.geometry, this._basePositions, this._topMask);
    this.waterfallFx?.syncBreaches(this.terrainField.voidBreaches, 0xf6c453);
  }

  applyBlueprint(blueprint) {
    if (!blueprint || !this.terrainField) return;
    const hData = blueprint.terrain?.heightDelta?.data;
    const sData = blueprint.terrain?.splatmap?.data;
    if (typeof hData === 'string' && hData.length > 0) this.terrainField.decodeHeightDeltaBase64(hData);
    if (typeof sData === 'string' && sData.length > 0) this.terrainField.decodeSplatmapBase64(sData);
    this.syncTerrainMesh();
  }

  rebuild(seed = 303) {
    this._clearMeshes();
    const rand = mulberry32((Math.abs(Number(seed) || 303) * 829 + 19) >>> 0);
    const duneDir = rand() * Math.PI * 2;
    const cd = Math.cos(duneDir);
    const sd = Math.sin(duneDir);

    const baseHeightFn = (x, z) => {
      const r = Math.hypot(x, z);
      const along = x * cd + z * sd;
      const cross = -x * sd + z * cd;
      // 弯月沙丘锐脊 + 中央静谧绿洲浅洼
      const dune = (1.0 - Math.abs(Math.sin(along * 1.65 + Math.sin(cross * 1.1) * 0.6))) * 0.65;
      const oasisDip = Math.exp(-Math.pow((x - 0.55) / 0.62, 2) - Math.pow((z + 0.35) / 0.62, 2)) * 0.58;
      const rim = 1.0 - Math.pow(Math.min(1, r / 2.65), 3.4);
      return (dune + 0.25 - oasisDip) * rim + 0.06;
    };

    this.terrainField = new TerrainField({ grid: 64, worldRadius: 2.85, baseHeightFn, waterLevel: 0.14, defaultChannel: 'sand' });
    for (let iz = 0; iz < 64; iz++) {
      for (let ix = 0; ix < 64; ix++) {
        const { x, z } = this.terrainField.gridToWorld(ix, iz);
        if (Math.hypot(x - 0.55, z + 0.35) < 0.55) {
          this.terrainField._blendSplatCell(iz * 64 + ix, 'water', 0.85);
        }
      }
    }
    this.terrainField.splatTexture.needsUpdate = true;

    const { geo, basePositions, topMask } = buildSculptableIslandGeometry({
      radius: 2.62, radialSegs: this.isMobile ? 22 : 28, ringSegs: this.isMobile ? 44 : 56,
      baseHeightFn, undersideDepth: 2.35, seed
    });
    this._basePositions = basePositions;
    this._topMask = topMask;

    this.terrainMat = createTriplanarSplatMaterial({
      terrainField: this.terrainField,
      palette: { rock: 0x8a5a3b, cliff: 0x4a2f22, moss: 0x3a8b5c, snow: 0xf6f8ff, sand: 0xe8b976, waterBed: 0x166c7a, sparkle: 0.95 },
      roughness: 0.82
    });
    this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    this.group.add(this.terrainMesh);

    this.peakY = Math.max(0.75, baseHeightFn(-0.4, 0.2));
    this.peakPos = { x: -0.4, y: this.peakY, z: 0.2 };
    this._activeField = { sampleSurfaceY: (x, z) => this.sampleHeight(x, z) };

    // 星夜绿洲镜面水池
    const oasisGeo = new THREE.CircleGeometry(0.56, 32);
    oasisGeo.rotateX(-Math.PI / 2);
    const oasisMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee, roughness: 0.12, metalness: 0.45, transparent: true, opacity: 0.86, emissive: 0x0e7490, emissiveIntensity: 0.35
    });
    this.oasisMesh = new THREE.Mesh(oasisGeo, oasisMat);
    this.oasisMesh.position.set(0.55, 0.16, -0.35);
    this.group.add(this.oasisMesh);

    // 远古砂岩方尖碑与拱门
    this.propsGroup = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xc98c54, roughness: 0.84, metalness: 0.08 });
    const runeMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
    for (let i = 0; i < 4; i++) {
      const a = i * 1.55 + rand() * 0.4;
      const r = 0.85 + rand() * 0.85;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = baseHeightFn(x, z);
      const h = 0.34 + rand() * 0.36;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.065, h, 4), stoneMat);
      pillar.position.set(x, y + h * 0.45, z);
      pillar.rotation.set((rand() - 0.5) * 0.18, rand() * Math.PI, (rand() - 0.5) * 0.18);
      const rune = new THREE.Mesh(new THREE.OctahedronGeometry(0.026, 0), runeMat);
      rune.position.set(x, y + h * 0.96, z);
      this.propsGroup.add(pillar, rune);
    }
    this.group.add(this.propsGroup);

    // 流动琥珀沙尘微粒
    const wCnt = 64;
    const wPos = new Float32Array(wCnt * 3);
    for (let i = 0; i < wCnt; i++) {
      const a = rand() * Math.PI * 2;
      const r = rand() * 2.5;
      wPos[i * 3] = Math.cos(a) * r;
      wPos[i * 3 + 1] = 0.25 + rand() * 1.1;
      wPos[i * 3 + 2] = Math.sin(a) * r;
    }
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
    this.wispMat = new THREE.PointsMaterial({ color: 0xf6c453, size: 0.1, map: this.particleTex, transparent: true, opacity: 0.62, depthWrite: false, blending: THREE.AdditiveBlending });
    this.sandWisps = new THREE.Points(wGeo, this.wispMat);
    this.group.add(this.sandWisps);
  }

  update({ state, tod, breathMain, mountainVis, deepSpaceBlend, sunLight, hemiLight, gtaoPass }) {
    if (gtaoPass) gtaoPass.enabled = false;
    if (this.scene) {
      this.scene.fog.density += (0.007 * (1 - deepSpaceBlend * 0.95) - this.scene.fog.density) * 0.06;
      this.scene.fog.color.set(deepSpaceBlend > 0.5 ? '#040710' : tod.skyMid);
    }
    if (this.terrainMat?.userData?.triplanarUniforms) {
      this.terrainMat.userData.triplanarUniforms.uTime.value = state.time;
      this.terrainMat.userData.triplanarUniforms.uMountainVis.value = mountainVis;
    }
    if (this.sandWisps) {
      this.sandWisps.rotation.y = state.time * 0.14;
      this.wispMat.opacity = (0.38 + breathMain * 0.3) * mountainVis;
    }
    this.waterfallFx?.update(state.time, mountainVis);
    hemiLight.color.setHex(0xffe0b2);
    sunLight.color.setHex(0xffd28a);
    sunLight.intensity = Math.max(1.6, tod.sunInt * 1.2);
    return { styleKey: 'ethereal', stylePreset: { bloomStrength: 0.34, exposure: 1.15 }, isCosmicSkyStyle: true };
  }

  _clearMeshes() {
    for (const obj of [this.terrainMesh, this.oasisMesh, this.propsGroup, this.sandWisps]) {
      if (obj) { disposeObject(obj); this.group.remove(obj); }
    }
    this.terrainMesh = this.oasisMesh = this.propsGroup = this.sandWisps = null;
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

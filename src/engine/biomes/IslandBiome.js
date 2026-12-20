import * as THREE from 'three';
import { disposeObject } from '../dispose.js';
import { createSoftParticleTexture } from '../core/particleTextures.js';
import { mulberry32 } from '../seasons.js';
import { buildSculptableIslandGeometry } from '../terrain/floatingDiskGeometry.js';
import { TerrainField } from '../terrain/TerrainField.js';
import { createTriplanarSplatMaterial } from '../terrain/triplanarSplatMaterial.js';
import { VoidWaterfallFx } from '../terrain/VoidWaterfallFx.js';

// 潮汐星屿地貌插件（IslandBiome）：果冻海 Shader + 蓝眼泪荧光沙滩 + 虚空瀑布 + 实时可雕刻珊瑚浮岛
export function createBiome() {
  return new IslandBiome();
}

export class IslandBiome {
  constructor() {
    this.id = 'island';
    this.scene = null;
    this.rootGroup = null;
    this.renderer = null;
    this.isMobile = false;

    this.group = new THREE.Group();
    this.group.name = 'IslandBiomeRoot';
    this.terrainField = null;
    this.terrainMesh = null;
    this.terrainMat = null;
    this._basePositions = null;
    this._topMask = null;

    this.seaMesh = null;
    this.seaUniforms = null;
    this.blueTearsPoints = null;
    this.blueTearsMat = null;
    this.blueTearsSeeds = [];
    this.propsGroup = null;
    this.waterfallFx = null;
    this.particleTex = null;

    this.peakY = 1.15;
    this.peakPos = { x: 0, y: 1.15, z: 0 };
    this.floraGroup = null;
    this.isletGroup = null;
    this.islets = [];
    this._activeField = null;
    this._lastSeed = 0;
  }

  mount({ scene, rootGroup, renderer, isMobile, seed, traits }) {
    this.scene = scene;
    this.rootGroup = rootGroup;
    this.renderer = renderer;
    this.isMobile = Boolean(isMobile);
    this.particleTex = createSoftParticleTexture();
    this.rootGroup.add(this.group);
    this.waterfallFx = new VoidWaterfallFx({ rootGroup: this.group, particleTex: this.particleTex });
    this.rebuild(seed, traits);
  }

  sampleHeight(x, z) {
    return this.terrainField ? this.terrainField.sampleHeight(x, z) : 0.2;
  }

  getSculptTarget() {
    return { mesh: this.terrainMesh, terrainField: this.terrainField };
  }

  syncTerrainMesh() {
    if (!this.terrainMesh || !this.terrainField) return;
    this.terrainField.applyToFloatingGeometry(this.terrainMesh.geometry, this._basePositions, this._topMask);
    // 保留 2 处原生潮汐泻湖豁口 + 动态合并玩家凿穿的虚空瀑布
    const allBreaches = [...this._nativeBreaches, ...this.terrainField.voidBreaches].slice(0, 4);
    this.waterfallFx?.syncBreaches(allBreaches, 0x38bdf8);
  }

  applyBlueprint(blueprint) {
    if (!blueprint || typeof blueprint !== 'object' || !this.terrainField) return;
    const hData = blueprint.terrain?.heightDelta?.data;
    const sData = blueprint.terrain?.splatmap?.data;
    if (typeof hData === 'string' && hData.length > 0) this.terrainField.decodeHeightDeltaBase64(hData);
    if (typeof sData === 'string' && sData.length > 0) this.terrainField.decodeSplatmapBase64(sData);
    this.syncTerrainMesh();
  }

  rebuild(seed = 101) {
    this._lastSeed = seed;
    this._clearMeshes();

    const rand = mulberry32((Math.abs(Number(seed) || 101) * 733 + 17) >>> 0);
    const waterLevel = 0.08;
    const lagoonAngle = rand() * Math.PI * 2;

    const baseHeightFn = (x, z) => {
      const r = Math.hypot(x, z);
      const a = Math.atan2(z, x);
      // 弯月环礁造型：一侧温柔白沙滩 + 中央碧绿礁丘 + 一侧浅湾果冻海泻湖
      const crescent = Math.cos(a - lagoonAngle);
      const mainHump = Math.exp(-Math.pow((r - 0.55) / 1.12, 2)) * (0.72 + 0.34 * Math.max(0, -crescent));
      const lagoonDip = Math.exp(-Math.pow((r - 1.05) / 0.82, 2)) * Math.max(0, crescent) * 0.62;
      const rimFalloff = 1.0 - Math.pow(Math.min(1, r / 2.65), 3.4);
      const ripple = Math.sin(x * 2.4 + seed * 0.01) * Math.cos(z * 2.1) * 0.08;
      return (mainHump - lagoonDip + ripple) * rimFalloff + 0.05 - Math.max(0, r - 2.15) * 0.36;
    };

    this.terrainField = new TerrainField({
      grid: 64,
      worldRadius: 2.85,
      baseHeightFn,
      waterLevel,
      defaultChannel: 'sand'
    });

    // 预铺默认沙滩/礁丘绿苔/泻湖水床 Splatmap
    for (let iz = 0; iz < 64; iz++) {
      for (let ix = 0; ix < 64; ix++) {
        const { x, z } = this.terrainField.gridToWorld(ix, iz);
        const h = baseHeightFn(x, z);
        const idx = iz * 64 + ix;
        if (h < waterLevel + 0.04) {
          this.terrainField._blendSplatCell(idx, 'water', 0.92);
        } else if (h > 0.42) {
          this.terrainField._blendSplatCell(idx, 'moss', 0.88);
        } else {
          this.terrainField._blendSplatCell(idx, 'sand', 0.92);
        }
      }
    }
    this.terrainField.splatTexture.needsUpdate = true;

    const { geo, basePositions, topMask } = buildSculptableIslandGeometry({
      radius: 2.62,
      radialSegs: this.isMobile ? 22 : 30,
      ringSegs: this.isMobile ? 44 : 60,
      baseHeightFn,
      undersideDepth: 2.15,
      seed
    });
    this._basePositions = basePositions;
    this._topMask = topMask;

    this.terrainMat = createTriplanarSplatMaterial({
      terrainField: this.terrainField,
      palette: {
        rock: 0x5c6878,
        cliff: 0x263547,
        moss: 0x2f9e66,
        snow: 0xe6f7ff,
        sand: 0xf4dfb6,
        waterBed: 0x0d7a8a,
        sparkle: 0.45,
        biolum: 0.95
      },
      roughness: 0.78,
      metalness: 0.06
    });

    this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    this.terrainMesh.castShadow = !this.isMobile;
    this.terrainMesh.receiveShadow = !this.isMobile;
    this.group.add(this.terrainMesh);

    // 采样最高点供蒲公英与微缩小旅人落脚
    this.peakY = Math.max(0.75, baseHeightFn(-Math.cos(lagoonAngle) * 0.55, -Math.sin(lagoonAngle) * 0.55));
    this.peakPos = { x: -Math.cos(lagoonAngle) * 0.45, y: this.peakY, z: -Math.sin(lagoonAngle) * 0.45 };
    this._activeField = { sampleSurfaceY: (x, z) => this.sampleHeight(x, z) };

    // 1) 果冻海 Shader 水面（半透明松石绿吸收 + 菲涅耳天光反射 + 岸边白沫 + 浪花微光）
    this.seaUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0.9 },
      uDeepCol: { value: new THREE.Color(0x064e6b) },
      uShallowCol: { value: new THREE.Color(0x2dd4bf) },
      uBiolum: { value: 0.85 }
    };
    const seaGeo = new THREE.CircleGeometry(2.44, this.isMobile ? 44 : 64);
    seaGeo.rotateX(-Math.PI / 2);
    const seaMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this.seaUniforms,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float r = length(p.xz);
          float wave = sin(p.x * 4.2 + uTime * 2.1) * cos(p.z * 3.8 - uTime * 1.7) * 0.024
                     + sin(r * 7.5 - uTime * 3.0) * 0.012;
          p.y += wave;
          vPos = p;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uDeepCol;
        uniform vec3 uShallowCol;
        uniform float uBiolum;
        varying vec3 vPos;
        varying vec2 vUv;
        void main() {
          float r = length(vPos.xz) / 2.44;
          if (r > 1.0) discard;
          float caustic = sin(vPos.x * 9.0 + uTime * 2.4) * sin(vPos.z * 9.0 - uTime * 2.1) * 0.5 + 0.5;
          float rim = smoothstep(0.76, 0.98, r);
          vec3 col = mix(uShallowCol, uDeepCol, smoothstep(0.15, 0.92, r));
          col += vec3(0.45, 0.96, 1.0) * pow(caustic, 3.0) * 0.34;
          // 岸边与外缘白沫 + 蓝眼泪夜光微脉动
          float foam = smoothstep(0.84, 0.98, r) * (0.55 + 0.45 * sin(atan(vPos.z, vPos.x) * 14.0 + uTime * 3.2));
          col = mix(col, vec3(0.88, 0.98, 1.0), foam * 0.65);
          col += vec3(0.10, 0.85, 1.0) * rim * uBiolum * (0.35 + 0.3 * sin(uTime * 2.8 + vPos.x * 4.0));
          float alpha = (0.72 + rim * 0.16) * (1.0 - smoothstep(0.95, 1.0, r)) * uOpacity;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    this.seaMesh = new THREE.Mesh(seaGeo, seaMat);
    this.seaMesh.position.y = waterLevel;
    this.group.add(this.seaMesh);

    // 2) 蓝眼泪荧光沙滩粒子带（沿潮汐岸线闪烁漂浮）
    const tearCount = this.isMobile ? 55 : 110;
    const tPos = new Float32Array(tearCount * 3);
    this.blueTearsSeeds = [];
    for (let i = 0; i < tearCount; i++) {
      const a = rand() * Math.PI * 2;
      const r = 1.05 + rand() * 1.28;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = Math.max(waterLevel + 0.02, baseHeightFn(x, z) + 0.03);
      tPos[i * 3] = x;
      tPos[i * 3 + 1] = y;
      tPos[i * 3 + 2] = z;
      this.blueTearsSeeds.push({ x, y, z, phase: rand() * Math.PI * 2, speed: 1.5 + rand() * 2.4 });
    }
    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3));
    this.blueTearsMat = new THREE.PointsMaterial({
      color: 0x22d3ee,
      size: 0.14,
      map: this.particleTex,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.blueTearsPoints = new THREE.Points(tGeo, this.blueTearsMat);
    this.group.add(this.blueTearsPoints);

    // 3) 热带星屿海岸椰林与发光海螺灯塔点缀
    this._buildCoastalProps(rand, baseHeightFn, waterLevel);

    // 4) 原生 2 处泻湖溢流虚空瀑布
    this._nativeBreaches = [
      { angle: lagoonAngle, r: 2.32, y: waterLevel },
      { angle: lagoonAngle + 0.82, r: 2.28, y: waterLevel }
    ];
    this.waterfallFx?.syncBreaches(this._nativeBreaches, 0x38bdf8);
  }

  _buildCoastalProps(rand, baseHeightFn, waterLevel) {
    this.propsGroup = new THREE.Group();
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7c5c3e, roughness: 0.85 });
    const frondMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.65, side: THREE.DoubleSide });
    const coralMat = new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.5, emissive: 0x9d174d, emissiveIntensity: 0.3 });

    for (let i = 0; i < 8; i++) {
      const a = rand() * Math.PI * 2;
      const r = 0.45 + rand() * 1.15;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = baseHeightFn(x, z);
      if (y < waterLevel + 0.12) continue;

      const palm = new THREE.Group();
      palm.position.set(x, y, z);
      const h = 0.42 + rand() * 0.28;
      const lean = 0.16 + rand() * 0.14;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.036, h, 7), trunkMat);
      trunk.position.set(lean * 0.35, h * 0.5, 0);
      trunk.rotation.z = -lean;
      palm.add(trunk);

      const crown = new THREE.Group();
      crown.position.set(lean * 0.72, h * 0.96, 0);
      for (let f = 0; f < 5; f++) {
        const fa = (f / 5) * Math.PI * 2;
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.28, 4), frondMat);
        leaf.rotation.z = Math.PI * 0.62;
        leaf.rotation.y = fa;
        leaf.position.set(Math.cos(fa) * 0.1, -0.02, Math.sin(fa) * 0.1);
        crown.add(leaf);
      }
      palm.add(crown);
      palm.rotation.y = rand() * Math.PI * 2;
      this.propsGroup.add(palm);
    }

    // 浅海荧光珊瑚簇
    for (let i = 0; i < 6; i++) {
      const a = rand() * Math.PI * 2;
      const r = 1.2 + rand() * 0.9;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = baseHeightFn(x, z);
      if (y > waterLevel + 0.08) continue;
      const coral = new THREE.Mesh(new THREE.DodecahedronGeometry(0.075 + rand() * 0.05, 0), coralMat);
      coral.position.set(x, y + 0.04, z);
      this.propsGroup.add(coral);
    }

    this.group.add(this.propsGroup);
    this.floraGroup = this.propsGroup;
  }

  update({ state, tod, breathMain, mountainVis, deepSpaceBlend, sunLight, hemiLight, gtaoPass }) {
    if (gtaoPass) gtaoPass.enabled = false;
    if (this.scene) {
      this.scene.fog.density += (0.0065 * (1 - deepSpaceBlend * 0.95) - this.scene.fog.density) * 0.06;
      this.scene.fog.color.set(deepSpaceBlend > 0.5 ? '#040710' : tod.skyMid);
    }
    if (this.terrainMat?.userData?.triplanarUniforms) {
      const u = this.terrainMat.userData.triplanarUniforms;
      u.uTime.value = state.time;
      u.uMountainVis.value = mountainVis;
    }
    if (this.seaUniforms) {
      this.seaUniforms.uTime.value = state.time;
      this.seaUniforms.uOpacity.value = 0.88 * mountainVis;
    }
    if (this.blueTearsPoints && this.blueTearsMat) {
      this.blueTearsPoints.visible = mountainVis > 0.04;
      this.blueTearsMat.opacity = (0.52 + Math.sin(state.time * 2.2) * 0.28) * mountainVis;
      const arr = this.blueTearsPoints.geometry.attributes.position.array;
      for (let i = 0; i < this.blueTearsSeeds.length; i++) {
        const sd = this.blueTearsSeeds[i];
        arr[i * 3 + 1] = sd.y + Math.sin(state.time * sd.speed + sd.phase) * 0.03;
      }
      this.blueTearsPoints.geometry.attributes.position.needsUpdate = true;
    }
    this.waterfallFx?.update(state.time, mountainVis);

    hemiLight.color.setHex(0x9be7ff);
    hemiLight.intensity = 1.05;
    sunLight.color.setHex(tod.sunHex);
    sunLight.intensity = Math.max(1.5, tod.sunInt * 1.15) * (0.95 + breathMain * 0.06);

    return {
      styleKey: 'ethereal',
      stylePreset: { bloomStrength: 0.36, exposure: 1.14 },
      isCosmicSkyStyle: true
    };
  }

  _clearMeshes() {
    if (this.terrainMesh) {
      disposeObject(this.terrainMesh);
      this.group.remove(this.terrainMesh);
      this.terrainMesh = null;
    }
    if (this.seaMesh) {
      disposeObject(this.seaMesh);
      this.group.remove(this.seaMesh);
      this.seaMesh = null;
    }
    if (this.blueTearsPoints) {
      disposeObject(this.blueTearsPoints);
      this.group.remove(this.blueTearsPoints);
      this.blueTearsPoints = null;
    }
    if (this.propsGroup) {
      disposeObject(this.propsGroup);
      this.group.remove(this.propsGroup);
      this.propsGroup = null;
    }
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

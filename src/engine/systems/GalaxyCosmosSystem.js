import * as THREE from 'three';
import { sampleBreath } from '../breath.js';
import { disposeObject } from '../dispose.js';
import { getSeasonProfile, mulberry32 } from '../seasons.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 星海总图 + 6大星云 + 超星系团 + 宇宙丝网子系统（深空重型层按需懒加载）
export class GalaxyCosmosSystem {
  constructor({ scene, state, particleTex, cloudTex, isMobile }) {
    this.scene = scene;
    this.state = state;
    this.particleTex = particleTex;
    this.cloudTex = cloudTex;
    this.isMobile = isMobile;

    this.galaxyGroup = new THREE.Group();
    this.nebulaGroup = new THREE.Group();
    this.superClusterGroup = new THREE.Group();
    this.cosmicWebGroup = new THREE.Group();
    this.scene.add(this.galaxyGroup, this.nebulaGroup, this.superClusterGroup, this.cosmicWebGroup);

    this.galaxyNodes = [];
    this.galaxyPlaneRings = [];
    this.nebulaClouds = [];
    this.milkyWaySprites = [];
    this.superClusters = [];
    this.cosmicWebNodes = [];
    this.resonanceLinesGroup = null;
    this.resonanceLineMat = null;
    this.constellationLine = null;
    this.constellationMat = null;
    this._resonancePlanetIds = new Set();
    this._constellationIds = [];
    this._constellationVisible = false;
    this._hoveredGalaxySeed = null;
    this._projVec = new THREE.Vector3();

    this._cosmosLoaded = false;
    this._cosmosLoading = false;
    this._ensureNasaNebulae = null;
    this._miniGeoHelper = null;
    this._pendingPlanets = null;
  }

  _ensureCosmosLayers() {
    if (this._cosmosLoaded || this._cosmosLoading) return;
    this._cosmosLoading = true;
    import('../cosmicLayers.js').then(({ buildDynamicNebulae, buildSuperClusters, buildCosmicWeb }) => {
      if (this._disposed) return;
      const neb = buildDynamicNebulae({
        nebulaGroup: this.nebulaGroup,
        cloudTex: this.cloudTex,
        particleTex: this.particleTex,
        mobile: this.isMobile
      });
      this.milkyWaySprites = neb.milkyWaySprites;
      this.nebulaClouds = neb.nebulaClouds;
      this._ensureNasaNebulae = neb.ensureNasaTexturesLoaded;

      const sc = buildSuperClusters({
        superClusterGroup: this.superClusterGroup,
        cloudTex: this.cloudTex,
        particleTex: this.particleTex
      });
      this.superClusters = sc.superClusters;
      this.superBridgeMat = sc.superBridgeMat;

      const cw = buildCosmicWeb({
        cosmicWebGroup: this.cosmicWebGroup,
        cloudTex: this.cloudTex,
        particleTex: this.particleTex
      });
      this.cosmicNodeMat = cw.cosmicNodeMat;
      this.cosmicWebLineMat = cw.cosmicWebLineMat;
      this.cosmicOriginHalo = cw.cosmicOriginHalo;
      this.cosmicOriginHaloMat = cw.cosmicOriginHaloMat;

      this._cosmosLoaded = true;
      this._cosmosLoading = false;
    }).catch(() => {
      this._cosmosLoading = false;
    });
  }

  _attachMiniMeshesAsync() {
    if (!this.galaxyNodes.length) return;
    const hydrate = (geoMod) => {
      if (this._disposed) return;
      this._miniGeoHelper = geoMod;
      for (const n of this.galaxyNodes) {
        if (n.planet.isHome || n.miniMesh) continue;
        const p = n.planet;
        const planetDay = ((Math.abs(Number(p.seed) || 1) % 28) + 1);
        const planetSeason = getSeasonProfile(planetDay);
        const { geo } = geoMod.buildFloatingMountainGeometry(p.seed, 'low');
        geoMod.applyMountainSeasonColors(geo, planetSeason);
        const mMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          vertexColors: true,
          roughness: 0.78,
          metalness: 0.08,
          flatShading: true,
          transparent: true,
          opacity: 0
        });
        const miniMesh = new THREE.Mesh(geo, mMat);
        miniMesh.scale.setScalar(0.72);
        miniMesh.userData = { galaxyPlanet: p };
        n.group.add(miniMesh);
        n.miniMesh = miniMesh;
      }
    };
    if (this._miniGeoHelper) {
      hydrate(this._miniGeoHelper);
    } else {
      import('../mountainGeometry.js').then(hydrate).catch(() => {});
    }
  }

  setGalaxyPlanets(planets = [], homeSeed, homePlanetId) {
    while (this.galaxyGroup.children.length > 0) {
      const child = this.galaxyGroup.children[0];
      disposeObject(child);
      this.galaxyGroup.remove(child);
    }
    this.galaxyNodes = [];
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
      this.galaxyGroup.add(new THREE.Line(rGeo, rMat));
      this.galaxyPlaneRings.push({ mat: rMat, baseOp: r === 118 ? 0.16 : 0.1 });
    }

    const list = [];
    const seenSeeds = new Set();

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
          if (d < minSep) { ok = false; break; }
        }
        if (ok) return { x, y, z };
      }
      const fallbackA = rand() * Math.PI * 2;
      const fallbackR = maxR * 0.92;
      return { x: Math.cos(fallbackA) * fallbackR, y: (rand() - 0.5) * 32, z: Math.sin(fallbackA) * fallbackR };
    }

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

      const planetDay = p.isHome ? this.state.day : ((Math.abs(Number(p.seed) || 1) % 28) + 1);
      const planetSeason = getSeasonProfile(planetDay);
      const spriteColor = p.isHome ? 0xf6d58e : planetSeason.topHex;

      let atmosMesh = null;
      let atmosMat = null;
      let planetRingMesh = null;
      let planetRingMat = null;
      if (!p.isHome) {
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
        miniMesh: null,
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
    if (this.state.scaleLog < -0.75) {
      this._attachMiniMeshesAsync();
    }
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

  handleHover(clientX, clientY, camera, domElement) {
    const rect = domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    let bestSeed = null;
    if (this.state.scaleLog > -4.2 && this.galaxyNodes.length) {
      let bestPx = 32;
      for (let i = 0; i < this.galaxyNodes.length; i++) {
        const n = this.galaxyNodes[i];
        this._projVec.set(n.planet.x, n.group.position.y, n.planet.z).project(camera);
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
    domElement.style.cursor = bestSeed !== null ? 'pointer' : '';
    return bestSeed !== null;
  }

  clearHover(domElement) {
    if (this._hoveredGalaxySeed !== null) {
      this._hoveredGalaxySeed = null;
      if (domElement) domElement.style.cursor = '';
    }
  }

  handleTap(clientX, clientY, isDouble, camera, raycaster, domElement, callbacks) {
    if (this.state.scaleLog > -0.25 || !this.galaxyNodes.length) return false;
    const rect = domElement.getBoundingClientRect();
    let bestPlanet = null;
    let bestPx = 38;
    for (const n of this.galaxyNodes) {
      this._projVec.set(n.planet.x, n.group.position.y, n.planet.z).project(camera);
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
      callbacks.onGalaxyPlanetTap?.(bestPlanet, isDouble);
      return true;
    }

    const hitTargets = [];
    for (const n of this.galaxyNodes) {
      if (n.miniMesh && n.miniMesh.visible) hitTargets.push(n.miniMesh);
    }
    if (hitTargets.length) {
      const hits = raycaster.intersectObjects(hitTargets, false);
      if (hits.length > 0 && hits[0].object.userData?.galaxyPlanet) {
        callbacks.onGalaxyPlanetTap?.(hits[0].object.userData.galaxyPlanet, isDouble);
        return true;
      }
    }
    return false;
  }

  getProjectedLabels(camera, tr) {
    const s = this.state;
    const labels = [];
    const w = innerWidth;
    const h = innerHeight;

    // 纯星海画布模式：0 常驻文字，仅点选锁定或悬停时浮现那 1 颗星的名称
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
          this._projVec.set(p.x, n.group.position.y + 2.6, p.z).project(camera);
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

  update({ dir, starPointVis, clusterVis, nebulaVis, superClusterVis, cosmicWebVis, deepSpaceBlend, cometSyncIntensity, breathMain, camera }) {
    const s = this.state;
    const anyGalaxyVis = starPointVis > 0.01 || clusterVis > 0.01;
    this.galaxyGroup.visible = anyGalaxyVis;

    if (clusterVis > 0.02) {
      this._attachMiniMeshesAsync();
    }
    if (nebulaVis > 0.01 || superClusterVis > 0.01 || cosmicWebVis > 0.01) {
      this._ensureCosmosLayers();
    }

    if (anyGalaxyVis) {
      const planeOp = Math.max(starPointVis, clusterVis);
      for (const ring of this.galaxyPlaneRings) {
        ring.mat.opacity = planeOp * ring.baseOp;
      }
      for (const n of this.galaxyNodes) {
        const bNode = sampleBreath(s.time, n.phaseLag);
        n.group.position.y = n.planet.y + (bNode - 0.5) * 0.9;
        const showMini = clusterVis > 0.03;
        if (n.miniMesh) {
          n.miniMesh.visible = showMini;
          n.miniMesh.material.opacity = clusterVis * 0.94;
          n.miniMesh.rotation.y += 0.004 * dir;
        }
        if (n.atmosMesh && n.atmosMat) {
          n.atmosMesh.visible = showMini;
          n.atmosMat.uniforms.uOpacity.value = clusterVis * (0.62 + cometSyncIntensity * 0.55);
        }
        if (n.planetRingMesh && n.planetRingMat) {
          n.planetRingMesh.visible = showMini;
          n.planetRingMesh.rotation.z += 0.003 * dir;
          n.planetRingMat.opacity = clusterVis * (0.58 + cometSyncIntensity * 0.35);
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
      if (this.resonanceLineMat) {
        this.resonanceLineMat.opacity = (0.28 + breathMain * 0.28) * Math.max(starPointVis, clusterVis);
      }
      if (this.constellationMat) {
        this.constellationMat.opacity = (0.34 + breathMain * 0.24) * Math.max(starPointVis, clusterVis);
      }
    }

    this.nebulaGroup.visible = this._cosmosLoaded && nebulaVis > 0.01;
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
          nc.photoPlaneA.lookAt(camera.position);
          nc.photoPlaneA.rotateZ(s.time * 0.018 * (ni % 2 ? 1 : -1));
          nc.photoMatA.uniforms.uOpacity.value = nebulaVis * (0.68 + bNeb * 0.14);
        }
        if (nc.photoPlaneB && nc.photoMatB) {
          nc.photoPlaneB.lookAt(camera.position);
          nc.photoPlaneB.rotateZ(-s.time * 0.026 + 1.1);
          nc.photoMatB.uniforms.uOpacity.value = nebulaVis * (0.42 + bNeb * 0.10);
        }
        for (const puff of nc.puffSprites) {
          puff.mat.opacity = nebulaVis * puff.baseOp * (0.88 + bNeb * 0.24);
          puff.sp.scale.setScalar(puff.baseScale * (0.97 + bNeb * 0.06));
        }
      }
    }

    this.superClusterGroup.visible = this._cosmosLoaded && superClusterVis > 0.01;
    if (this.superClusterGroup.visible && this.superBridgeMat) {
      this.superBridgeMat.opacity = superClusterVis * 0.18;
      for (const sc of this.superClusters) {
        sc.disc.rotation.y += sc.spin * dir;
        sc.haloMat.opacity = superClusterVis * (0.28 + breathMain * 0.12);
        sc.coreMat.opacity = superClusterVis * 0.85;
        sc.pMat.opacity = superClusterVis * 0.72;
        sc.halo.scale.setScalar(sc.baseScale * (0.96 + breathMain * 0.08));
      }
    }

    this.cosmicWebGroup.visible = this._cosmosLoaded && cosmicWebVis > 0.01;
    if (this.cosmicWebGroup.visible && this.cosmicWebLineMat) {
      this.cosmicWebGroup.rotation.y += 0.00018 * dir;
      this.cosmicWebLineMat.opacity = cosmicWebVis * (0.26 + breathMain * 0.12);
      this.cosmicNodeMat.opacity = cosmicWebVis * 0.9;
      this.cosmicOriginHaloMat.opacity = cosmicWebVis * (0.38 + breathMain * 0.22);
      this.cosmicOriginHalo.scale.setScalar(660 * (0.95 + breathMain * 0.12));
    }
  }

  dispose() {
    this._disposed = true;
    disposeObject(this.galaxyGroup);
    disposeObject(this.nebulaGroup);
    disposeObject(this.superClusterGroup);
    disposeObject(this.cosmicWebGroup);
  }
}

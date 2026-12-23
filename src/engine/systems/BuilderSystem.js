import * as THREE from 'three';
import { BUILDER_STRUCTURES } from '../core/catalogMeta.js';
import { disposeObject } from '../dispose.js';
import { applyMountainHarmonizedShader } from '../mountainTrail.js';

const MAX_BUILDER_HISTORY = 24;

function makeUid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

// 与服务端权威算法一致的桥梁识别逻辑（遇水/浅滩自动生石拱桥，跨深谷自动生悬索吊桥）
export function classifyPathBridgesLocal(points = [], waterFlags = []) {
  const bridges = [];
  const n = points.length;
  if (n < 2) return bridges;

  let i = 0;
  while (i < n) {
    const isWater = (Number(waterFlags[i]) || 0) > 0.35 || points[i][1] < 0.04;
    if (!isWater) {
      i++;
      continue;
    }
    const start = Math.max(0, i - 1);
    let end = i;
    while (end < n && ((Number(waterFlags[end]) || 0) > 0.35 || points[end][1] < 0.04)) {
      end++;
    }
    const clampedEnd = Math.min(n - 1, end);
    if (clampedEnd > start) {
      bridges.push({ kind: 'arch', startIdx: start, endIdx: clampedEnd });
    }
    i = end;
  }

  const covered = new Set();
  for (const b of bridges) {
    for (let k = b.startIdx; k <= b.endIdx; k++) covered.add(k);
  }
  for (let s = 0; s < n - 2; s++) {
    if (covered.has(s)) continue;
    for (let e = Math.min(n - 1, s + 6); e >= s + 2; e--) {
      if (covered.has(e)) continue;
      const startPt = points[s];
      const endPt = points[e];
      const chord = Math.hypot(endPt[0] - startPt[0], endPt[2] - startPt[2]);
      if (chord < 0.32) continue;
      const anchorY = Math.min(startPt[1], endPt[1]);
      let minMidY = Infinity;
      let hasCoveredMid = false;
      for (let m = s + 1; m < e; m++) {
        if (covered.has(m)) { hasCoveredMid = true; break; }
        if (points[m][1] < minMidY) minMidY = points[m][1];
      }
      if (!hasCoveredMid && anchorY - minMidY > 0.24) {
        bridges.push({ kind: 'suspension', startIdx: s, endIdx: e });
        for (let k = s; k <= e; k++) covered.add(k);
        s = e;
        break;
      }
    }
  }

  bridges.sort((a, b) => a.startIdx - b.startIdx);
  return bridges;
}

// 计算地形表面法线与坡面贴合倾角（建筑保持直立稳重，同时轻微顺坡贴地）
export function sampleSlopeTilt(sampleYFn, x, z) {
  if (typeof sampleYFn !== 'function') return { y: 0.6, tilt: [0, 0], slope: 0 };
  const eps = 0.12;
  const yc = sampleYFn(x, z);
  const yx1 = sampleYFn(x + eps, z);
  const yx0 = sampleYFn(x - eps, z);
  const yz1 = sampleYFn(x, z + eps);
  const yz0 = sampleYFn(x, z - eps);
  const dydx = (yx1 - yx0) / (2 * eps);
  const dydz = (yz1 - yz0) / (2 * eps);
  const slope = Math.hypot(dydx, dydz);
  const damp = 0.36;
  const rx = Math.max(-0.26, Math.min(0.26, Math.atan(dydz) * damp));
  const rz = Math.max(-0.26, Math.min(0.26, -Math.atan(dydx) * damp));
  return { y: yc, tilt: [Number(rx.toFixed(4)), Number(rz.toFixed(4))], slope };
}

// 离线壳/本地预览用的极简程序化占位轮廓（绝不包含任何私有 R2 .glb 资产；在线权威模式自动由 VaultAssetMountSystem 渲染真 PBR .glb）
function buildOfflineStandinMesh(assetRef) {
  const g = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8994a2, roughness: 0.84, metalness: 0.06 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x855533, roughness: 0.72 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2c4057, roughness: 0.55 });
  const glowMat = new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xf59e0b, emissiveIntensity: 0.9, roughness: 0.2 });

  if (assetRef === 'struct.lighthouse_star_v1') {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 0.54, 10), stoneMat);
    t.position.y = 0.27;
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 10), glowMat);
    lamp.position.y = 0.58;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.09, 10), roofMat);
    cap.position.y = 0.67;
    g.add(t, lamp, cap);
  } else if (assetRef === 'struct.windmill_mini_v1') {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.13, 0.38, 8), stoneMat);
    t.position.y = 0.19;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.1, 8), woodMat);
    cap.position.y = 0.43;
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.01), new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.6 }));
    blade1.position.set(0, 0.36, 0.11);
    const blade2 = blade1.clone();
    blade2.rotation.z = Math.PI / 2;
    g.add(t, cap, blade1, blade2);
  } else if (assetRef === 'struct.campfire_warm_v1') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 6, 10), stoneMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.022;
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 7), glowMat);
    flame.position.y = 0.09;
    g.add(ring, flame);
  } else if (assetRef === 'struct.dock_boat_v1') {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.03, 0.38), woodMat);
    deck.position.set(-0.07, 0.06, 0);
    const boat = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.04, 0.3, 8), woodMat);
    boat.rotation.x = Math.PI / 2;
    boat.scale.set(1, 1, 0.55);
    boat.position.set(0.14, 0.04, 0);
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), glowMat);
    lantern.position.set(0.03, 0.24, 0.14);
    g.add(deck, boat, lantern);
  } else if (assetRef === 'struct.windchime_arch_v1') {
    const verm = new THREE.MeshStandardMaterial({ color: 0xb9382e, roughness: 0.5 });
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.38, 6), verm);
    p1.position.set(-0.15, 0.19, 0);
    const p2 = p1.clone();
    p2.position.x = 0.15;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.032, 0.04), verm);
    beam.position.y = 0.39;
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), new THREE.MeshStandardMaterial({ color: 0x7be3f6, emissive: 0x38bdf8, emissiveIntensity: 0.6 }));
    bell.position.y = 0.28;
    g.add(p1, p2, beam, bell);
  } else if (assetRef === 'struct.lantern_stone_v1') {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.045, 0.18, 6), stoneMat);
    col.position.y = 0.09;
    const orb = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.07, 6), glowMat);
    orb.position.y = 0.21;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.06, 6), stoneMat);
    cap.position.y = 0.27;
    g.add(col, orb, cap);
  } else {
    // teahouse / pavilion 默认木屋茶室廓形
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.05, 0.32), stoneMat);
    plinth.position.y = 0.025;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.22), woodMat);
    wall.position.y = 0.14;
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.235), glowMat);
    win.position.y = 0.14;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.16, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 0.31;
    g.add(plinth, wall, win, roof);
  }
  return g;
}

// 3A 诗意建造工坊子系统：坡面贴合放建筑 + 一笔成路 + 遇水/跨谷自动生成石拱桥/悬索吊桥 + Undo/Redo
export class BuilderSystem {
  constructor({ rootGroup, camera, domElement, getActiveBiome, commandBus, worldStore, onStateChange, onBuildEffect }) {
    this.rootGroup = rootGroup;
    this.camera = camera;
    this.domElement = domElement;
    this.getActiveBiome = getActiveBiome;
    this.commandBus = commandBus;
    this.worldStore = worldStore;
    this.onStateChange = onStateChange;
    this.onBuildEffect = onBuildEffect;

    this.mode = 'off'; // 'off' | 'place:<assetRef>' | 'path' | 'erase'
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this._localHit = new THREE.Vector3();

    this.builderGroup = new THREE.Group();
    this.builderGroup.name = 'PoeticBuilderGroup';
    this.rootGroup.add(this.builderGroup);

    this.pathsGroup = new THREE.Group();
    this.pathsGroup.name = 'BuilderPathsAndBridges';
    this.builderGroup.add(this.pathsGroup);

    this.localStructuresGroup = new THREE.Group();
    this.localStructuresGroup.name = 'BuilderLocalStructures';
    this.builderGroup.add(this.localStructuresGroup);

    this._paths = [];
    this._bridgeDeckSamples = []; // [{ x, y, z, kind }] 供 TravelerAI 桥面行走采样
    this._localStructures = [];
    this._undoStack = [];
    this._redoStack = [];
    this._drawingStroke = false;
    this._strokePts = [];
    this._strokeWater = [];
    this._strokePreviewLine = null;
    this._placeRotY = 0;

    this._buildCursorVisuals();

    this._unsub = this.worldStore?.subscribe((eventType, snap) => {
      if (eventType === 'blueprint:updated' || eventType === 'blueprint:optimistic' || eventType === 'blueprint:rollback') {
        this._syncFromWorldSnapshot(snap);
      }
    });
  }

  _buildCursorVisuals() {
    this.cursorGroup = new THREE.Group();
    const ringGeo = new THREE.RingGeometry(0.18, 0.225, 36);
    ringGeo.rotateX(-Math.PI / 2);
    this.cursorRingMat = new THREE.MeshBasicMaterial({
      color: 0xf6d58e,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthTest: false
    });
    this.cursorRing = new THREE.Mesh(ringGeo, this.cursorRingMat);
    const arrowGeo = new THREE.ConeGeometry(0.042, 0.11, 6);
    arrowGeo.rotateX(Math.PI / 2);
    this.cursorArrow = new THREE.Mesh(arrowGeo, this.cursorRingMat);
    this.cursorArrow.position.set(0, 0.02, 0.24);
    this.cursorGroup.add(this.cursorRing, this.cursorArrow);
    this.cursorGroup.visible = false;
    this.rootGroup.add(this.cursorGroup);
  }

  getMode() {
    return this.mode;
  }

  setMode(nextMode = 'off') {
    this.mode = nextMode || 'off';
    this._cancelStrokePreview();
    if (this.mode === 'off') {
      this.cursorGroup.visible = false;
    } else if (this.mode === 'erase') {
      this.cursorRingMat.color.setHex(0xfb7185);
    } else if (this.mode === 'path') {
      this.cursorRingMat.color.setHex(0x7be3f6);
    } else {
      this.cursorRingMat.color.setHex(0xf6d58e);
    }
    this._emitState();
  }

  rotatePlacement(deltaRad = Math.PI / 4) {
    this._placeRotY = (this._placeRotY + deltaRad) % (Math.PI * 2);
    if (this.cursorGroup) this.cursorGroup.rotation.y = this._placeRotY;
  }

  get canUndo() {
    return this._undoStack.length > 0;
  }

  get canRedo() {
    return this._redoStack.length > 0;
  }

  _emitState() {
    this.onStateChange?.({
      mode: this.mode,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      structureCount: this.getAllStructures().length,
      pathCount: this._paths.length
    });
  }

  _sampleBiomeHeight(biome, x, z) {
    if (biome?._activeField?.sampleSurfaceY) return biome._activeField.sampleSurfaceY(x, z, 4);
    if (typeof biome?.sampleHeight === 'function') return biome.sampleHeight(x, z);
    return 0.5;
  }

  _sampleWaterWeight(biome, x, z, y) {
    const tf = biome?.getSculptTarget?.()?.terrainField || biome?.terrainField;
    if (tf && tf.splatRgba && typeof tf.worldToGrid === 'function') {
      const { gx, gz } = tf.worldToGrid(x, z);
      const ix = Math.round(gx);
      const iz = Math.round(gz);
      const waterVal = tf.splatRgba[(iz * tf.grid + ix) * 4 + 3] / 255;
      if (waterVal > 0.35) return waterVal;
    }
    if (biome?.id === 'island' && y < 0.14) return 0.9;
    if (y < 0.04) return 0.85;
    return 0;
  }

  _raycastTerrain(clientX, clientY) {
    const biome = this.getActiveBiome?.();
    const targetMesh = biome?.getSculptTarget?.()?.mesh || biome?.mesh;
    if (!targetMesh || !this.domElement) return null;
    const rect = this.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObject(targetMesh, false);
    if (!hits.length) return null;
    const hit = hits[0];
    this._localHit.copy(hit.point);
    this.rootGroup.worldToLocal(this._localHit);
    return { biome, localPoint: this._localHit.clone(), worldPoint: hit.point.clone() };
  }

  handleHover(clientX, clientY) {
    if (this.mode === 'off') return false;
    const hit = this._raycastTerrain(clientX, clientY);
    if (!hit) {
      this.cursorGroup.visible = false;
      return false;
    }
    const { biome, localPoint } = hit;
    const { y, tilt } = sampleSlopeTilt((x, z) => this._sampleBiomeHeight(biome, x, z), localPoint.x, localPoint.z);
    this.cursorGroup.position.set(localPoint.x, y + 0.04, localPoint.z);
    this.cursorGroup.rotation.set(tilt[0], this._placeRotY, tilt[1]);
    this.cursorArrow.visible = this.mode.startsWith('place:');
    this.cursorGroup.visible = true;
    return true;
  }

  handlePointerDown(clientX, clientY) {
    if (this.mode === 'off') return false;
    const hit = this._raycastTerrain(clientX, clientY);
    if (!hit) return false;

    if (this.mode === 'path') {
      this._drawingStroke = true;
      this._strokePts = [];
      this._strokeWater = [];
      this._appendStrokePoint(hit.biome, hit.localPoint);
      return true;
    }

    if (this.mode === 'erase') {
      return this._eraseNear(hit.localPoint);
    }

    if (this.mode.startsWith('place:')) {
      const assetRef = this.mode.slice('place:'.length);
      this._placeStructure(hit.biome, assetRef, hit.localPoint);
      return true;
    }
    return false;
  }

  handlePointerMove(clientX, clientY) {
    if (this.mode === 'off') return false;
    const hit = this._raycastTerrain(clientX, clientY);
    if (!hit) return this._drawingStroke;
    const { biome, localPoint } = hit;
    const { y, tilt } = sampleSlopeTilt((x, z) => this._sampleBiomeHeight(biome, x, z), localPoint.x, localPoint.z);
    this.cursorGroup.position.set(localPoint.x, y + 0.04, localPoint.z);
    this.cursorGroup.rotation.set(tilt[0], this._placeRotY, tilt[1]);
    this.cursorGroup.visible = true;

    if (this._drawingStroke && this.mode === 'path') {
      this._appendStrokePoint(biome, localPoint);
      return true;
    }
    return false;
  }

  handlePointerUp() {
    if (!this._drawingStroke) return false;
    this._drawingStroke = false;
    const pts = this._strokePts.slice();
    const waters = this._strokeWater.slice();
    this._cancelStrokePreview();
    if (pts.length >= 2) {
      this._commitPathStroke(pts, waters);
    }
    return true;
  }

  _appendStrokePoint(biome, pt) {
    if (this._strokePts.length >= 32) return;
    const last = this._strokePts[this._strokePts.length - 1];
    if (last && Math.hypot(pt.x - last[0], pt.z - last[2]) < 0.16) return;
    const y = this._sampleBiomeHeight(biome, pt.x, pt.z);
    const w = this._sampleWaterWeight(biome, pt.x, pt.z, y);
    this._strokePts.push([Number(pt.x.toFixed(4)), Number(y.toFixed(4)), Number(pt.z.toFixed(4))]);
    this._strokeWater.push(Number(w.toFixed(3)));
    this._updateStrokePreviewLine();
  }

  _updateStrokePreviewLine() {
    if (this._strokePreviewLine) {
      disposeObject(this._strokePreviewLine);
      this.builderGroup.remove(this._strokePreviewLine);
      this._strokePreviewLine = null;
    }
    if (this._strokePts.length < 2) return;
    const vecs = this._strokePts.map((p) => new THREE.Vector3(p[0], p[1] + 0.06, p[2]));
    const geo = new THREE.BufferGeometry().setFromPoints(vecs);
    const mat = new THREE.LineBasicMaterial({ color: 0xf6d58e, transparent: true, opacity: 0.92 });
    this._strokePreviewLine = new THREE.Line(geo, mat);
    this.builderGroup.add(this._strokePreviewLine);
  }

  _cancelStrokePreview() {
    this._strokePts = [];
    this._strokeWater = [];
    if (this._strokePreviewLine) {
      disposeObject(this._strokePreviewLine);
      this.builderGroup.remove(this._strokePreviewLine);
      this._strokePreviewLine = null;
    }
  }

  _placeStructure(biome, assetRef, localPoint) {
    const { y, tilt } = sampleSlopeTilt((x, z) => this._sampleBiomeHeight(biome, x, z), localPoint.x, localPoint.z);
    const uid = makeUid('st');
    const st = {
      uid,
      assetRef,
      pos: [Number(localPoint.x.toFixed(4)), Number(y.toFixed(4)), Number(localPoint.z.toFixed(4))],
      rotY: Number(this._placeRotY.toFixed(4)),
      tilt,
      scale: 1.0
    };

    this._pushUndo({ kind: 'structure.place', data: st });
    this._applyStructureAdd(st, { dispatch: true });
    this.onBuildEffect?.('place', { structure: st });
    this._emitState();
  }

  _applyStructureAdd(st, { dispatch = true } = {}) {
    if (this.worldStore?.isAuthoritative) {
      if (dispatch) {
        this.commandBus?.dispatch(
          { type: 'structure.place', payload: st },
          { inverseOp: { type: 'structure.remove', payload: { uid: st.uid } }, recordHistory: false, sync: true }
        ).catch(() => {});
      }
    } else {
      const idx = this._localStructures.findIndex((s) => s.uid === st.uid);
      if (idx >= 0) this._localStructures[idx] = st;
      else this._localStructures.push(st);
      this._rebuildLocalStructuresMesh();
      this._persistLocalCache();
    }
  }

  _applyStructureRemove(uid, { dispatch = true } = {}) {
    if (this.worldStore?.isAuthoritative) {
      if (dispatch) {
        this.commandBus?.dispatch(
          { type: 'structure.remove', payload: { uid } },
          { recordHistory: false, sync: true }
        ).catch(() => {});
      }
    } else {
      this._localStructures = this._localStructures.filter((s) => s.uid !== uid);
      this._rebuildLocalStructuresMesh();
      this._persistLocalCache();
    }
  }

  _commitPathStroke(points, waterFlags) {
    const bridges = classifyPathBridgesLocal(points, waterFlags);
    const uid = makeUid('path');
    const packedPts = points.map((p, idx) => [p[0], p[1], p[2], waterFlags[idx] || 0]);
    const pathObj = { uid, points, waterFlags, bridges, packedPts };
    this._pushUndo({ kind: 'path.add', data: pathObj });
    this._applyPathAdd(pathObj, { dispatch: true });
    this.onBuildEffect?.('path', { path: pathObj, bridgeCount: bridges.length });
    this._emitState();
  }

  _applyPathAdd(pathObj, { dispatch = true } = {}) {
    const idx = this._paths.findIndex((p) => p.uid === pathObj.uid);
    if (idx >= 0) this._paths[idx] = pathObj;
    else this._paths.push(pathObj);
    this._rebuildPathsMesh();
    this._persistLocalCache();

    if (dispatch && this.worldStore?.isAuthoritative) {
      this.commandBus?.dispatch(
        { type: 'path.add', payload: { uid: pathObj.uid, points: pathObj.packedPts || pathObj.points } },
        { inverseOp: { type: 'path.remove', payload: { uid: pathObj.uid } }, recordHistory: false, sync: true }
      ).catch(() => {});
    }
  }

  _applyPathRemove(uid, { dispatch = true } = {}) {
    this._paths = this._paths.filter((p) => p.uid !== uid);
    this._rebuildPathsMesh();
    this._persistLocalCache();

    if (dispatch && this.worldStore?.isAuthoritative) {
      this.commandBus?.dispatch(
        { type: 'path.remove', payload: { uid } },
        { recordHistory: false, sync: true }
      ).catch(() => {});
    }
  }

  _eraseNear(localPoint) {
    // 1) 优先匹配最近的可拆除建筑
    const allStructs = this.getAllStructures();
    let bestSt = null;
    let bestStD = 0.48;
    for (const st of allStructs) {
      if (st.uid === 'st_genesis_pavilion') continue;
      const d = Math.hypot((st.pos?.[0] || 0) - localPoint.x, (st.pos?.[2] || 0) - localPoint.z);
      if (d < bestStD) {
        bestStD = d;
        bestSt = st;
      }
    }
    if (bestSt) {
      this._pushUndo({ kind: 'structure.remove', data: bestSt });
      this._applyStructureRemove(bestSt.uid, { dispatch: true });
      this.onBuildEffect?.('erase', { kind: 'structure', uid: bestSt.uid });
      this._emitState();
      return true;
    }

    // 2) 其次匹配最近的小路/桥梁
    let bestPath = null;
    let bestPathD = 0.36;
    for (const p of this._paths) {
      for (const pt of p.points || []) {
        const d = Math.hypot(pt[0] - localPoint.x, pt[2] - localPoint.z);
        if (d < bestPathD) {
          bestPathD = d;
          bestPath = p;
        }
      }
    }
    if (bestPath) {
      this._pushUndo({ kind: 'path.remove', data: bestPath });
      this._applyPathRemove(bestPath.uid, { dispatch: true });
      this.onBuildEffect?.('erase', { kind: 'path', uid: bestPath.uid });
      this._emitState();
      return true;
    }
    return false;
  }

  _pushUndo(action) {
    this._undoStack.push(action);
    if (this._undoStack.length > MAX_BUILDER_HISTORY) this._undoStack.shift();
    this._redoStack.length = 0;
  }

  undo() {
    const act = this._undoStack.pop();
    if (!act) return false;
    this._redoStack.push(act);
    if (act.kind === 'structure.place') this._applyStructureRemove(act.data.uid, { dispatch: true });
    else if (act.kind === 'structure.remove') this._applyStructureAdd(act.data, { dispatch: true });
    else if (act.kind === 'path.add') this._applyPathRemove(act.data.uid, { dispatch: true });
    else if (act.kind === 'path.remove') this._applyPathAdd(act.data, { dispatch: true });
    this._emitState();
    return true;
  }

  redo() {
    const act = this._redoStack.pop();
    if (!act) return false;
    this._undoStack.push(act);
    if (act.kind === 'structure.place') this._applyStructureAdd(act.data, { dispatch: true });
    else if (act.kind === 'structure.remove') this._applyStructureRemove(act.data.uid, { dispatch: true });
    else if (act.kind === 'path.add') this._applyPathAdd(act.data, { dispatch: true });
    else if (act.kind === 'path.remove') this._applyPathRemove(act.data.uid, { dispatch: true });
    this._emitState();
    return true;
  }

  clearHistory() {
    this._undoStack = [];
    this._redoStack = [];
    this._emitState();
  }

  _syncFromWorldSnapshot(snap) {
    if (!snap?.isAuthoritative || !snap.blueprint) return;
    // 在线权威蓝图已由 VaultAssetMountSystem 渲染真 R2 PBR 建筑，清空离线占位体防重影
    if (this._localStructures.length) {
      this._localStructures = [];
      this._rebuildLocalStructuresMesh();
    }
    const serverPaths = Array.isArray(snap.blueprint.paths) ? snap.blueprint.paths : [];
    this._paths = serverPaths.map((p) => ({
      uid: p.uid,
      points: p.points || [],
      bridges: Array.isArray(p.bridges) ? p.bridges : classifyPathBridgesLocal(p.points || [])
    }));
    this._rebuildPathsMesh();
    this._emitState();
  }

  restoreLocalCacheIfPresent(biome) {
    if (!biome || this.worldStore?.isAuthoritative) return;
    try {
      const raw = localStorage.getItem(`fushan_builder_local_${biome.id}`);
      if (!raw) {
        this._paths = [];
        this._localStructures = [];
      } else {
        const parsed = JSON.parse(raw);
        this._paths = Array.isArray(parsed.paths) ? parsed.paths : [];
        this._localStructures = Array.isArray(parsed.structures) ? parsed.structures : [];
      }
      this._rebuildPathsMesh();
      this._rebuildLocalStructuresMesh();
      this._emitState();
    } catch {}
  }

  _persistLocalCache() {
    const biome = this.getActiveBiome?.();
    if (!biome || this.worldStore?.isAuthoritative) return;
    try {
      localStorage.setItem(`fushan_builder_local_${biome.id}`, JSON.stringify({
        paths: this._paths.slice(-12),
        structures: this._localStructures.slice(-24)
      }));
    } catch {}
  }

  _rebuildLocalStructuresMesh() {
    while (this.localStructuresGroup.children.length > 0) {
      const c = this.localStructuresGroup.children[0];
      disposeObject(c);
      this.localStructuresGroup.remove(c);
    }
    const biome = this.getActiveBiome?.();
    for (const st of this._localStructures) {
      const holder = new THREE.Group();
      const mesh = buildOfflineStandinMesh(st.assetRef);
      const [px, py, pz] = st.pos || [0, 0.5, 0];
      const groundY = biome ? this._sampleBiomeHeight(biome, px, pz) : py;
      holder.position.set(px, groundY - 0.015, pz);
      if (Array.isArray(st.tilt) && st.tilt.length === 2) {
        holder.rotation.x = st.tilt[0];
        holder.rotation.z = st.tilt[1];
      }
      mesh.rotation.y = st.rotY || 0;
      const sharedUniforms = biome?.shaderUniforms || null;
      if (sharedUniforms) {
        mesh.traverse((o) => {
          if (o.isMesh && o.material && !o.material.userData?.fushanHarmonized) {
            o.material = o.material.clone();
            o.material.userData = { ...(o.material.userData || {}), fushanHarmonized: true };
            applyMountainHarmonizedShader(o.material, sharedUniforms, { snowMix: 0.72, rimBoost: 0.24 });
          }
        });
      }
      holder.scale.setScalar(st.scale || 1);
      holder.add(mesh);
      holder.userData = { builderUid: st.uid, assetRef: st.assetRef, kind: 'structure' };
      this.localStructuresGroup.add(holder);
    }
  }

  _rebuildPathsMesh() {
    while (this.pathsGroup.children.length > 0) {
      const c = this.pathsGroup.children[0];
      disposeObject(c);
      this.pathsGroup.remove(c);
    }
    this._bridgeDeckSamples = [];
    const biome = this.getActiveBiome?.();

    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.86, metalness: 0.05 });
    const archStoneMat = new THREE.MeshStandardMaterial({ color: 0xb0b8c1, roughness: 0.78, metalness: 0.06 });
    const timberMat = new THREE.MeshStandardMaterial({ color: 0x7b5233, roughness: 0.82, metalness: 0.04 });
    const ropeMat = new THREE.MeshStandardMaterial({ color: 0xd6b888, roughness: 0.72, emissive: 0x5c3e12, emissiveIntensity: 0.18 });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe8a3 });

    for (const pathObj of this._paths) {
      const pts = pathObj.points || [];
      if (pts.length < 2) continue;
      const bridges = pathObj.bridges || [];
      const inBridgeSegment = new Set();
      for (const b of bridges) {
        for (let k = b.startIdx; k < b.endIdx; k++) inBridgeSegment.add(k);
      }

      // 1) 陆地段：沿地形自然贴合的青石步汀小径
      for (let i = 0; i < pts.length - 1; i++) {
        if (inBridgeSegment.has(i)) continue;
        const a = pts[i];
        const b = pts[i + 1];
        const segLen = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const steps = Math.max(2, Math.ceil(segLen / 0.11));
        const yaw = Math.atan2(b[0] - a[0], b[2] - a[2]);
        for (let s = 0; s < steps; s++) {
          const t = (s + 0.5) / steps;
          const x = a[0] + (b[0] - a[0]) * t;
          const z = a[2] + (b[2] - a[2]) * t;
          const { y, tilt } = sampleSlopeTilt((px, pz) => this._sampleBiomeHeight(biome, px, pz), x, z);
          const slab = new THREE.Mesh(
            new THREE.CylinderGeometry(0.068 + ((i + s) % 3) * 0.008, 0.078, 0.024, 7),
            stoneMat
          );
          slab.scale.set(1.0, 1.0, 0.78);
          slab.position.set(x, y + 0.008, z);
          slab.rotation.set(tilt[0] * 1.6, yaw + ((s % 2) - 0.5) * 0.18, tilt[1] * 1.6);
          this.pathsGroup.add(slab);
        }
      }

      // 2) 自动桥梁段：石拱桥（arch）与 悬索吊桥（suspension）
      for (const b of bridges) {
        const p0 = pts[Math.max(0, Math.min(pts.length - 1, b.startIdx))];
        const p1 = pts[Math.max(0, Math.min(pts.length - 1, b.endIdx))];
        if (!p0 || !p1) continue;
        const span = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
        if (span < 0.16) continue;
        const dx = (p1[0] - p0[0]) / span;
        const dz = (p1[2] - p0[2]) / span;
        const perpX = -dz;
        const perpZ = dx;
        const yaw = Math.atan2(dx, dz);

        if (b.kind === 'arch') {
          const baseStartY = Math.max(0.06, p0[1]);
          const baseEndY = Math.max(0.06, p1[1]);
          const archRise = Math.min(0.42, 0.15 + span * 0.22);
          const deckSteps = Math.max(7, Math.ceil(span / 0.095));

          // 双端石桥台 + 桥头暖灯
          for (const [endP, endY] of [[p0, baseStartY], [p1, baseEndY]]) {
            const abut = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.14), archStoneMat);
            abut.position.set(endP[0], endY - 0.06, endP[2]);
            abut.rotation.y = yaw;
            this.pathsGroup.add(abut);

            for (const side of [-1, 1]) {
              const post = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.12, 6), archStoneMat);
              post.position.set(endP[0] + perpX * side * 0.105, endY + 0.06, endP[2] + perpZ * side * 0.105);
              const orb = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), lampMat);
              orb.position.set(post.position.x, endY + 0.128, post.position.z);
              this.pathsGroup.add(post, orb);
            }
          }

          // 弧形桥面与石拱肋
          const leftRailPts = [];
          const rightRailPts = [];
          for (let s = 0; s <= deckSteps; s++) {
            const t = s / deckSteps;
            const x = p0[0] + (p1[0] - p0[0]) * t;
            const z = p0[2] + (p1[2] - p0[2]) * t;
            const archY = baseStartY + (baseEndY - baseStartY) * t + Math.sin(t * Math.PI) * archRise;
            this._bridgeDeckSamples.push({ x, y: archY + 0.024, z, kind: 'arch' });

            if (s < deckSteps) {
              const tMid = (s + 0.5) / deckSteps;
              const mx = p0[0] + (p1[0] - p0[0]) * tMid;
              const mz = p0[2] + (p1[2] - p0[2]) * tMid;
              const my = baseStartY + (baseEndY - baseStartY) * tMid + Math.sin(tMid * Math.PI) * archRise;
              const slopeRad = Math.atan2(
                (baseEndY - baseStartY) + Math.cos(tMid * Math.PI) * Math.PI * archRise,
                span
              );
              const plank = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.036, span / deckSteps + 0.024), archStoneMat);
              plank.position.set(mx, my, mz);
              plank.rotation.order = 'YXZ';
              plank.rotation.y = yaw;
              plank.rotation.x = -slopeRad;
              this.pathsGroup.add(plank);
            }
            leftRailPts.push(new THREE.Vector3(x + perpX * 0.102, archY + 0.078, z + perpZ * 0.102));
            rightRailPts.push(new THREE.Vector3(x - perpX * 0.102, archY + 0.078, z - perpZ * 0.102));
          }
          for (const railPts of [leftRailPts, rightRailPts]) {
            const curve = new THREE.CatmullRomCurve3(railPts);
            const rail = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.012, 6, false), archStoneMat);
            this.pathsGroup.add(rail);
          }
        } else {
          // 悬索吊桥（双木塔柱 + 悬链拉索 + 垂吊木板）
          const sag = Math.min(0.24, 0.07 + span * 0.12);
          const deckSteps = Math.max(8, Math.ceil(span / 0.09));

          for (const endP of [p0, p1]) {
            for (const side of [-1, 1]) {
              const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.021, 0.34, 6), timberMat);
              pylon.position.set(endP[0] + perpX * side * 0.11, endP[1] + 0.14, endP[2] + perpZ * side * 0.11);
              this.pathsGroup.add(pylon);
            }
            const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.022, 0.026), timberMat);
            crossBar.position.set(endP[0], endP[1] + 0.29, endP[2]);
            crossBar.rotation.y = yaw;
            this.pathsGroup.add(crossBar);
          }

          const cableL = [];
          const cableR = [];
          for (let s = 0; s <= deckSteps; s++) {
            const t = s / deckSteps;
            const x = p0[0] + (p1[0] - p0[0]) * t;
            const z = p0[2] + (p1[2] - p0[2]) * t;
            const baseY = p0[1] + (p1[1] - p0[1]) * t;
            const deckY = baseY - Math.sin(t * Math.PI) * sag + 0.04;
            const cableY = baseY + 0.28 - Math.sin(t * Math.PI) * (sag + 0.16);
            this._bridgeDeckSamples.push({ x, y: deckY + 0.016, z, kind: 'suspension' });

            cableL.push(new THREE.Vector3(x + perpX * 0.11, cableY, z + perpZ * 0.11));
            cableR.push(new THREE.Vector3(x - perpX * 0.11, cableY, z - perpZ * 0.11));

            if (s < deckSteps) {
              const tMid = (s + 0.5) / deckSteps;
              const mx = p0[0] + (p1[0] - p0[0]) * tMid;
              const mz = p0[2] + (p1[2] - p0[2]) * tMid;
              const my = (p0[1] + (p1[1] - p0[1]) * tMid) - Math.sin(tMid * Math.PI) * sag + 0.04;
              const plank = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.018, Math.max(0.055, span / deckSteps * 0.78)), timberMat);
              plank.position.set(mx, my, mz);
              plank.rotation.y = yaw;
              this.pathsGroup.add(plank);
            }
            if (s > 0 && s < deckSteps && s % 2 === 0) {
              const dropLen = Math.max(0.04, cableY - deckY);
              for (const side of [-1, 1]) {
                const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, dropLen, 4), ropeMat);
                hanger.position.set(x + perpX * side * 0.11, deckY + dropLen * 0.5, z + perpZ * side * 0.11);
                this.pathsGroup.add(hanger);
              }
            }
          }
          for (const cPts of [cableL, cableR]) {
            const curve = new THREE.CatmullRomCurve3(cPts);
            const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.0085, 6, false), ropeMat);
            this.pathsGroup.add(cable);
          }
        }
      }
    }
  }

  // === 供 TravelerAI 与沉浸镜头查询的统一拓扑接口 ===
  // 地形雕刻/侵蚀后自动重算已建路径、桥梁与本地建筑贴地高度
  regroundAll() {
    this._rebuildPathsMesh();
    this._rebuildLocalStructuresMesh();
  }

  getAllStructures() {
    if (this.worldStore?.isAuthoritative && Array.isArray(this.worldStore.blueprint?.structures)) {
      return this.worldStore.blueprint.structures;
    }
    return this._localStructures;
  }

  getPOIs() {
    const metaMap = new Map(BUILDER_STRUCTURES.map((m) => [m.assetRef, m]));
    const biome = this.getActiveBiome?.();
    return this.getAllStructures().map((st) => {
      const meta = metaMap.get(st.assetRef);
      const px = Number(st.pos?.[0] || 0);
      const pz = Number(st.pos?.[2] || 0);
      const py = biome ? this._sampleBiomeHeight(biome, px, pz) : Number(st.pos?.[1] || 0.6);
      return {
        uid: st.uid,
        assetRef: st.assetRef,
        poiKind: meta?.poiKind || 'landmark',
        x: px,
        y: py,
        z: pz
      };
    });
  }

  getWalkablePaths() {
    return this._paths;
  }

  sampleDeckHeight(x, z) {
    let best = null;
    let bestDist = 0.22;
    for (const s of this._bridgeDeckSamples) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best ? { y: best.y, onBridge: true, bridgeKind: best.kind } : null;
  }

  update(time, mountainVis) {
    this.builderGroup.visible = mountainVis > 0.03;
    if (this.cursorGroup.visible) {
      const pulse = 1 + Math.sin(time * 5.2) * 0.06;
      this.cursorRing.scale.setScalar(pulse);
    }
  }

  dispose() {
    this._unsub?.();
    this._cancelStrokePreview();
    disposeObject(this.builderGroup);
    disposeObject(this.cursorGroup);
    this.rootGroup?.remove(this.builderGroup);
    this.rootGroup?.remove(this.cursorGroup);
  }
}

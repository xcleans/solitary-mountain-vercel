import * as THREE from 'three';

const MODE_META = {
  raise: { color: 0xf6d58e, radius: 0.56, strength: 0.14 },
  carve: { color: 0x38bdf8, radius: 0.58, strength: -0.15 },
  smooth: { color: 0xa5f3fc, radius: 0.66, strength: 0.48 },
  flatten: { color: 0xfde68a, radius: 0.64, strength: 0.36 },
  erode: { color: 0xd6b888, radius: 0.82, droplets: 72, thermalSteps: 2 },
  terrace: { color: 0xc4b5fd, radius: 0.68, strength: 0.34, stepHeight: 0.22 },
  paint_snow: { color: 0xe8f4ff, radius: 0.64, channel: 'snow', strength: 0.55 },
  paint_moss: { color: 0x4ade80, radius: 0.64, channel: 'moss', strength: 0.55 },
  paint_sand: { color: 0xf6c453, radius: 0.64, channel: 'sand', strength: 0.55 },
  paint_water: { color: 0x22d3ee, radius: 0.62, channel: 'water', strength: 0.62 }
};

// 实时地形雕刻与生态笔刷子系统（60fps 乐观预览 + Undo/Redo + CommandBus 服务端持久化）
export class SculptSystem {
  constructor({ rootGroup, camera, domElement, getActiveBiome, commandBus, worldStore, onStateChange }) {
    this.rootGroup = rootGroup;
    this.camera = camera;
    this.domElement = domElement;
    this.getActiveBiome = getActiveBiome;
    this.commandBus = commandBus;
    this.worldStore = worldStore;
    this.onStateChange = onStateChange || null;

    this.mode = 'off';
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._localPt = new THREE.Vector3();
    this._stroking = false;
    this._strokeBeforeSnap = null;
    this._strokeChanged = false;
    this._flattenTargetY = null;
    this._lastStepMs = 0;

    this._undoStack = [];
    this._redoStack = [];

    // 3D 半透明塑形笔刷光环指示器
    const ringGeo = new THREE.RingGeometry(0.46, 0.54, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this._cursorMat = new THREE.MeshBasicMaterial({
      color: 0xf6d58e,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.cursorRing = new THREE.Mesh(ringGeo, this._cursorMat);
    this.cursorRing.visible = false;
    this.rootGroup.add(this.cursorRing);
  }

  getMode() {
    return this.mode;
  }

  setMode(nextMode = 'off') {
    const valid = nextMode === 'off' || Boolean(MODE_META[nextMode]);
    this.mode = valid ? nextMode : 'off';
    if (this.mode === 'off') {
      this.cursorRing.visible = false;
      this._stroking = false;
    } else {
      const m = MODE_META[this.mode];
      this._cursorMat.color.setHex(m.color);
      this.cursorRing.scale.setScalar(m.radius / 0.5);
    }
    this._notify();
  }

  getHistoryState() {
    return {
      mode: this.mode,
      canUndo: this._undoStack.length > 0,
      canRedo: this._redoStack.length > 0
    };
  }

  clearHistory() {
    this._undoStack.length = 0;
    this._redoStack.length = 0;
    this._notify();
  }

  _notify() {
    this.onStateChange?.(this.getHistoryState());
  }

  _hitTerrain(clientX, clientY) {
    const biome = this.getActiveBiome?.();
    const target = biome?.getSculptTarget?.();
    if (!target?.mesh || !target?.terrainField) return null;

    const rect = this.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this._ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);

    const hits = this._raycaster.intersectObject(target.mesh, false);
    if (!hits.length) return null;
    this._localPt.copy(hits[0].point);
    this.rootGroup.worldToLocal(this._localPt);
    return { biome, terrainField: target.terrainField, point: this._localPt.clone() };
  }

  _applyBrushAt(hit) {
    const m = MODE_META[this.mode];
    if (!m || !hit) return false;
    const { biome, terrainField, point } = hit;
    let changed = false;
    if (this.mode === 'raise' || this.mode === 'carve') {
      changed = terrainField.sculptHeight(point.x, point.z, {
        radius: m.radius,
        strength: m.strength,
        autoWaterOnCarve: true
      });
    } else if (this.mode === 'smooth') {
      changed = terrainField.smoothHeight(point.x, point.z, {
        radius: m.radius,
        strength: m.strength
      });
    } else if (this.mode === 'flatten') {
      if (this._flattenTargetY === null) {
        this._flattenTargetY = terrainField.sampleHeight(point.x, point.z);
      }
      changed = terrainField.flattenHeight(point.x, point.z, {
        radius: m.radius,
        strength: m.strength,
        targetHeight: this._flattenTargetY
      });
    } else if (this.mode === 'erode') {
      changed = terrainField.erodeLocal(point.x, point.z, {
        radius: m.radius,
        droplets: m.droplets,
        thermalSteps: m.thermalSteps
      });
    } else if (this.mode === 'terrace') {
      changed = terrainField.terraceHeight(point.x, point.z, {
        radius: m.radius,
        strength: m.strength,
        stepHeight: m.stepHeight
      });
    } else if (m.channel) {
      changed = terrainField.paintSplat(point.x, point.z, {
        radius: m.radius,
        channel: m.channel,
        strength: m.strength
      });
    }
    if (changed) {
      biome.syncTerrainMesh?.();
    }
    this.cursorRing.position.set(point.x, terrainField.sampleHeight(point.x, point.z) + 0.08, point.z);
    this.cursorRing.visible = true;
    return changed;
  }

  handleHover(clientX, clientY) {
    if (this.mode === 'off') {
      this.cursorRing.visible = false;
      return false;
    }
    const hit = this._hitTerrain(clientX, clientY);
    if (!hit) {
      this.cursorRing.visible = false;
      return false;
    }
    this.cursorRing.position.set(
      hit.point.x,
      hit.terrainField.sampleHeight(hit.point.x, hit.point.z) + 0.08,
      hit.point.z
    );
    this.cursorRing.visible = true;
    return true;
  }

  handlePointerDown(clientX, clientY) {
    if (this.mode === 'off') return false;
    const hit = this._hitTerrain(clientX, clientY);
    if (!hit) return false;

    this._stroking = true;
    this._strokeBeforeSnap = hit.terrainField.snapshot();
    this._flattenTargetY = this.mode === 'flatten' ? hit.terrainField.sampleHeight(hit.point.x, hit.point.z) : null;
    this._strokeChanged = this._applyBrushAt(hit);
    this._lastStepMs = performance.now();
    return true;
  }

  handlePointerMove(clientX, clientY) {
    if (this.mode === 'off') return false;
    if (!this._stroking) {
      this.handleHover(clientX, clientY);
      return false;
    }
    const now = performance.now();
    if (now - this._lastStepMs < 24) return true;
    this._lastStepMs = now;
    const hit = this._hitTerrain(clientX, clientY);
    if (hit) {
      if (this._applyBrushAt(hit)) this._strokeChanged = true;
    }
    return true;
  }

  handlePointerUp() {
    if (!this._stroking) return false;
    this._stroking = false;
    this._flattenTargetY = null;
    const biome = this.getActiveBiome?.();
    const target = biome?.getSculptTarget?.();
    if (this._strokeChanged && target?.terrainField && this._strokeBeforeSnap) {
      const afterSnap = target.terrainField.snapshot();
      this._undoStack.push({ biomeId: biome.id, before: this._strokeBeforeSnap, after: afterSnap });
      if (this._undoStack.length > 40) this._undoStack.shift();
      this._redoStack.length = 0;
      this._persistSnapshot(biome.id, afterSnap);
      biome?.onTerrainSculptSettled?.(target.terrainField.consumeDirtyBounds());
      this._notify();
    }
    this._strokeBeforeSnap = null;
    this._strokeChanged = false;
    return true;
  }

  _persistSnapshot(biomeId, snap) {
    try {
      const pid = this.worldStore?.blueprint?.planetId || localStorage.getItem('fushan_planet_id') || 'local';
      localStorage.setItem(`fushan_sculpt_${pid}_${biomeId}`, JSON.stringify(snap));
    } catch {}

    if (this.commandBus && this.worldStore?.isAuthoritative) {
      this.commandBus.dispatch(
        { type: 'terrain.patchHeight', payload: { grid: 64, data: snap.heightB64 } },
        { recordHistory: false, sync: true }
      ).catch(() => {});
      this.commandBus.dispatch(
        { type: 'terrain.patchSplat', payload: { data: snap.splatB64 } },
        { recordHistory: false, sync: true }
      ).catch(() => {});
    }
  }

  restoreLocalCacheIfPresent(biome) {
    if (!biome?.getSculptTarget) return false;
    const target = biome.getSculptTarget();
    if (!target?.terrainField) return false;
    // 若已有服务端权威增量则以服务端为准，否则恢复本地上次雕刻缓存
    const bp = this.worldStore?.blueprint;
    if (this.worldStore?.isAuthoritative && bp?.biomeId === biome.id && (bp.terrain?.heightDelta?.data || bp.terrain?.splatmap?.data)) {
      biome.applyBlueprint?.(bp);
      return true;
    }
    try {
      const pid = bp?.planetId || localStorage.getItem('fushan_planet_id') || 'local';
      const raw = localStorage.getItem(`fushan_sculpt_${pid}_${biome.id}`);
      if (!raw) return false;
      const snap = JSON.parse(raw);
      target.terrainField.restoreSnapshot(snap);
      biome.syncTerrainMesh?.();
      return true;
    } catch {
      return false;
    }
  }

  undo() {
    const entry = this._undoStack.pop();
    if (!entry) return false;
    const biome = this.getActiveBiome?.();
    const target = biome?.getSculptTarget?.();
    if (!target?.terrainField || biome.id !== entry.biomeId) return false;
    this._redoStack.push(entry);
    target.terrainField.restoreSnapshot(entry.before);
    biome.syncTerrainMesh?.();
    this._persistSnapshot(biome.id, entry.before);
    this._notify();
    return true;
  }

  redo() {
    const entry = this._redoStack.pop();
    if (!entry) return false;
    const biome = this.getActiveBiome?.();
    const target = biome?.getSculptTarget?.();
    if (!target?.terrainField || biome.id !== entry.biomeId) return false;
    this._undoStack.push(entry);
    target.terrainField.restoreSnapshot(entry.after);
    biome.syncTerrainMesh?.();
    this._persistSnapshot(biome.id, entry.after);
    this._notify();
    return true;
  }

  dispose() {
    this.cursorRing.geometry?.dispose();
    this._cursorMat?.dispose();
    this.rootGroup?.remove(this.cursorRing);
  }
}

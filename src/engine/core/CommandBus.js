// 统一指令流总线（CommandBus）：乐观预览 + Undo/Redo 栈 + 服务端权威同步与冲突回滚

function makeId(prefix = 'op') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export class CommandBus {
  constructor({ worldStore, api, maxHistory = 64 } = {}) {
    this.worldStore = worldStore;
    this.api = api;
    this.maxHistory = maxHistory;
    this._undoStack = [];
    this._redoStack = [];
    this._listeners = new Set();
    this._syncInFlight = false;
    this._queued = [];
  }

  on(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _emit(event, payload) {
    for (const fn of this._listeners) {
      try { fn(event, payload); } catch {}
    }
  }

  get canUndo() {
    return this._undoStack.length > 0;
  }

  get canRedo() {
    return this._redoStack.length > 0;
  }

  _applyOpLocally(bp, op) {
    if (!bp || !op) return;
    const { type, payload = {} } = op;
    if (type === 'terrain.setForm' && payload.form) {
      bp.terrain = bp.terrain || {};
      bp.terrain.form = payload.form;
    } else if (type === 'terrain.setTraits') {
      bp.terrain = bp.terrain || {};
      bp.terrain.traits = { ...(bp.terrain.traits || {}), ...payload };
    } else if (type === 'biome.switch' && payload.biomeId) {
      bp.biomeId = payload.biomeId;
    } else if (type === 'structure.place' && payload.uid) {
      bp.structures = Array.isArray(bp.structures) ? bp.structures : [];
      const idx = bp.structures.findIndex((s) => s.uid === payload.uid);
      if (idx >= 0) bp.structures[idx] = payload;
      else bp.structures.push(payload);
    } else if (type === 'structure.remove' && payload.uid) {
      bp.structures = (bp.structures || []).filter((s) => s.uid !== payload.uid);
    } else if (type === 'path.add' && payload.uid) {
      bp.paths = Array.isArray(bp.paths) ? bp.paths : [];
      const idx = bp.paths.findIndex((p) => p.uid === payload.uid);
      if (idx >= 0) bp.paths[idx] = payload;
      else bp.paths.push(payload);
    } else if (type === 'path.remove' && payload.uid) {
      bp.paths = (bp.paths || []).filter((p) => p.uid !== payload.uid);
    }
  }

  async dispatch(op, { inverseOp = null, sync = true, recordHistory = true } = {}) {
    const normalized = {
      opId: op.opId || makeId('op'),
      type: String(op.type || ''),
      payload: op.payload || {}
    };
    const prev = this.worldStore?.patchLocalOptimistic((draft) => {
      this._applyOpLocally(draft, normalized);
    });

    if (recordHistory) {
      this._undoStack.push({ op: normalized, inverseOp, prevSnapshot: prev });
      if (this._undoStack.length > this.maxHistory) this._undoStack.shift();
      this._redoStack.length = 0;
    }

    this._emit('command:applied', { op: normalized });

    if (!sync || !this.api || typeof this.api.mutateWorld !== 'function' || !this.worldStore?.isAuthoritative) {
      return { ok: true, localOnly: true, op: normalized };
    }

    return await this._enqueueSync(normalized, prev);
  }

  async _enqueueSync(op, prevSnapshot) {
    const baseVersion = this.worldStore.version;
    const clientTxId = makeId('tx');
    this._queued.push({ op, prevSnapshot, baseVersion, clientTxId });
    if (this._syncInFlight) return { ok: true, queued: true, op };
    return await this._flushQueue();
  }

  async _flushQueue() {
    this._syncInFlight = true;
    let lastResult = { ok: true };
    try {
      while (this._queued.length > 0) {
        const batch = this._queued.splice(0, 10);
        const baseVersion = this.worldStore.version;
        const clientTxId = batch[batch.length - 1].clientTxId;
        const ops = batch.map((b) => b.op);

        const res = await this.api.mutateWorld({ baseVersion, clientTxId, ops });
        if (res?.ok && res.blueprint) {
          this.worldStore.applyBlueprint(res.blueprint, {
            authoritative: true,
            isOwner: true,
            offlineShell: false
          });
          this._emit('command:synced', { version: res.version, ops });
          lastResult = res;
        } else if (res?.conflict && res.blueprint) {
          // 服务端版本冲突：直接以服务端权威蓝图覆盖回滚
          this.worldStore.applyBlueprint(res.blueprint, {
            authoritative: true,
            isOwner: true,
            offlineShell: false
          });
          this._emit('command:conflict', { error: res.error, blueprint: res.blueprint });
          lastResult = res;
        } else {
          // 校验拒绝：回滚乐观预览
          const firstPrev = batch[0]?.prevSnapshot;
          if (firstPrev) this.worldStore.rollback(firstPrev);
          this._emit('command:rejected', { error: res?.error || 'Mutation rejected', ops });
          lastResult = res || { ok: false, error: 'Mutation rejected' };
        }
      }
    } finally {
      this._syncInFlight = false;
    }
    return lastResult;
  }

  async undo() {
    const entry = this._undoStack.pop();
    if (!entry) return { ok: false, empty: true };
    this._redoStack.push(entry);
    if (entry.inverseOp) {
      return await this.dispatch(entry.inverseOp, { recordHistory: false, sync: true });
    }
    if (entry.prevSnapshot) {
      this.worldStore?.rollback(entry.prevSnapshot);
      this._emit('command:undo', { op: entry.op });
    }
    return { ok: true, localRollback: true };
  }

  async redo() {
    const entry = this._redoStack.pop();
    if (!entry) return { ok: false, empty: true };
    this._undoStack.push(entry);
    return await this.dispatch(entry.op, { recordHistory: false, sync: true });
  }
}

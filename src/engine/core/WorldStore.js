// 响应式世界状态仓：无缝桥接现有 state，并承接服务端权威 Blueprint 与离线防复制边界

export class WorldStore {
  constructor(legacyState = {}) {
    this.legacyState = legacyState;
    this._blueprint = null;
    this._authoritative = false;
    this._isOwner = false;
    this._offlineShell = true;
    this._listeners = new Set();
  }

  get blueprint() {
    return this._blueprint;
  }

  get version() {
    return Number(this._blueprint?.version || 0);
  }

  get biomeId() {
    return this._blueprint?.biomeId || 'mountain';
  }

  get isAuthoritative() {
    return this._authoritative;
  }

  get isOfflineShell() {
    return this._offlineShell;
  }

  get isOwner() {
    return this._isOwner;
  }

  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(eventType, detail = {}) {
    const snap = this.getSnapshot();
    for (const fn of this._listeners) {
      try { fn(eventType, snap, detail); } catch {}
    }
  }

  getSnapshot() {
    return {
      blueprint: this._blueprint,
      version: this.version,
      biomeId: this.biomeId,
      isAuthoritative: this._authoritative,
      isOfflineShell: this._offlineShell,
      isOwner: this._isOwner
    };
  }

  applyBlueprint(blueprint, { authoritative = true, isOwner = false, offlineShell = false } = {}) {
    if (!blueprint || typeof blueprint !== 'object') return;
    this._blueprint = blueprint;
    this._authoritative = Boolean(authoritative);
    this._isOwner = Boolean(isOwner);
    this._offlineShell = Boolean(offlineShell);

    // 同步回写兼容 state（保证旧 UI 与渲染器无感联动）
    if (blueprint.terrain?.form && this.legacyState) {
      this.legacyState.mountainForm = blueprint.terrain.form;
    }
    if (blueprint.terrain?.traits && this.legacyState) {
      this.legacyState.traits = blueprint.terrain.traits;
    }
    this._emit('blueprint:updated', { authoritative, isOwner, offlineShell });
  }

  async hydrateFromServer(api, { planetId, seed } = {}) {
    if (!api || typeof api.getWorldBlueprint !== 'function') {
      this._offlineShell = true;
      this._authoritative = false;
      this._emit('blueprint:offline');
      return this.getSnapshot();
    }
    const res = await api.getWorldBlueprint({ planetId, seed });
    if (res?.ok && res.blueprint) {
      this.applyBlueprint(res.blueprint, {
        authoritative: !res.offlineShell,
        isOwner: Boolean(res.isOwner),
        offlineShell: Boolean(res.offlineShell)
      });
    } else {
      this._offlineShell = true;
      this._authoritative = false;
      this._emit('blueprint:offline');
    }
    return this.getSnapshot();
  }

  patchLocalOptimistic(mutatorFn) {
    if (!this._blueprint || typeof mutatorFn !== 'function') return null;
    const prev = JSON.parse(JSON.stringify(this._blueprint));
    const draft = JSON.parse(JSON.stringify(this._blueprint));
    mutatorFn(draft);
    this._blueprint = draft;
    this._emit('blueprint:optimistic', { prev });
    return prev;
  }

  rollback(prevBlueprint) {
    if (!prevBlueprint) return;
    this._blueprint = prevBlueprint;
    this._emit('blueprint:rollback');
  }
}

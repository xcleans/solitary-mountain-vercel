import * as THREE from 'three';
import { disposeObject } from '../dispose.js';

// 私有 R2 资产流式挂载子系统：仅在线获得服务端权威蓝图后按需解密并挂载；离线/无后端严格清空（防复制边界）
export class VaultAssetMountSystem {
  constructor({ rootGroup, worldStore, assetVault, isMobile = false }) {
    this.rootGroup = rootGroup;
    this.worldStore = worldStore;
    this.assetVault = assetVault;
    this.isMobile = Boolean(isMobile);

    this.vaultGroup = new THREE.Group();
    this.vaultGroup.name = 'VaultMountedAssets';
    this.rootGroup.add(this.vaultGroup);

    this._mounted = [];
    this._mountEpoch = 0;
    this._sampleHeight = null;
    this._disposed = false;

    this._unsub = this.worldStore?.subscribe((eventType, snap) => {
      if (eventType === 'blueprint:updated' || eventType === 'blueprint:optimistic' || eventType === 'blueprint:rollback') {
        this.syncFromSnapshot(snap);
      } else if (eventType === 'blueprint:offline') {
        this.clearMounted();
      }
    });
  }

  setHeightSampler(fn) {
    this._sampleHeight = typeof fn === 'function' ? fn : null;
  }

  clearMounted() {
    this._mountEpoch++;
    while (this.vaultGroup.children.length > 0) {
      const child = this.vaultGroup.children[0];
      disposeObject(child);
      this.vaultGroup.remove(child);
    }
    this._mounted = [];
  }

  async syncFromSnapshot(snap) {
    if (this._disposed) return;
    // 防复制硬边界：离线壳或非权威蓝图绝不挂载私有资产
    if (!snap || snap.isOfflineShell || !snap.isAuthoritative || !snap.blueprint) {
      this.clearMounted();
      return;
    }

    const bp = snap.blueprint;
    const epoch = ++this._mountEpoch;
    const structures = Array.isArray(bp.structures) ? bp.structures : [];
    const relicSlots = Array.isArray(bp.relicSlots) ? bp.relicSlots : [];

    const refs = [
      ...structures.map((s) => s?.assetRef),
      ...relicSlots.map((r) => r?.assetRef)
    ].filter(Boolean);

    if (!refs.length || !this.assetVault) {
      this.clearMounted();
      return;
    }

    try {
      await this.assetVault.prefetch(refs, { planetId: bp.planetId, parse: true });
    } catch {
      // 网络失败或鉴权拒绝时保持基础轮廓壳，不报错阻断主场景
      if (epoch === this._mountEpoch) this.clearMounted();
      return;
    }

    if (this._disposed || epoch !== this._mountEpoch) return;

    while (this.vaultGroup.children.length > 0) {
      const child = this.vaultGroup.children[0];
      disposeObject(child);
      this.vaultGroup.remove(child);
    }
    this._mounted = [];

    for (const st of structures) {
      if (!st?.assetRef) continue;
      const gltf = this.assetVault.getCached(st.assetRef);
      if (!gltf?.scene) continue;
      const clone = gltf.scene.clone(true);
      const [px, py, pz] = Array.isArray(st.pos) ? st.pos : [0, 1.2, 0];
      const groundY = this._sampleHeight ? this._sampleHeight(px, pz) : py;
      const finalY = Number.isFinite(groundY) && Math.abs(groundY) < 4.5 ? groundY : py;
      clone.position.set(px, finalY, pz);
      clone.rotation.y = Number(st.rotY || 0);
      clone.scale.setScalar(Number(st.scale || 1));
      if (!this.isMobile) {
        clone.traverse((o) => {
          if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
        });
      }
      clone.userData = { vaultUid: st.uid, assetRef: st.assetRef, kind: 'structure' };
      this.vaultGroup.add(clone);
      this._mounted.push({ obj: clone, kind: 'structure', baseY: finalY, phase: this._mounted.length * 1.1 });
    }

    for (let i = 0; i < relicSlots.length; i++) {
      const rs = relicSlots[i];
      if (!rs?.assetRef) continue;
      const gltf = this.assetVault.getCached(rs.assetRef);
      if (!gltf?.scene) continue;
      const clone = gltf.scene.clone(true);
      const angle = (Number(rs.slot || i) * 1.37) + 0.6;
      const rad = 0.85 + (i % 3) * 0.28;
      const px = Math.cos(angle) * rad;
      const pz = Math.sin(angle) * rad;
      const groundY = this._sampleHeight ? this._sampleHeight(px, pz) : 1.1;
      const baseY = (Number.isFinite(groundY) ? groundY : 1.0) + 0.28;
      clone.position.set(px, baseY, pz);
      clone.userData = { relicId: rs.relicId, assetRef: rs.assetRef, kind: 'relic' };
      this.vaultGroup.add(clone);
      this._mounted.push({ obj: clone, kind: 'relic', baseY, phase: i * 0.9 });
    }
  }

  update(time, mountainVis) {
    this.vaultGroup.visible = mountainVis > 0.03 && this._mounted.length > 0;
    if (!this.vaultGroup.visible) return;
    for (const item of this._mounted) {
      if (item.kind === 'relic') {
        item.obj.rotation.y = time * 0.65 + item.phase;
        item.obj.position.y = item.baseY + Math.sin(time * 2.1 + item.phase) * 0.06;
      }
    }
  }

  dispose() {
    this._disposed = true;
    this._unsub?.();
    this.clearMounted();
    this.rootGroup?.remove(this.vaultGroup);
  }
}

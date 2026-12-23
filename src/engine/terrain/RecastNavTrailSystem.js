import * as THREE from 'three';

let recastInitPromise = null;
let recastMods = null;

// 按需懒加载 Recast & Detour WASM（零首屏包体增量）
async function ensureRecastLoaded() {
  if (recastMods) return recastMods;
  if (!recastInitPromise) {
    recastInitPromise = Promise.all([
      import('recast-navigation'),
      import('@recast-navigation/three')
    ]).then(async ([core, threeHelper]) => {
      await core.init();
      recastMods = { core, threeHelper };
      return recastMods;
    });
  }
  return recastInitPromise;
}

// 活体山道动态 Recast WASM 导航系统：
// 山体雕刻/侵蚀形变后，自动从最新山体网格重烘焙 Recast NavMesh，
// 支持任意两点真实坡度避障寻路，并实时重算被地形改动影响的步行山径。
export class RecastNavTrailSystem {
  constructor() {
    this.navMesh = null;
    this.navMeshQuery = null;
    this.ready = false;
    this._baking = false;
    this._bakeCount = 0;
  }

  async bakeFromMesh(terrainMesh, opts = {}) {
    if (!terrainMesh?.geometry || this._baking) return false;
    this._baking = true;
    try {
      const { core, threeHelper } = await ensureRecastLoaded();
      terrainMesh.updateMatrixWorld(true);

      const { success, navMesh } = threeHelper.threeToSoloNavMesh([terrainMesh], {
        cs: opts.cs ?? 0.06,
        ch: opts.ch ?? 0.03,
        walkableSlopeAngle: opts.walkableSlopeAngle ?? 64,
        walkableHeight: opts.walkableHeight ?? 2,
        walkableClimb: opts.walkableClimb ?? 4,
        walkableRadius: opts.walkableRadius ?? 0,
        minRegionArea: opts.minRegionArea ?? 2,
        mergeRegionArea: opts.mergeRegionArea ?? 8
      });

      if (success && navMesh) {
        if (this.navMesh) {
          try { this.navMesh.destroy(); } catch {}
        }
        this.navMesh = navMesh;
        this.navMeshQuery = new core.NavMeshQuery(navMesh);
        this.ready = true;
        this._bakeCount++;
        return true;
      }
      return false;
    } catch (err) {
      console.warn('[RecastNavTrailSystem] NavMesh bake skipped:', err?.message || err);
      return false;
    } finally {
      this._baking = false;
    }
  }

  // 在 Recast NavMesh 上计算避开陡崖/深坑的真实可通行路径
  computePath(start, end) {
    if (!this.ready || !this.navMeshQuery) return null;
    try {
      const halfExtents = { x: 0.85, y: 2.0, z: 0.85 };
      const sRaw = { x: Number(start.x || 0), y: Number(start.y || 0), z: Number(start.z || 0) };
      const eRaw = { x: Number(end.x || 0), y: Number(end.y || 0), z: Number(end.z || 0) };
      const sSnap = this.navMeshQuery.findClosestPoint(sRaw, { halfExtents });
      const eSnap = this.navMeshQuery.findClosestPoint(eRaw, { halfExtents });
      const res = this.navMeshQuery.computePath(
        sSnap?.success ? sSnap.point : sRaw,
        eSnap?.success ? eSnap.point : eRaw,
        { halfExtents }
      );
      if (res?.success && Array.isArray(res.path) && res.path.length >= 2) {
        return res.path.map((p) => new THREE.Vector3(p.x, p.y, p.z));
      }
    } catch {}
    return null;
  }

  // 用 Recast NavMesh 对被地形雕刻阻断的地面石阶路段做平滑重绕行
  refineTrailEdgesWithNavMesh(trail, livingField, dirtyBounds = null) {
    if (!this.ready || !trail?.edges || !livingField) return 0;
    let rerouted = 0;

    for (const edge of trail.edges) {
      if (edge.kind !== 'stone_steps' || !Array.isArray(edge.pts) || edge.pts.length < 3) continue;

      // 若指定脏区域，仅检查经过脏区域的边，避免无谓重算
      if (dirtyBounds) {
        const hitsDirty = edge.pts.some((p) =>
          p.x >= dirtyBounds.minX - 0.35 && p.x <= dirtyBounds.maxX + 0.35 &&
          p.z >= dirtyBounds.minZ - 0.35 && p.z <= dirtyBounds.maxZ + 0.35
        );
        if (!hitsDirty) continue;
      }

      // 检测该段路线上是否因雕刻出现陡壁（slope > 1.25）或落水凹坑
      let needsReroute = false;
      for (let i = 1; i < edge.pts.length - 1; i++) {
        const p = edge.pts[i];
        const info = livingField.sampleSlope ? livingField.sampleSlope(p.x, p.z) : { slope: 0 };
        const waterD = livingField.sampleWaterDepth ? livingField.sampleWaterDepth(p.x, p.z) : 0;
        if (info.slope > 1.25 || waterD > 0.14) {
          needsReroute = true;
          break;
        }
      }
      if (!needsReroute) continue;

      const startPt = edge.pts[0];
      const endPt = edge.pts[edge.pts.length - 1];
      const navPts = this.computePath(startPt, endPt);
      if (!navPts || navPts.length < 2) continue;

      // 使用 Catmull-Rom 柔化 Recast 折线，并重新贴合统一高度场
      const curve = new THREE.CatmullRomCurve3(navPts);
      const sampled = curve.getPoints(Math.max(10, Math.min(28, navPts.length * 3)));
      const grounded = sampled.map((v) => {
        const y = livingField.sampleSurfaceY(v.x, v.z, 3);
        return new THREE.Vector3(v.x, y + 0.014, v.z);
      });

      const cumLen = [0];
      for (let i = 1; i < grounded.length; i++) {
        cumLen.push(cumLen[i - 1] + grounded[i].distanceTo(grounded[i - 1]));
      }
      const totalLen = Math.max(0.001, cumLen[cumLen.length - 1]);
      edge.pts = grounded;
      edge.cumLen = cumLen;
      edge.totalLen = totalLen;
      edge.sampleAt = (uRaw) => {
        const u = Math.max(0, Math.min(1, uRaw));
        const targetD = u * totalLen;
        let idx = 0;
        while (idx < cumLen.length - 2 && cumLen[idx + 1] < targetD) idx++;
        const segD = Math.max(1e-5, cumLen[idx + 1] - cumLen[idx]);
        const t = (targetD - cumLen[idx]) / segD;
        const a = grounded[idx];
        const b = grounded[idx + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const tLen = Math.hypot(dx, dz) || 1;
        return {
          x: a.x + dx * t,
          y: a.y + dy * t,
          z: a.z + dz * t,
          tx: dx / tLen,
          ty: dy / tLen,
          tz: dz / tLen
        };
      };
      rerouted++;
    }
    return rerouted;
  }

  getStats() {
    return { ready: this.ready, bakeCount: this._bakeCount };
  }

  dispose() {
    if (this.navMesh) {
      try { this.navMesh.destroy(); } catch {}
    }
    this.navMesh = null;
    this.navMeshQuery = null;
    this.ready = false;
  }
}

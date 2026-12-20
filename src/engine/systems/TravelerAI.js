import * as THREE from 'three';
import { disposeObject } from '../dispose.js';

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

// 寻路路径构造器：优先贴合用户修建的石板路与桥梁，其次按地形等高线平滑分段
export function buildTravelerWaypoints({ start, goal, paths = [] }) {
  const sx = Number(start?.x || 0);
  const sz = Number(start?.z || 0);
  const gx = Number(goal?.x || 0);
  const gz = Number(goal?.z || 0);
  const directDist = Math.hypot(gx - sx, gz - sz);
  if (directDist < 0.06) return [{ x: gx, z: gz }];

  // 查找是否有一条玩家修筑的小路/桥梁同时靠近起点与终点
  let bestRoute = null;
  let bestScore = directDist * 1.18;

  for (const p of paths) {
    const pts = p?.points || [];
    if (pts.length < 2) continue;
    let sIdx = 0;
    let gIdx = 0;
    let sMin = Infinity;
    let gMin = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const ds = Math.hypot(pts[i][0] - sx, pts[i][2] - sz);
      const dg = Math.hypot(pts[i][0] - gx, pts[i][2] - gz);
      if (ds < sMin) { sMin = ds; sIdx = i; }
      if (dg < gMin) { gMin = dg; gIdx = i; }
    }
    if (sIdx !== gIdx && sMin < 0.95 && gMin < 0.95) {
      const dir = gIdx > sIdx ? 1 : -1;
      let pathLen = sMin + gMin;
      const segPts = [];
      for (let k = sIdx; k !== gIdx + dir; k += dir) {
        segPts.push({ x: pts[k][0], z: pts[k][2], onPath: true });
        if (k !== sIdx) {
          const prev = pts[k - dir];
          pathLen += Math.hypot(pts[k][0] - prev[0], pts[k][2] - prev[2]);
        }
      }
      // 有桥梁时给予偏好加权，鼓励旅人走桥过河/跨谷
      const bridgeBonus = (p.bridges?.length || 0) > 0 ? 0.72 : 0.88;
      if (pathLen * bridgeBonus < bestScore) {
        bestScore = pathLen * bridgeBonus;
        bestRoute = [...segPts, { x: gx, z: gz }];
      }
    }
  }

  if (bestRoute) return bestRoute;

  const steps = Math.max(2, Math.min(14, Math.ceil(directDist / 0.24)));
  const out = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    out.push({
      x: sx + (gx - sx) * t,
      z: sz + (gz - sz) * t
    });
  }
  return out;
}

// 闲置自主生态目标决策：优先烤营火 -> 茶室/古亭小憩 -> 过桥散步 -> 悬崖远眺星海
export function pickAutonomousGoal({ pois = [], paths = [], currentPos = { x: 0, z: 0 }, rng = Math.random }) {
  const warmth = pois.filter((p) => p.poiKind === 'warmth');
  const rests = pois.filter((p) => p.poiKind === 'rest');
  const roll = rng();

  if (warmth.length > 0 && roll < 0.42) {
    const pick = warmth[Math.floor(rng() * warmth.length)];
    const a = rng() * Math.PI * 2;
    return {
      x: pick.x + Math.cos(a) * 0.34,
      z: pick.z + Math.sin(a) * 0.34,
      lookAt: { x: pick.x, z: pick.z },
      activity: 'warm_fire',
      duration: 6.5 + rng() * 3.0
    };
  }

  if (rests.length > 0 && roll < 0.72) {
    const pick = rests[Math.floor(rng() * rests.length)];
    const a = rng() * Math.PI * 2;
    return {
      x: pick.x + Math.cos(a) * 0.38,
      z: pick.z + Math.sin(a) * 0.38,
      lookAt: { x: pick.x, z: pick.z },
      activity: 'rest_porch',
      duration: 5.5 + rng() * 2.5
    };
  }

  if (paths.length > 0 && roll < 0.86) {
    const p = paths[Math.floor(rng() * paths.length)];
    const pts = p?.points || [];
    if (pts.length >= 2) {
      const targetPt = rng() > 0.5 ? pts[pts.length - 1] : pts[0];
      return {
        x: targetPt[0],
        z: targetPt[2],
        lookAt: null,
        activity: 'stroll_path',
        duration: 3.5 + rng() * 2.0
      };
    }
  }

  // 悬崖边缘远眺星海
  const rimAngle = Math.atan2(currentPos.z || 0.2, currentPos.x || 0.6) + 0.8 + rng() * 1.9;
  const rimR = 1.35 + rng() * 0.42;
  const tx = Math.cos(rimAngle) * rimR;
  const tz = Math.sin(rimAngle) * rimR;
  return {
    x: tx,
    z: tz,
    lookAt: { x: tx * 2.4, z: tz * 2.4 },
    activity: 'gaze_cosmos',
    duration: 5.5 + rng() * 3.0
  };
}

// 活体微缩旅人 AI：点地寻路 + 踏雪脚印 + 涉水涟漪 + 悬崖滑翔 + 闲置烤火/观星自主行为
export class TravelerAI {
  constructor({ rootGroup, getActiveBiome, getBuilderSystem, getMicroWorld }) {
    this.rootGroup = rootGroup;
    this.getActiveBiome = getActiveBiome;
    this.getBuilderSystem = getBuilderSystem;
    this.getMicroWorld = getMicroWorld;

    this.pos = new THREE.Vector3(0.75, 0.8, 0.45);
    this.yaw = 0;
    this.waypoints = [];
    this.active = false;
    this.isGliding = false;
    this.activity = 'idle'; // 'idle' | 'walking' | 'warm_fire' | 'rest_porch' | 'gaze_cosmos' | 'stroll_path'
    this.activityTimer = 0;
    this.activityLookAt = null;
    this.idleSec = 0;
    this._pendingActivity = null;
    this._stepDistAccum = 0;
    this._fxGroup = new THREE.Group();
    this._fxGroup.name = 'TravelerContextVfx';
    this.rootGroup.add(this._fxGroup);
    this._fxParticles = [];
    this._beacon = null;

    this._buildTargetBeacon();
  }

  _buildTargetBeacon() {
    const geo = new THREE.RingGeometry(0.08, 0.12, 24);
    geo.rotateX(-Math.PI / 2);
    this._beaconMat = new THREE.MeshBasicMaterial({
      color: 0xf6d58e,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this._beacon = new THREE.Mesh(geo, this._beaconMat);
    this._beacon.visible = false;
    this._fxGroup.add(this._beacon);
  }

  _sampleGround(x, z) {
    const biome = this.getActiveBiome?.();
    let terrainY = 0.5;
    if (biome?._activeField?.sampleSurfaceY) {
      terrainY = biome._activeField.sampleSurfaceY(x, z, 4);
    } else if (typeof biome?.sampleHeight === 'function') {
      terrainY = biome.sampleHeight(x, z);
    }
    const deck = this.getBuilderSystem?.()?.sampleDeckHeight?.(x, z);
    const groundY = deck ? Math.max(terrainY, deck.y) : terrainY;

    let snowWeight = 0;
    let waterWeight = 0;
    const tf = biome?.getSculptTarget?.()?.terrainField || biome?.terrainField;
    if (tf?.splatRgba && typeof tf.worldToGrid === 'function') {
      const { gx, gz } = tf.worldToGrid(x, z);
      const ix = Math.round(gx);
      const iz = Math.round(gz);
      const base = (iz * tf.grid + ix) * 4;
      snowWeight = tf.splatRgba[base + 1] / 255;
      waterWeight = tf.splatRgba[base + 3] / 255;
    }
    if (biome?.id === 'island' && terrainY < 0.12) waterWeight = Math.max(waterWeight, 0.85);
    return { groundY, terrainY, onBridge: Boolean(deck?.onBridge), snowWeight, waterWeight };
  }

  syncStartFromMicroWorld() {
    const mw = this.getMicroWorld?.();
    const p = mw?.getCompanionPosition?.();
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
      this.pos.set(p.x, p.y, p.z);
    } else {
      const s = this._sampleGround(this.pos.x, this.pos.z);
      this.pos.y = s.groundY;
    }
  }

  commandTo(x, z, { showBeacon = true } = {}) {
    const clampedR = Math.hypot(x, z);
    if (clampedR > 2.35) {
      const k = 2.35 / clampedR;
      x *= k;
      z *= k;
    }
    if (!this.active) this.syncStartFromMicroWorld();
    const paths = this.getBuilderSystem?.()?.getWalkablePaths?.() || [];
    this.waypoints = buildTravelerWaypoints({
      start: { x: this.pos.x, z: this.pos.z },
      goal: { x, z },
      paths
    });
    this.active = true;
    this.activity = 'walking';
    this.activityTimer = 0;
    this.activityLookAt = null;
    this._pendingActivity = null;
    this.idleSec = 0;

    if (showBeacon && this._beacon) {
      const g = this._sampleGround(x, z);
      this._beacon.position.set(x, g.groundY + 0.03, z);
      this._beacon.scale.setScalar(0.6);
      this._beacon.visible = true;
      this._beaconMat.opacity = 0.92;
    }
    return this.waypoints.length;
  }

  _spawnSurfaceFx(kind, x, y, z) {
    if (this._fxParticles.length > 26) {
      const oldest = this._fxParticles.shift();
      disposeObject(oldest.mesh);
      this._fxGroup.remove(oldest.mesh);
    }
    if (kind === 'water') {
      const geo = new THREE.RingGeometry(0.025, 0.042, 16);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xbae6fd, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y + 0.02, z);
      this._fxGroup.add(mesh);
      this._fxParticles.push({ mesh, mat, kind, age: 0, maxAge: 0.75 });
    } else if (kind === 'snow') {
      const geo = new THREE.CircleGeometry(0.032, 10);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf8fafc, transparent: true, opacity: 0.62, depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y + 0.014, z);
      this._fxGroup.add(mesh);
      this._fxParticles.push({ mesh, mat, kind, age: 0, maxAge: 1.6 });
    } else if (kind === 'glide') {
      const geo = new THREE.SphereGeometry(0.018, 6, 6);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfde68a, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y + 0.12, z);
      this._fxGroup.add(mesh);
      this._fxParticles.push({ mesh, mat, kind, age: 0, maxAge: 0.55 });
    }
  }

  getPosition() {
    return this.pos.clone();
  }

  update(dt = 0.016, { mountainVis = 1, isHome = true, focusActive = false } = {}) {
    this._fxGroup.visible = isHome && mountainVis > 0.04;
    if (!this._fxGroup.visible) return null;

    // 淡出目标信标与地形脚步粒子
    if (this._beacon?.visible) {
      this._beacon.scale.addScalar(dt * 0.9);
      this._beaconMat.opacity = Math.max(0, this._beaconMat.opacity - dt * 0.95);
      if (this._beaconMat.opacity <= 0.01) this._beacon.visible = false;
    }

    for (let i = this._fxParticles.length - 1; i >= 0; i--) {
      const p = this._fxParticles[i];
      p.age += dt;
      const ratio = p.age / p.maxAge;
      if (ratio >= 1) {
        disposeObject(p.mesh);
        this._fxGroup.remove(p.mesh);
        this._fxParticles.splice(i, 1);
        continue;
      }
      if (p.kind === 'water') {
        p.mesh.scale.setScalar(1 + ratio * 2.8);
        p.mat.opacity = 0.72 * (1 - ratio);
      } else if (p.kind === 'snow') {
        p.mat.opacity = 0.62 * (1 - ratio);
      } else if (p.kind === 'glide') {
        p.mesh.position.y += dt * 0.06;
        p.mat.opacity = 0.78 * (1 - ratio);
      }
    }

    const biome = this.getActiveBiome?.();
    const builder = this.getBuilderSystem?.();
    const hasCustomWorldContent = (builder?.getPOIs?.().length || 0) > 1 || (builder?.getWalkablePaths?.().length || 0) > 0;
    const shouldAutoTakeover = biome && (biome.id !== 'mountain' || hasCustomWorldContent);

    if (!this.active) {
      if (shouldAutoTakeover) {
        this.syncStartFromMicroWorld();
        this.active = true;
        this.idleSec = 3.2;
      } else {
        return null;
      }
    }

    if (focusActive) {
      return {
        active: true,
        x: this.pos.x,
        y: this.pos.y,
        z: this.pos.z,
        yaw: this.yaw,
        isMoving: false,
        isSitting: true,
        isGliding: false
      };
    }

    let isMoving = false;
    let isSitting = false;

    if (this.waypoints.length > 0) {
      const target = this.waypoints[0];
      const dx = target.x - this.pos.x;
      const dz = target.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      const speed = this.isGliding ? 0.68 : 0.44;
      const step = Math.min(dist, speed * dt);

      if (dist > 0.03) {
        this.pos.x += (dx / dist) * step;
        this.pos.z += (dz / dist) * step;
        const desiredYaw = Math.atan2(-dz, dx);
        this.yaw = lerpAngle(this.yaw, desiredYaw, Math.min(1, dt * 8.5));
        isMoving = true;
        this._stepDistAccum += step;
      }

      const surf = this._sampleGround(this.pos.x, this.pos.z);
      // 悬崖落差检测 → 自动展开星绸滑翔翼平滑滑降！
      if (this.pos.y - surf.groundY > 0.24) {
        this.isGliding = true;
      }
      if (this.isGliding) {
        this.pos.y = Math.max(surf.groundY, this.pos.y - dt * 0.56);
        if (this._stepDistAccum > 0.12) {
          this._stepDistAccum = 0;
          this._spawnSurfaceFx('glide', this.pos.x, this.pos.y, this.pos.z);
        }
        if (this.pos.y <= surf.groundY + 0.02) {
          this.pos.y = surf.groundY;
          this.isGliding = false;
        }
      } else {
        this.pos.y += (surf.groundY - this.pos.y) * Math.min(1, dt * 12);
        if (this._stepDistAccum > 0.17) {
          this._stepDistAccum = 0;
          if (!surf.onBridge && surf.waterWeight > 0.30) {
            this._spawnSurfaceFx('water', this.pos.x, surf.groundY, this.pos.z);
          } else if (!surf.onBridge && surf.snowWeight > 0.35) {
            this._spawnSurfaceFx('snow', this.pos.x, surf.groundY, this.pos.z);
          }
        }
      }

      if (dist <= 0.05) {
        this.waypoints.shift();
        if (this.waypoints.length === 0) {
          if (this._pendingActivity) {
            this.activity = this._pendingActivity.activity;
            this.activityTimer = this._pendingActivity.duration;
            this.activityLookAt = this._pendingActivity.lookAt;
            this._pendingActivity = null;
          } else {
            this.activity = 'idle';
            this.idleSec = 0;
          }
        }
      }
    } else {
      // 抵达 POI 后的烤火/小憩/观星行为，或闲置超 5.5 秒后自主选点
      const surf = this._sampleGround(this.pos.x, this.pos.z);
      this.pos.y += (surf.groundY - this.pos.y) * Math.min(1, dt * 8);
      this.isGliding = false;

      if (this.activityTimer > 0) {
        this.activityTimer = Math.max(0, this.activityTimer - dt);
        isSitting = this.activity === 'warm_fire' || this.activity === 'rest_porch';
        if (this.activityLookAt) {
          const lx = this.activityLookAt.x - this.pos.x;
          const lz = this.activityLookAt.z - this.pos.z;
          this.yaw = lerpAngle(this.yaw, Math.atan2(-lz, lx), Math.min(1, dt * 4.0));
        }
        if (this.activityTimer === 0) {
          this.activity = 'idle';
          this.idleSec = 2.0;
        }
      } else {
        this.idleSec += dt;
        if (this.idleSec >= 5.5) {
          this.idleSec = 0;
          const pois = builder?.getPOIs?.() || [];
          const paths = builder?.getWalkablePaths?.() || [];
          const goal = pickAutonomousGoal({ pois, paths, currentPos: this.pos });
          this._pendingActivity = goal;
          this.waypoints = buildTravelerWaypoints({
            start: { x: this.pos.x, z: this.pos.z },
            goal: { x: goal.x, z: goal.z },
            paths
          });
          this.activity = 'walking';
        }
      }
    }

    return {
      active: true,
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      yaw: this.yaw,
      isMoving,
      isSitting,
      isGliding: this.isGliding,
      activity: this.activity
    };
  }

  dispose() {
    disposeObject(this._fxGroup);
    this.rootGroup?.remove(this._fxGroup);
    this._fxParticles = [];
  }
}

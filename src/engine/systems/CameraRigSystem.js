import * as THREE from 'three';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 8 级广域对数轨道相机 + 「降落岛心」第一人称/贴地沉浸镜头子系统
export class CameraRigSystem {
  constructor() {
    const initAspect = typeof innerWidth !== 'undefined' ? innerWidth / Math.max(1, innerHeight) : 16 / 9;
    this.camera = new THREE.PerspectiveCamera(initAspect < 0.85 ? 56 : 42, initAspect, 0.15, 32000);
    this.entryEase = 0.0;

    // 「降落岛心」沉浸视角平滑插值态
    this.immersionTarget = 0.0;
    this.immersionBlend = 0.0;
    this.immersionAnchor = new THREE.Vector3(0.75, 0.85, 0.85);
    this.immersionTargetAnchor = new THREE.Vector3(0.75, 0.85, 0.85);
    this.immersionYaw = 0.45;
    this.immersionPitch = 0.22;

    this._orbitPos = new THREE.Vector3();
    this._orbitLook = new THREE.Vector3();
    this._eyePos = new THREE.Vector3();
    this._eyeLook = new THREE.Vector3();
    this._finalPos = new THREE.Vector3();
    this._finalLook = new THREE.Vector3();
  }

  triggerEntryGlide() {
    this.entryEase = 0.0;
  }

  enterImmersion({ x = 0.72, y = 0.65, z = 0.88, yaw = null } = {}) {
    this.immersionTargetAnchor.set(x, y + 0.34, z);
    if (this.immersionBlend < 0.05) {
      this.immersionAnchor.copy(this.immersionTargetAnchor);
    }
    this.immersionYaw = Number.isFinite(yaw) ? yaw : Math.atan2(-x, -z);
    this.immersionPitch = 0.20;
    this.immersionTarget = 1.0;
  }

  moveImmersionAnchor(x, y, z) {
    this.immersionTargetAnchor.set(x, y + 0.34, z);
  }

  exitImmersion() {
    this.immersionTarget = 0.0;
  }

  isImmersionActive() {
    return this.immersionTarget > 0.5 || this.immersionBlend > 0.02;
  }

  isImmersionTargetOn() {
    return this.immersionTarget > 0.5;
  }

  panImmersion(dYaw, dPitch) {
    this.immersionYaw += dYaw;
    this.immersionPitch = Math.max(-0.38, Math.min(1.18, this.immersionPitch + dPitch));
  }

  resize(width = innerWidth, height = innerHeight) {
    const aspect = width / Math.max(1, height);
    const baseFov = aspect < 0.85 ? 56 : 42;
    const immFov = aspect < 0.85 ? 66 : 58;
    const e = this.immersionBlend * this.immersionBlend * (3 - 2 * this.immersionBlend);
    this.camera.fov = baseFov + (immFov - baseFov) * e;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update({ state, microVis, mountainVis, peakY, starMat, rootOffsetY = 0, dt = 0.016 }) {
    const sl = state.scaleLog;
    if (this.entryEase < 1) {
      this.entryEase = Math.min(1, this.entryEase + 0.018);
    }
    const easeOut = 1 - Math.pow(1 - this.entryEase, 3);
    const entryDistBoost = (1 - easeOut) * 3.4;
    const entryPitchBoost = (1 - easeOut) * 0.2;

    const w = typeof innerWidth !== 'undefined' ? innerWidth : 1280;
    const h = typeof innerHeight !== 'undefined' ? innerHeight : 720;
    const aspect = w / Math.max(1, h);
    const portraitDistFactor = aspect < 0.85 ? 1.12 : 1.0;
    const zoomSlope = sl > 0 ? 1.14 : 0.96;
    const rawDist = 9.8 * portraitDistFactor * Math.exp(-sl * zoomSlope) + entryDistBoost;
    const dist = Math.max(1.2, rawDist);
    const pitchClamped = Math.max(-0.52, Math.min(1.46, state.pitch + entryPitchBoost));
    const panBlend = smoothstep(-0.85, -1.55, sl);
    const lookX = state.panX * panBlend;
    const lookZ = state.panZ * panBlend;
    const lookY = (state.panY || 0) * panBlend + (-0.18 * (1 - microVis) + peakY * 0.62 * microVis) * mountainVis;

    this._orbitPos.set(
      lookX + Math.sin(state.yaw) * Math.cos(pitchClamped) * dist,
      lookY + Math.sin(pitchClamped) * dist + 0.15 * (1 - microVis),
      lookZ + Math.cos(state.yaw) * Math.cos(pitchClamped) * dist
    );
    this._orbitLook.set(lookX, lookY, lookZ);

    // 「降落岛心」沉浸过渡平滑插值（~0.9s 丝滑俯冲 / 拉升）
    const prevBlend = this.immersionBlend;
    const blendSpeed = Math.min(1, dt * 1.35);
    if (this.immersionTarget > this.immersionBlend) {
      this.immersionBlend = Math.min(1, this.immersionBlend + blendSpeed);
    } else if (this.immersionTarget < this.immersionBlend) {
      this.immersionBlend = Math.max(0, this.immersionBlend - blendSpeed * 1.1);
    }

    if (this.immersionBlend > 0.0005) {
      this.immersionAnchor.lerp(this.immersionTargetAnchor, Math.min(1, dt * 3.5));
      const e = this.immersionBlend * this.immersionBlend * (3 - 2 * this.immersionBlend);
      this._eyePos.set(
        this.immersionAnchor.x,
        this.immersionAnchor.y + rootOffsetY,
        this.immersionAnchor.z
      );
      const cp = Math.cos(this.immersionPitch);
      const sp = Math.sin(this.immersionPitch);
      this._eyeLook.set(
        this._eyePos.x + Math.sin(this.immersionYaw) * cp * 4.5,
        this._eyePos.y + sp * 4.5,
        this._eyePos.z + Math.cos(this.immersionYaw) * cp * 4.5
      );
      this._finalPos.lerpVectors(this._orbitPos, this._eyePos, e);
      this._finalLook.lerpVectors(this._orbitLook, this._eyeLook, e);
      this.camera.position.copy(this._finalPos);
      this.camera.lookAt(this._finalLook);

      if (Math.abs(this.immersionBlend - prevBlend) > 0.0001) {
        const baseFov = aspect < 0.85 ? 56 : 42;
        const immFov = aspect < 0.85 ? 66 : 58;
        this.camera.fov = baseFov + (immFov - baseFov) * e;
        this.camera.near = 0.15 - 0.11 * e;
        this.camera.updateProjectionMatrix();
      }
    } else {
      this.camera.position.copy(this._orbitPos);
      this.camera.lookAt(this._orbitLook);
      if (Math.abs(this.camera.near - 0.15) > 0.005) {
        const baseFov = aspect < 0.85 ? 56 : 42;
        this.camera.fov = baseFov;
        this.camera.near = 0.15;
        this.camera.updateProjectionMatrix();
      }
    }

    if (starMat) {
      starMat.size = 24 + Math.min(140, dist * 0.022);
    }
    return dist;
  }
}

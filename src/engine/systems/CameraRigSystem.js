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
    // 穿越星河抵达母星的电影级开场运镜：在首帧幕布消融前悬停于深空远距，消融瞬间启动 ~2.35s 丝滑降临
    const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.entryEase = reduceMotion ? 1.0 : 0.0;
    this._entryArmed = reduceMotion;

    // 「降落岛心」沉浸视角平滑插值态
    this.immersionTarget = 0.0;
    this.immersionBlend = 0.0;
    this.immersionAnchor = new THREE.Vector3(0.75, 0.85, 0.85);
    this.immersionTargetAnchor = new THREE.Vector3(0.75, 0.85, 0.85);
    this.immersionYaw = 0.45;
    this.immersionPitch = 0.22;

    // 「山巅仰望观星」模式平滑插值态（与 immersionBlend 平行，~1.0s 丝滑落位山巅抬头仰望）
    this.stargazeTarget = 0.0;
    this.stargazeBlend = 0.0;
    this.stargazeAnchor = new THREE.Vector3(0.28, 2.25, 0.36);
    this.stargazeYaw = 0.42;
    this.stargazePitch = 0.56; // 默认仰角 ~32°，底部 1/5 留出山巅与云海剪影，上方 4/5 完整天穹
    this.stargazeFovTarget = 54;
    this.stargazeFov = 54;

    this._orbitPos = new THREE.Vector3();
    this._orbitLook = new THREE.Vector3();
    this._eyePos = new THREE.Vector3();
    this._eyeLook = new THREE.Vector3();
    this._starPos = new THREE.Vector3();
    this._starLook = new THREE.Vector3();
    this._finalPos = new THREE.Vector3();
    this._finalLook = new THREE.Vector3();
  }

  triggerEntryGlide() {
    const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.entryEase = reduceMotion ? 1.0 : 0.0;
    this._entryArmed = true;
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

  // 姿势 2：山巅仰望观星模式（落位于山巅肩脊微侧，底部 1/5 留出山巅与云海暗剪影，上方 4/5 完整深空天穹）
  enterStargaze({ x = 1.05, y = 1.85, z = 1.25, yaw = null } = {}) {
    this.immersionTarget = 0.0;
    this.stargazeAnchor.set(x, y - 0.14, z);
    // 默认朝向越过主峰峰顶并面向人马/天鹅银河与大熊/北冕星空
    this.stargazeYaw = Number.isFinite(yaw) ? yaw : Math.atan2(-x, -z);
    this.stargazePitch = 0.36;
    this.stargazeFovTarget = 54;
    this.stargazeTarget = 1.0;
  }

  exitStargaze() {
    this.stargazeTarget = 0.0;
  }

  isStargazeActive() {
    return this.stargazeTarget > 0.5 || this.stargazeBlend > 0.02;
  }

  isStargazeTargetOn() {
    return this.stargazeTarget > 0.5;
  }

  panStargaze(dYaw, dPitch) {
    const fovFactor = this.stargazeFov / 54;
    this.stargazeYaw += dYaw * fovFactor;
    this.stargazePitch = Math.max(-0.08, Math.min(1.48, this.stargazePitch + dPitch * fovFactor));
  }

  zoomStargazeFov(deltaFov) {
    this.stargazeFovTarget = Math.max(24, Math.min(62, this.stargazeFovTarget + deltaFov));
    return this.stargazeFovTarget;
  }

  getStargazeFov() {
    return this.stargazeFov;
  }

  resize(width = innerWidth, height = innerHeight) {
    const aspect = width / Math.max(1, height);
    const baseFov = aspect < 0.85 ? 56 : 42;
    const immFov = aspect < 0.85 ? 66 : 58;
    const eImm = this.immersionBlend * this.immersionBlend * (3 - 2 * this.immersionBlend);
    const eStar = this.stargazeBlend * this.stargazeBlend * (3 - 2 * this.stargazeBlend);
    let fov = baseFov + (immFov - baseFov) * eImm;
    fov = fov + (this.stargazeFov - fov) * eStar;
    this.camera.fov = fov;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update({ state, microVis, mountainVis, peakY, starMat, rootOffsetY = 0, dt = 0.016 }) {
    const sl = state.scaleLog;
    // 穿越星河降临浮山运镜：开场悬停在远距深空，幕布消融瞬间起飞，2.35s 四次方缓动平滑掠过星尘落位山前
    const prevEntry = this.entryEase;
    if (this._entryArmed && this.entryEase < 1) {
      this.entryEase = Math.min(1, this.entryEase + Math.min(0.05, Math.max(0.003, dt / 2.35)));
    }
    const easeOut = 1 - Math.pow(1 - this.entryEase, 4);
    const entryInv = 1 - easeOut;
    const entryDistBoost = entryInv * 26.5;
    const entryYawSweep = -entryInv * 0.46;
    const entryPitchOffset = -entryInv * 0.30;
    const entrySkyLookY = entryInv * 2.2;
    const entryFovBoost = entryInv * 15.0;

    const w = typeof innerWidth !== 'undefined' ? innerWidth : 1280;
    const h = typeof innerHeight !== 'undefined' ? innerHeight : 720;
    const aspect = w / Math.max(1, h);
    const portraitDistFactor = aspect < 0.85 ? 1.12 : 1.0;
    const zoomSlope = sl > 0 ? 1.14 : 0.96;
    const rawDist = 9.8 * portraitDistFactor * Math.exp(-sl * zoomSlope) + entryDistBoost;
    const dist = Math.max(1.2, rawDist);
    const pitchClamped = Math.max(-0.52, Math.min(1.46, state.pitch + entryPitchOffset));
    const effYaw = state.yaw + entryYawSweep;
    const panBlend = smoothstep(-0.85, -1.55, sl);
    const lookX = state.panX * panBlend;
    const lookZ = state.panZ * panBlend;
    const lookY = (state.panY || 0) * panBlend + (-0.18 * (1 - microVis) + peakY * 0.62 * microVis) * mountainVis + entrySkyLookY;

    this._orbitPos.set(
      lookX + Math.sin(effYaw) * Math.cos(pitchClamped) * dist,
      lookY + Math.sin(pitchClamped) * dist + 0.15 * (1 - microVis),
      lookZ + Math.cos(effYaw) * Math.cos(pitchClamped) * dist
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

    // 「山巅仰望观星」过渡插值（~1.0s 丝滑落位山巅抬头）
    const prevStarBlend = this.stargazeBlend;
    const prevStarFov = this.stargazeFov;
    const starSpeed = Math.min(1, dt * 1.05);
    if (this.stargazeTarget > this.stargazeBlend) {
      this.stargazeBlend = Math.min(1, this.stargazeBlend + starSpeed);
    } else if (this.stargazeTarget < this.stargazeBlend) {
      this.stargazeBlend = Math.max(0, this.stargazeBlend - starSpeed * 1.15);
    }
    this.stargazeFov += (this.stargazeFovTarget - this.stargazeFov) * Math.min(1, dt * 8.0);

    const baseFov = aspect < 0.85 ? 56 : 42;
    const immFov = aspect < 0.85 ? 66 : 58;
    const eImm = this.immersionBlend * this.immersionBlend * (3 - 2 * this.immersionBlend);
    const eStar = this.stargazeBlend * this.stargazeBlend * (3 - 2 * this.stargazeBlend);

    this._finalPos.copy(this._orbitPos);
    this._finalLook.copy(this._orbitLook);

    if (this.immersionBlend > 0.0005) {
      this.immersionAnchor.lerp(this.immersionTargetAnchor, Math.min(1, dt * 3.5));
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
      this._finalPos.lerp(this._eyePos, eImm);
      this._finalLook.lerp(this._eyeLook, eImm);
    }

    if (this.stargazeBlend > 0.0005) {
      this._starPos.set(
        this.stargazeAnchor.x,
        this.stargazeAnchor.y + rootOffsetY,
        this.stargazeAnchor.z
      );
      const cp = Math.cos(this.stargazePitch);
      const sp = Math.sin(this.stargazePitch);
      this._starLook.set(
        this._starPos.x + Math.sin(this.stargazeYaw) * cp * 12.0,
        this._starPos.y + sp * 12.0,
        this._starPos.z + Math.cos(this.stargazeYaw) * cp * 12.0
      );
      this._finalPos.lerp(this._starPos, eStar);
      this._finalLook.lerp(this._starLook, eStar);
    }

    this.camera.position.copy(this._finalPos);
    this.camera.lookAt(this._finalLook);

    const needsProjUpdate =
      Math.abs(this.entryEase - prevEntry) > 0.0001 ||
      (this.entryEase < 1 && Math.abs(this.camera.fov - (baseFov + entryFovBoost)) > 0.05) ||
      Math.abs(this.immersionBlend - prevBlend) > 0.0001 ||
      Math.abs(this.stargazeBlend - prevStarBlend) > 0.0001 ||
      (this.stargazeBlend > 0.0005 && Math.abs(this.stargazeFov - prevStarFov) > 0.01);

    if (needsProjUpdate) {
      let targetFov = baseFov + entryFovBoost + (immFov - baseFov) * eImm;
      targetFov = targetFov + (this.stargazeFov - targetFov) * eStar;
      this.camera.fov = targetFov;
      this.camera.near = 0.15 - 0.10 * Math.max(eImm, eStar);
      this.camera.updateProjectionMatrix();
    } else if (this.entryEase >= 1 && this.immersionBlend <= 0.0005 && this.stargazeBlend <= 0.0005 && (Math.abs(this.camera.near - 0.15) > 0.005 || Math.abs(this.camera.fov - baseFov) > 0.05)) {
      this.camera.fov = baseFov;
      this.camera.near = 0.15;
      this.camera.updateProjectionMatrix();
    }

    if (starMat) {
      starMat.size = 24 + Math.min(140, dist * 0.022);
    }
    return dist;
  }
}

import * as THREE from 'three';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 8 级广域对数轨道相机子系统（峰顶微境 dist≈1.26；孤山黄金留白≈9.8；竖屏自动留白≈11.0）
export class CameraRigSystem {
  constructor() {
    const initAspect = innerWidth / Math.max(1, innerHeight);
    this.camera = new THREE.PerspectiveCamera(initAspect < 0.85 ? 56 : 42, initAspect, 0.15, 32000);
    this.entryEase = 0.0;
  }

  triggerEntryGlide() {
    this.entryEase = 0.0;
  }

  resize(width = innerWidth, height = innerHeight) {
    const aspect = width / Math.max(1, height);
    this.camera.fov = aspect < 0.85 ? 56 : 42;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update({ state, microVis, mountainVis, peakY, starMat }) {
    const sl = state.scaleLog;
    if (this.entryEase < 1) {
      this.entryEase = Math.min(1, this.entryEase + 0.018);
    }
    const easeOut = 1 - Math.pow(1 - this.entryEase, 3);
    const entryDistBoost = (1 - easeOut) * 3.4;
    const entryPitchBoost = (1 - easeOut) * 0.2;

    const aspect = innerWidth / Math.max(1, innerHeight);
    const portraitDistFactor = aspect < 0.85 ? 1.12 : 1.0;
    const zoomSlope = sl > 0 ? 1.14 : 0.96;
    const rawDist = 9.8 * portraitDistFactor * Math.exp(-sl * zoomSlope) + entryDistBoost;
    const dist = Math.max(1.2, rawDist);
    const pitchClamped = Math.max(-0.52, Math.min(1.46, state.pitch + entryPitchBoost));
    const panBlend = smoothstep(-0.85, -1.55, sl);
    const lookX = state.panX * panBlend;
    const lookZ = state.panZ * panBlend;
    const lookY = (state.panY || 0) * panBlend + (-0.18 * (1 - microVis) + peakY * 0.62 * microVis) * mountainVis;

    this.camera.position.set(
      lookX + Math.sin(state.yaw) * Math.cos(pitchClamped) * dist,
      lookY + Math.sin(pitchClamped) * dist + 0.15 * (1 - microVis),
      lookZ + Math.cos(state.yaw) * Math.cos(pitchClamped) * dist
    );
    this.camera.lookAt(lookX, lookY, lookZ);

    if (starMat) {
      starMat.size = 24 + Math.min(140, dist * 0.022);
    }
    return dist;
  }
}

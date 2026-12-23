import * as THREE from 'three';

// 浮动原点偏移底座（FloatingOrigin）：防止无限扩展山脉远距离漫游时出现 Float32 顶点抖动
export class FloatingOrigin {
  constructor({ threshold = 48 } = {}) {
    this.threshold = threshold;
    this.offset = new THREE.Vector3(0, 0, 0);
  }

  toScene(worldX, worldY, worldZ, out = new THREE.Vector3()) {
    return out.set(worldX - this.offset.x, worldY - this.offset.y, worldZ - this.offset.z);
  }

  shiftIfNeeded(focusWorldX, focusWorldZ, onShift) {
    const dx = focusWorldX - this.offset.x;
    const dz = focusWorldZ - this.offset.z;
    if (Math.hypot(dx, dz) < this.threshold) return false;
    this.offset.x = focusWorldX;
    this.offset.z = focusWorldZ;
    onShift?.(this.offset);
    return true;
  }

  reset() {
    this.offset.set(0, 0, 0);
  }
}

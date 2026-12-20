import * as THREE from 'three';

// 构建可实时雕刻的 3A 浮屿几何体（极坐标高密顶面 + 侵蚀棱面底锥，支持 TerrainField 毫秒级原地更新）
export function buildSculptableIslandGeometry({
  radius = 2.65,
  radialSegs = 28,
  ringSegs = 56,
  baseHeightFn = () => 0.3,
  undersideDepth = 2.35,
  seed = 101
} = {}) {
  // 顶面：极坐标圆盘（中心 1 点 + radialSegs 环）
  const positions = [];
  const topMask = [];
  const indices = [];

  const hNoise = (x, z) => {
    const s = seed * 0.0013;
    return Math.sin(x * 2.1 + s) * Math.cos(z * 2.3 - s) * 0.12
      + Math.sin((x + z) * 4.4 + s * 2.1) * 0.05;
  };

  // 0: 顶面中心点
  positions.push(0, baseHeightFn(0, 0), 0);
  topMask.push(1.0);

  for (let rIdx = 1; rIdx <= radialSegs; rIdx++) {
    const rf = rIdx / radialSegs;
    const mask = rf < 0.86 ? 1.0 : Math.max(0.12, (1.0 - rf) / 0.14);
    for (let aIdx = 0; aIdx < ringSegs; aIdx++) {
      const a = (aIdx / ringSegs) * Math.PI * 2;
      const edgeJitter = 1.0 + Math.sin(a * 3 + seed * 0.1) * 0.065 + Math.cos(a * 5 - seed * 0.07) * 0.035;
      const r = rf * radius * edgeJitter;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = baseHeightFn(x, z);
      positions.push(x, y, z);
      topMask.push(mask);
    }
  }

  // 顶面索引
  for (let aIdx = 0; aIdx < ringSegs; aIdx++) {
    const nextA = (aIdx + 1) % ringSegs;
    indices.push(0, 1 + nextA, 1 + aIdx);
  }
  for (let rIdx = 1; rIdx < radialSegs; rIdx++) {
    const ringStart = 1 + (rIdx - 1) * ringSegs;
    const nextStart = 1 + rIdx * ringSegs;
    for (let aIdx = 0; aIdx < ringSegs; aIdx++) {
      const nextA = (aIdx + 1) % ringSegs;
      const i00 = ringStart + aIdx;
      const i01 = ringStart + nextA;
      const i10 = nextStart + aIdx;
      const i11 = nextStart + nextA;
      indices.push(i00, i01, i11, i00, i11, i10);
    }
  }

  // 底锥：从外缘环向下收束成自然侵蚀浮空底岩
  const topRimStart = 1 + (radialSegs - 1) * ringSegs;
  const underRings = 5;
  const underStart = positions.length / 3;
  for (let uIdx = 1; uIdx <= underRings; uIdx++) {
    const uf = uIdx / underRings;
    const taper = Math.pow(1 - uf, 0.82);
    for (let aIdx = 0; aIdx < ringSegs; aIdx++) {
      const rimIdx = topRimStart + aIdx;
      const rx = positions[rimIdx * 3];
      const ry = positions[rimIdx * 3 + 1];
      const rz = positions[rimIdx * 3 + 2];
      const crag = 1.0 + hNoise(rx * 1.4, rz * 1.4) * (1 - uf * 0.5);
      const x = rx * taper * crag;
      const z = rz * taper * crag;
      const y = ry - Math.pow(uf, 1.15) * undersideDepth - Math.abs(hNoise(x * 2, z * 2)) * 0.45 * (1 - uf);
      positions.push(x, y, z);
      topMask.push(0.0);
    }
  }

  const bottomTipIdx = positions.length / 3;
  positions.push(0, -undersideDepth - 0.35, 0);
  topMask.push(0.0);

  // 连接外缘与底锥各环
  for (let uIdx = 0; uIdx < underRings; uIdx++) {
    const curStart = uIdx === 0 ? topRimStart : underStart + (uIdx - 1) * ringSegs;
    const nxtStart = underStart + uIdx * ringSegs;
    for (let aIdx = 0; aIdx < ringSegs; aIdx++) {
      const nextA = (aIdx + 1) % ringSegs;
      const a0 = curStart + aIdx;
      const a1 = curStart + nextA;
      const b0 = nxtStart + aIdx;
      const b1 = nxtStart + nextA;
      indices.push(a0, a1, b1, a0, b1, b0);
    }
  }
  const lastUnderStart = underStart + (underRings - 1) * ringSegs;
  for (let aIdx = 0; aIdx < ringSegs; aIdx++) {
    const nextA = (aIdx + 1) % ringSegs;
    indices.push(lastUnderStart + aIdx, lastUnderStart + nextA, bottomTipIdx);
  }

  const geo = new THREE.BufferGeometry();
  const basePositions = new Float32Array(positions);
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  return {
    geo,
    basePositions,
    topMask: new Float32Array(topMask)
  };
}

import * as THREE from 'three';
import { mulberry32 } from './seasons.js';
import {
  createDeepBuriedFlagstoneGeometry,
  createTrailGritPebbleGeometry,
  sampleFourPointConformPose
} from './systems/TrailConformSystem.js';

// 「浮山立体多路线山径路网图（Nodes + Typed Edges）」生成器：
// 1) 360° 环山青石主闭环（古亭石阶口 → 跨溪木拱桥 → 观景木栈台 → 山背望星坡 → 松林弯道 → 归亭）
// 2) 双峰/跨谷凌空悬索浮桥高线（从主环两侧爬升青石登山阶至双峰肩部，凌空悬索木浮桥横跨云雾深谷，组成立体 8 字双环）
// 3) 随机幽林寻幽支线（通往隐秘松林观云坪）
export function createMountainTrail(seed, field, pavilionYaw = 0) {
  const safePavYaw = Number.isFinite(pavilionYaw) ? pavilionYaw : 0;
  const rand = mulberry32(((Math.abs(Number(seed) || 1) + 4129) >>> 0));
  const px = field.pavilionSpot.x;
  const pz = field.pavilionSpot.z;
  const pavLocal = field.toLocal(px, pz);
  const spanZ = field.cliffZ - field.springZ;

  function sampleSlope(x, z) {
    const y = field.sampleSurfaceY(x, z, 3);
    const eps = 0.065;
    return {
      y,
      slope: Math.hypot(
        (field.sampleSurfaceY(x + eps, z, 3) - y) / eps,
        (field.sampleSurfaceY(x, z + eps, 3) - y) / eps
      )
    };
  }

  function streamSideOf(x, z) {
    const { lx, lz } = field.toLocal(x, z);
    const clz = Math.max(field.springZ, Math.min(field.cliffZ, lz));
    return lx < field.streamCenterLX(clz) ? -1 : 1;
  }

  // ── 1) 地标节点：观云古亭石阶出口 ──
  const pavEntrance = {
    x: px + Math.sin(pavilionYaw) * 0.28,
    z: pz + Math.cos(pavilionYaw) * 0.28
  };
  pavEntrance.y = field.sampleSurfaceY(pavEntrance.x, pavEntrance.z, 4);

  // ── 2) 地标节点：跨溪弧形木拱桥两岸（bridgeA 亭侧 → bridgeB 对岸）──
  let bestBridge = null;
  const bridgePrefU = 0.40 + rand() * 0.26;
  for (let i = 0; i < 11; i++) {
    const u = 0.34 + (i / 10) * 0.38;
    const lz = field.springZ + u * spanZ;
    const scx = field.streamCenterLX(lz);
    const hw = field.streamHalfWidth(lz);
    const pavSide = pavLocal.lx < scx ? -1 : 1;
    const bankOff = hw + 0.145;
    const aW = field.toWorld(scx + pavSide * bankOff, lz);
    const bW = field.toWorld(scx - pavSide * bankOff, lz);
    if (Math.hypot(aW.x, aW.z) > 1.62 || Math.hypot(bW.x, bW.z) > 1.62) continue;
    const yA = field.sampleSurfaceY(aW.x, aW.z, 4);
    const yB = field.sampleSurfaceY(bW.x, bW.z, 4);
    if (yA < 0.12 || yB < 0.12 || yA > 1.32 || yB > 1.32) continue;
    const score = Math.abs(yA - yB) * 3.5 + Math.abs(u - bridgePrefU) * 1.4;
    if (!bestBridge || score < bestBridge.score) {
      bestBridge = { lz, scx, hw, pavSide, bankOff, aW, bW, yA, yB, score };
    }
  }
  if (!bestBridge) {
    const lz = field.springZ + 0.50 * spanZ;
    const scx = field.streamCenterLX(lz);
    const hw = field.streamHalfWidth(lz);
    const pavSide = pavLocal.lx < scx ? -1 : 1;
    const bankOff = hw + 0.145;
    const aW = field.toWorld(scx + pavSide * bankOff, lz);
    const bW = field.toWorld(scx - pavSide * bankOff, lz);
    bestBridge = {
      lz, scx, hw, pavSide, bankOff, aW, bW,
      yA: field.sampleSurfaceY(aW.x, aW.z, 4),
      yB: field.sampleSurfaceY(bW.x, bW.z, 4)
    };
  }
  const bridgeMidW = field.toWorld(bestBridge.scx, bestBridge.lz);
  const streamBedY = field.sampleSurfaceY(bridgeMidW.x, bridgeMidW.z, 4);
  const bridgeArchPeakY = Math.max(
    (bestBridge.yA + bestBridge.yB) * 0.5 + 0.085,
    streamBedY + 0.145
  );
  const oppSide = -bestBridge.pavSide;

  // ── 3) 地标节点：对岸临崖观景木栈台（overlook）──
  let bestDeck = null;
  for (let tries = 0; tries < 90; tries++) {
    const lz = field.springZ + (0.26 + rand() * 0.54) * spanZ;
    const scx = field.streamCenterLX(lz);
    const hw = field.streamHalfWidth(lz);
    const lx = scx + oppSide * (hw + 0.42 + rand() * 0.72);
    const w = field.toWorld(lx, lz);
    const r = Math.hypot(w.x, w.z);
    if (r < 0.85 || r > 1.54) continue;
    if (Math.hypot(w.x - bestBridge.bW.x, w.z - bestBridge.bW.z) < 0.44) continue;
    const { y, slope } = sampleSlope(w.x, w.z);
    if (y < 0.18 || y > 1.28 || slope > 0.88) continue;
    const score = slope * 2.1 - r * 0.42 + Math.abs(y - 0.65) * 0.35;
    if (!bestDeck || score < bestDeck.score) bestDeck = { x: w.x, y, z: w.z, score };
  }
  if (!bestDeck) {
    const fw = field.toWorld(bestBridge.scx + oppSide * (bestBridge.hw + 0.58), bestBridge.lz + 0.28);
    bestDeck = { x: fw.x, y: field.sampleSurfaceY(fw.x, fw.z, 4), z: fw.z };
  }

  // ── 4) 地标节点：山背环峰转折点（backpass）──
  let backPass = null;
  const backTargetLZ = Math.max(-1.42, field.springZ - 0.36);
  for (let tries = 0; tries < 90; tries++) {
    const lx = (rand() - 0.5) * 1.35 + oppSide * 0.15;
    const lz = backTargetLZ - rand() * 0.36;
    const w = field.toWorld(lx, lz);
    const r = Math.hypot(w.x, w.z);
    if (r < 0.78 || r > 1.56) continue;
    if (field.distanceToStream(w.x, w.z) < 0.24) continue;
    const { y, slope } = sampleSlope(w.x, w.z);
    if (y < 0.14 || y > 1.36 || slope > 0.96) continue;
    const score = slope * 2.0 + Math.abs(r - 1.18) * 1.1;
    if (!backPass || score < backPass.score) backPass = { x: w.x, y, z: w.z, score };
  }
  if (!backPass) {
    const fw = field.toWorld(0.0, Math.max(-1.38, field.springZ - 0.42));
    backPass = { x: fw.x, y: field.sampleSurfaceY(fw.x, fw.z, 4), z: fw.z };
  }

  // ── 5) 地标节点：亭侧山腰松林弯道（shoulder）──
  let returnShoulder = null;
  for (let tries = 0; tries < 90; tries++) {
    const lz = field.springZ - 0.12 + rand() * Math.max(0.45, pavLocal.lz - field.springZ - 0.22);
    const scx = field.streamCenterLX(Math.max(field.springZ, lz));
    const hw = field.streamHalfWidth(Math.max(field.springZ, lz));
    const lx = scx + bestBridge.pavSide * (hw + 0.46 + rand() * 0.78);
    const w = field.toWorld(lx, lz);
    const r = Math.hypot(w.x, w.z);
    if (r < 0.84 || r > 1.56) continue;
    if (Math.hypot(w.x - px, w.z - pz) < 0.42 || Math.hypot(w.x - backPass.x, w.z - backPass.z) < 0.42) continue;
    if (field.distanceToStream(w.x, w.z) < hw + 0.24) continue;
    const { y, slope } = sampleSlope(w.x, w.z);
    if (y < 0.15 || y > 1.32 || slope > 0.94) continue;
    const score = slope * 1.9 + Math.abs(r - 1.20) * 0.95;
    if (!returnShoulder || score < returnShoulder.score) returnShoulder = { x: w.x, y, z: w.z, score };
  }
  if (!returnShoulder) {
    const fw = field.toWorld(pavLocal.lx * 1.05, field.springZ + 0.05);
    returnShoulder = { x: fw.x, y: field.sampleSurfaceY(fw.x, fw.z, 4), z: fw.z };
  }

  // ── 6) 奇观地标：两座山峰之间的「凌空悬索浮桥（skyA ↔ skyB）」──
  let skyBridge = null;
  const candPeaks = (field.worldPeaks || []).filter((p) => p.h >= 0.82 && Math.hypot(p.x, p.z) < 1.52);
  let bestSkyScore = -1e9;
  for (let i = 0; i < candPeaks.length; i++) {
    for (let j = i + 1; j < candPeaks.length; j++) {
      const p1 = candPeaks[i];
      const p2 = candPeaks[j];
      const rawDist = Math.hypot(p2.x - p1.x, p2.z - p1.z);
      if (rawDist < 0.62 || rawDist > 1.85) continue;

      // 从两座峰顶沿连线方向向峰肩微移 0.24，作为坚固可落脚的浮桥桥塔台
      const ux = (p2.x - p1.x) / rawDist;
      const uz = (p2.z - p1.z) / rawDist;
      const aX = p1.x + ux * 0.22;
      const aZ = p1.z + uz * 0.22;
      const bX = p2.x - ux * 0.22;
      const bZ = p2.z - uz * 0.22;
      const span = Math.hypot(bX - aX, bZ - aZ);
      if (span < 0.48 || span > 1.48) continue;
      if (Math.hypot(aX - px, aZ - pz) < 0.30 || Math.hypot(bX - px, bZ - pz) < 0.30) continue;

      const yA = field.sampleSurfaceY(aX, aZ, 4);
      const yB = field.sampleSurfaceY(bX, bZ, 4);
      if (yA < 0.52 || yB < 0.52 || Math.abs(yA - yB) > 0.62) continue;

      // 检验桥跨中段下方是否有真实山谷/深壑（悬空感得分）
      let minClearance = 99;
      let avgClearance = 0;
      for (let k = 1; k <= 5; k++) {
        const t = k / 6;
        const mx = aX * (1 - t) + bX * t;
        const mz = aZ * (1 - t) + bZ * t;
        const my = field.sampleSurfaceY(mx, mz, 3);
        const chordY = yA * (1 - t) + yB * t;
        const cl = chordY - my;
        if (cl < minClearance) minClearance = cl;
        avgClearance += cl / 5;
      }
      if (minClearance < -0.06) continue; // 避免桥身扎进中间另一座峰

      const crossStreamBonus = streamSideOf(aX, aZ) !== streamSideOf(bX, bZ) ? 0.45 : 0;
      const score = avgClearance * 2.4 + (yA + yB) * 0.45 + crossStreamBonus - Math.abs(span - 0.95) * 0.55 - Math.abs(yA - yB) * 0.8 + (rand() - 0.5) * 0.15;
      if (score > bestSkyScore) {
        bestSkyScore = score;
        // 保证悬链线最低点仍高于桥下地形至少 0.08，绝不穿山
        const maxSafeSag = Math.max(0.035, Math.min(0.11, minClearance - 0.06));
        const lift = minClearance < 0.10 ? (0.10 - minClearance) : 0.02;
        skyBridge = {
          a: { x: aX, y: yA + lift, z: aZ, groundY: yA },
          b: { x: bX, y: yB + lift, z: bZ, groundY: yB },
          sag: maxSafeSag,
          span
        };
      }
    }
  }

  // ── 7) 幽林寻幽观云坪支线终点（grove）──
  let groveEnd = null;
  for (let tries = 0; tries < 90; tries++) {
    const sidePick = rand() > 0.45 ? oppSide : bestBridge.pavSide;
    const lz = field.springZ + (0.05 + rand() * 0.72) * spanZ;
    const scx = field.streamCenterLX(Math.max(field.springZ, lz));
    const hw = field.streamHalfWidth(Math.max(field.springZ, lz));
    const lx = scx + sidePick * (hw + 0.34 + rand() * 0.62);
    const w = field.toWorld(lx, lz);
    const r = Math.hypot(w.x, w.z);
    if (r < 0.48 || r > 1.52) continue;
    if (Math.hypot(w.x - px, w.z - pz) < 0.42) continue;
    if (Math.hypot(w.x - bestDeck.x, w.z - bestDeck.z) < 0.46) continue;
    if (Math.hypot(w.x - returnShoulder.x, w.z - returnShoulder.z) < 0.42) continue;
    if (Math.hypot(w.x - backPass.x, w.z - backPass.z) < 0.42) continue;
    if (skyBridge && (Math.hypot(w.x - skyBridge.a.x, w.z - skyBridge.a.z) < 0.36 || Math.hypot(w.x - skyBridge.b.x, w.z - skyBridge.b.z) < 0.36)) continue;
    if (field.distanceToStream(w.x, w.z) < hw + 0.22) continue;
    const { y, slope } = sampleSlope(w.x, w.z);
    if (y < 0.20 || y > 1.40 || slope > 0.90) continue;
    const score = slope * 2.0 - y * 0.35;
    if (!groveEnd || score < groveEnd.score) groveEnd = { x: w.x, y, z: w.z, side: sidePick, score };
  }

  // ── 8) 38×38 地形坡度与障碍约束 2D A* 寻路 ──
  const N = 38;
  const HALF = 1.84;
  const CELL = (HALF * 2) / (N - 1);
  const gridY = new Float32Array(N * N);
  const gridSlope = new Float32Array(N * N);
  const gridBlocked = new Uint8Array(N * N);

  for (let iz = 0; iz < N; iz++) {
    const wz = -HALF + iz * CELL;
    for (let ix = 0; ix < N; ix++) {
      const wx = -HALF + ix * CELL;
      const idx = iz * N + ix;
      const r = Math.hypot(wx, wz);
      const { y, slope } = sampleSlope(wx, wz);
      gridY[idx] = y;
      gridSlope[idx] = slope;
      const { lz } = field.toLocal(wx, wz);
      const inStream = field.distanceToStream(wx, wz) < field.streamHalfWidth(lz) + 0.085;
      const inPav = Math.hypot(wx - px, wz - pz) < 0.23;
      if (r > 1.72 || y < 0.06 || slope > 1.08 || inStream || inPav) {
        gridBlocked[idx] = 1;
      }
    }
  }

  const worldToCell = (x, z) => ({
    ix: Math.max(0, Math.min(N - 1, Math.round((x + HALF) / CELL))),
    iz: Math.max(0, Math.min(N - 1, Math.round((z + HALF) / CELL)))
  });
  const cellToWorld = (ix, iz) => ({ x: -HALF + ix * CELL, z: -HALF + iz * CELL });

  function runAStar(startW, goalW, relax = false) {
    if (!startW || !goalW || !Number.isFinite(startW.x) || !Number.isFinite(startW.z) || !Number.isFinite(goalW.x) || !Number.isFinite(goalW.z)) {
      return null;
    }
    const s = worldToCell(startW.x, startW.z);
    const g = worldToCell(goalW.x, goalW.z);
    if (!Number.isFinite(s.ix) || !Number.isFinite(s.iz) || !Number.isFinite(g.ix) || !Number.isFinite(g.iz)) return null;
    const sIdx = s.iz * N + s.ix;
    const gIdx = g.iz * N + g.ix;
    if (sIdx === gIdx) return [{ x: startW.x, z: startW.z }, { x: goalW.x, z: goalW.z }];

    const gScore = new Float32Array(N * N).fill(1e9);
    const fScore = new Float32Array(N * N).fill(1e9);
    const cameFrom = new Int32Array(N * N).fill(-1);
    const closed = new Uint8Array(N * N);
    const open = [sIdx];
    gScore[sIdx] = 0;
    fScore[sIdx] = Math.hypot(g.ix - s.ix, g.iz - s.iz);

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]
    ];

    while (open.length > 0) {
      let bestPos = 0;
      let bestF = fScore[open[0]];
      for (let i = 1; i < open.length; i++) {
        if (fScore[open[i]] < bestF) {
          bestF = fScore[open[i]];
          bestPos = i;
        }
      }
      const cur = open[bestPos];
      open.splice(bestPos, 1);
      if (cur === gIdx) break;
      if (closed[cur]) continue;
      closed[cur] = 1;

      const cx = cur % N;
      const cz = Math.floor(cur / N);
      const curY = gridY[cur];

      for (const [dx, dz, stepD] of dirs) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nx >= N || nz < 0 || nz >= N) continue;
        const nIdx = nz * N + nx;
        if (closed[nIdx]) continue;
        if (nIdx !== gIdx && nIdx !== sIdx && gridBlocked[nIdx]) {
          if (!relax) continue;
          const nw = cellToWorld(nx, nz);
          const { lz } = field.toLocal(nw.x, nw.z);
          if (Math.hypot(nw.x, nw.z) > 1.76 || field.distanceToStream(nw.x, nw.z) < field.streamHalfWidth(lz) + 0.05) continue;
        }
        const dy = Math.abs(gridY[nIdx] - curY);
        const slopePen = gridSlope[nIdx] * 2.7 + dy * 6.8 + (gridBlocked[nIdx] ? 10.0 : 0);
        const tentativeG = gScore[cur] + stepD * (1.0 + slopePen);
        if (tentativeG < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = tentativeG;
          fScore[nIdx] = tentativeG + Math.hypot(g.ix - nx, g.iz - nz);
          if (!open.includes(nIdx)) open.push(nIdx);
        }
      }
    }

    if (cameFrom[gIdx] === -1) return null;
    const raw = [];
    let cur = gIdx;
    while (cur !== -1) {
      raw.push(cellToWorld(cur % N, Math.floor(cur / N)));
      cur = cameFrom[cur];
    }
    raw.reverse();
    raw[0] = { x: startW.x, z: startW.z };
    raw[raw.length - 1] = { x: goalW.x, z: goalW.z };
    return raw;
  }

  function buildStoneEdgeSamples(a, b) {
    const raw = runAStar(a, b, false) || runAStar(a, b, true) || [a, b];
    let cur = raw;
    for (let it = 0; it < 2; it++) {
      if (cur.length < 3) break;
      const next = [cur[0]];
      for (let i = 0; i < cur.length - 1; i++) {
        const p0 = cur[i];
        const p1 = cur[i + 1];
        next.push(
          { x: p0.x * 0.75 + p1.x * 0.25, z: p0.z * 0.75 + p1.z * 0.25 },
          { x: p0.x * 0.25 + p1.x * 0.75, z: p0.z * 0.25 + p1.z * 0.75 }
        );
      }
      next.push(cur[cur.length - 1]);
      cur = next;
    }
    const curve = new THREE.CatmullRomCurve3(
      cur.map((p) => new THREE.Vector3(p.x, field.sampleSurfaceY(p.x, p.z, 4), p.z))
    );
    const len = curve.getLength();
    const steps = Math.max(6, Math.round(len / 0.056));
    const out = [];
    for (let i = 0; i <= steps; i++) {
      const pt = curve.getPoint(i / steps);
      const y = field.sampleSurfaceY(pt.x, pt.z, 4);
      out.push({ x: pt.x, y: y + 0.004, z: pt.z, segType: 'stone' });
    }
    return out;
  }

  // ── 9) 组装完整「节点 + 双向边」拓扑图（Nodes + Typed Edges）──
  const nodes = {
    pavilion: { id: 'pavilion', kind: 'pavilion', label: '观云古亭', x: pavEntrance.x, y: pavEntrance.y, z: pavEntrance.z, pause: [3.8, 6.2], edges: [] },
    bridgeA: { id: 'bridgeA', kind: 'junction', label: '拱桥西头', x: bestBridge.aW.x, y: bestBridge.yA, z: bestBridge.aW.z, pause: [0, 0], edges: [] },
    bridgeB: { id: 'bridgeB', kind: 'junction', label: '拱桥东头', x: bestBridge.bW.x, y: bestBridge.yB, z: bestBridge.bW.z, pause: [0, 0], edges: [] },
    overlook: { id: 'overlook', kind: 'overlook', label: '观景木栈台', x: bestDeck.x, y: bestDeck.y, z: bestDeck.z, pause: [4.2, 6.8], edges: [] },
    backpass: { id: 'backpass', kind: 'backpass', label: '山背望星坡', x: backPass.x, y: backPass.y, z: backPass.z, pause: [2.6, 4.4], edges: [] },
    shoulder: { id: 'shoulder', kind: 'junction', label: '松林岔口', x: returnShoulder.x, y: returnShoulder.y, z: returnShoulder.z, pause: [1.5, 3.0], edges: [] }
  };

  const edges = [];
  const edgesById = {};

  function registerEdge(id, fromId, toId, kind, rawSamples, isBranch = false) {
    let totalLen = 0;
    const cumLen = [0];
    for (let i = 1; i < rawSamples.length; i++) {
      const a = rawSamples[i - 1];
      const b = rawSamples[i];
      totalLen += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      cumLen.push(totalLen);
    }
    totalLen = Math.max(0.001, totalLen);

    const count = rawSamples.length;
    const samples = rawSamples.map((s, i) => {
      const prev = rawSamples[Math.max(0, i - 1)];
      const next = rawSamples[Math.min(count - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const dy = next.y - prev.y;
      const horiz = Math.max(0.001, Math.hypot(dx, dz));
      return {
        ...s,
        u: cumLen[i] / totalLen,
        tx: dx / horiz,
        tz: dz / horiz,
        slope: Math.abs(dy / horiz)
      };
    });

    function sampleAt(u) {
      const cu = Math.max(0, Math.min(1, u));
      let lo = 0;
      let hi = samples.length - 1;
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (samples[mid].u <= cu) lo = mid;
        else hi = mid;
      }
      const a = samples[lo];
      const b = samples[hi];
      const span = Math.max(1e-5, b.u - a.u);
      const t = Math.max(0, Math.min(1, (cu - a.u) / span));
      const tx = a.tx * (1 - t) + b.tx * t;
      const tz = a.tz * (1 - t) + b.tz * t;
      const tLen = Math.max(1e-4, Math.hypot(tx, tz));
      return {
        x: a.x * (1 - t) + b.x * t,
        y: a.y * (1 - t) + b.y * t,
        z: a.z * (1 - t) + b.z * t,
        tx: tx / tLen,
        tz: tz / tLen,
        segType: t < 0.5 ? a.segType : b.segType
      };
    }

    const edge = { id, fromId, toId, kind, isBranch, samples, totalLen, sampleAt };
    edges.push(edge);
    edgesById[id] = edge;
    nodes[fromId].edges.push({ edgeId: id, dir: 1, otherId: toId });
    nodes[toId].edges.push({ edgeId: id, dir: -1, otherId: fromId });
    return edge;
  }

  // 主环线 6 条边（无缝围成 360° 环山闭环）
  registerEdge('e_pav_bA', 'pavilion', 'bridgeA', 'stone_steps', buildStoneEdgeSamples(nodes.pavilion, nodes.bridgeA), false);

  const brookSamples = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const x = bestBridge.aW.x * (1 - t) + bestBridge.bW.x * t;
    const z = bestBridge.aW.z * (1 - t) + bestBridge.bW.z * t;
    const linY = bestBridge.yA * (1 - t) + bestBridge.yB * t;
    const archH = Math.max(0.06, bridgeArchPeakY - (bestBridge.yA + bestBridge.yB) * 0.5);
    brookSamples.push({ x, y: linY + Math.sin(t * Math.PI) * archH + 0.022, z, segType: 'brook_arch' });
  }
  registerEdge('e_brook_arch', 'bridgeA', 'bridgeB', 'brook_arch', brookSamples, false);

  registerEdge('e_bB_deck', 'bridgeB', 'overlook', 'stone_steps', buildStoneEdgeSamples(nodes.bridgeB, nodes.overlook), false);
  registerEdge('e_deck_back', 'overlook', 'backpass', 'stone_steps', buildStoneEdgeSamples(nodes.overlook, nodes.backpass), false);
  registerEdge('e_back_sh', 'backpass', 'shoulder', 'stone_steps', buildStoneEdgeSamples(nodes.backpass, nodes.shoulder), false);
  registerEdge('e_sh_pav', 'shoulder', 'pavilion', 'stone_steps', buildStoneEdgeSamples(nodes.shoulder, nodes.pavilion), false);

  // 高空立体双峰悬索浮桥线（两峰肩部接入各自最近的环山主节点，组成 8 字双环立交！）
  if (skyBridge) {
    nodes.skyA = { id: 'skyA', kind: 'sky_tower', label: '浮桥峰台甲', x: skyBridge.a.x, y: skyBridge.a.y, z: skyBridge.a.z, pause: [1.2, 2.5], edges: [] };
    nodes.skyB = { id: 'skyB', kind: 'sky_tower', label: '浮桥峰台乙', x: skyBridge.b.x, y: skyBridge.b.y, z: skyBridge.b.z, pause: [1.2, 2.5], edges: [] };

    const mainNodeIds = ['pavilion', 'overlook', 'backpass', 'shoulder'];
    const pickAttach = (pt, excludeId = null) => {
      const side = streamSideOf(pt.x, pt.z);
      let bestId = null;
      let bestD = 1e9;
      for (const nid of mainNodeIds) {
        if (nid === excludeId) continue;
        const n = nodes[nid];
        const sameSideBonus = (nid === 'backpass' || streamSideOf(n.x, n.z) === side) ? 0 : 0.9;
        const d = Math.hypot(n.x - pt.x, n.z - pt.z) + sameSideBonus;
        if (d < bestD) { bestD = d; bestId = nid; }
      }
      return bestId || 'backpass';
    };

    const attachA = pickAttach(skyBridge.a);
    const attachB = pickAttach(skyBridge.b, attachA);

    registerEdge('e_climb_A', attachA, 'skyA', 'stone_steps', buildStoneEdgeSamples(nodes[attachA], nodes.skyA), true);

    const skySamples = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const x = skyBridge.a.x * (1 - t) + skyBridge.b.x * t;
      const z = skyBridge.a.z * (1 - t) + skyBridge.b.z * t;
      const linY = skyBridge.a.y * (1 - t) + skyBridge.b.y * t;
      // 悬索浮桥自然悬链线微垂弧度
      const y = linY - Math.sin(t * Math.PI) * skyBridge.sag + 0.022;
      skySamples.push({ x, y, z, segType: 'sky_bridge', bridgeT: t });
    }
    registerEdge('e_sky_bridge', 'skyA', 'skyB', 'sky_bridge', skySamples, false);

    registerEdge('e_climb_B', 'skyB', attachB, 'stone_steps', buildStoneEdgeSamples(nodes.skyB, nodes[attachB]), true);
  }

  // 幽林寻幽观云坪支线
  if (groveEnd) {
    nodes.grove = { id: 'grove', kind: 'grove', label: '幽林观云坪', x: groveEnd.x, y: groveEnd.y, z: groveEnd.z, pause: [4.2, 7.0], edges: [] };
    const anchorId = groveEnd.side === oppSide ? 'overlook' : 'shoulder';
    registerEdge('e_grove_spur', anchorId, 'grove', 'stone_steps', buildStoneEdgeSamples(nodes[anchorId], nodes.grove), true);
  }

  // 查询任意点到整张山径路网（所有主环线/登山支线/双桥）的最短水平距离
  function distanceToTrail(x, z) {
    let minD = 99;
    for (const e of edges) {
      if (e.kind === 'sky_bridge') continue; // 高空悬索浮桥下方允许树木草地自然生长！
      const pts = e.samples;
      for (let i = 0; i < pts.length; i += 2) {
        const d = Math.hypot(x - pts[i].x, z - pts[i].z);
        if (d < minD) minD = d;
      }
    }
    if (skyBridge) {
      minD = Math.min(
        minD,
        Math.hypot(x - skyBridge.a.x, z - skyBridge.a.z) - 0.06,
        Math.hypot(x - skyBridge.b.x, z - skyBridge.b.z) - 0.06
      );
    }
    const dDeck = Math.hypot(x - bestDeck.x, z - bestDeck.z);
    return Math.min(minD, Math.max(0, dDeck - 0.14));
  }

  // 扁平化地面石阶采样点数组，用于山体网格构建时高速开挖山道台基（O(k) 且无分配）
  const groundCarvePts = [];
  for (const e of edges) {
    if (e.kind !== 'stone_steps') continue;
    for (let i = 0; i < e.samples.length; i++) {
      const s = e.samples[i];
      groundCarvePts.push({ x: s.x, y: s.y - 0.004, z: s.z, slope: s.slope, isBranch: e.isBranch });
    }
  }

  function sampleNearestGround(x, z) {
    let minD2 = 99;
    let best = null;
    for (let i = 0; i < groundCarvePts.length; i++) {
      const p = groundCarvePts[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD2) {
        minD2 = d2;
        best = p;
      }
    }
    if (!best) return null;
    return { dist: Math.sqrt(minD2), pathY: best.y, slope: best.slope, isBranch: best.isBranch };
  }

  const deckOutLen = Math.max(0.001, Math.hypot(bestDeck.x, bestDeck.z));
  return {
    isGraph: true,
    nodes,
    edges,
    edgesById,
    pavEntrance,
    bridge: {
      a: { x: bestBridge.aW.x, y: bestBridge.yA, z: bestBridge.aW.z },
      b: { x: bestBridge.bW.x, y: bestBridge.yB, z: bestBridge.bW.z },
      peakY: bridgeArchPeakY
    },
    skyBridge,
    overlookDeck: {
      x: bestDeck.x,
      y: bestDeck.y,
      z: bestDeck.z,
      outX: bestDeck.x / deckOutLen,
      outZ: bestDeck.z / deckOutLen
    },
    backPass,
    groveEnd,
    distanceToTrail,
    sampleNearestGround
  };
}

// 通用山体同源着色器注入：让青石阶、木桥、浮桥、栈台与古亭共享山体的岩苔色温、冬雪覆盖及三大画风光照（仙境菲涅耳 / 水墨墨阶勾边 / 日系赛璐璐）
export function applyMountainHarmonizedShader(mat, sharedUniforms, opts = {}) {
  if (!sharedUniforms) return mat;
  const rockMix = opts.rockMix ?? 0.42;
  const snowMix = opts.snowMix ?? 0.72;
  const rimBoost = opts.rimBoost ?? 0.22;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    shader.uniforms.uHarmRockMix = { value: rockMix };
    shader.uniforms.uHarmSnowMix = { value: snowMix };
    shader.uniforms.uHarmRimBoost = { value: rimBoost };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vHarmWPos;
         varying vec3 vHarmWNorm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           vec4 hWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
           vHarmWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
         #else
           vec4 hWp = modelMatrix * vec4(transformed, 1.0);
           vHarmWNorm = normalize(mat3(modelMatrix) * normal);
         #endif
         vHarmWPos = hWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vHarmWPos;
         varying vec3 vHarmWNorm;
         uniform float uStyleMode;
         uniform float uSnowLineOffset;
         uniform float uHarmRockMix;
         uniform float uHarmSnowMix;
         uniform float uHarmRimBoost;
         uniform vec3 uRockColorA;
         uniform vec3 uMidColorA;
         uniform vec3 uTopColorA;
         uniform vec3 uRimCol;
         uniform vec3 uSunDir;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 hN = normalize(vHarmWNorm);
         vec3 hV = normalize(cameraPosition - vHarmWPos);
         float hUp = clamp(hN.y, 0.0, 1.0);
         float ndl = dot(hN, normalize(uSunDir));

         // 吸收山体本身的岩色与草苔环境色，彻底消除外贴违和感
         vec3 envRock = mix(uRockColorA * 1.18, uMidColorA * 0.92, hUp * 0.42);
         vec3 baseCol = mix(diffuseColor.rgb, envRock, uHarmRockMix);

         // 随四季雪线在顶面自然覆霜/积雪
         float snowMask = smoothstep(1.06 + uSnowLineOffset, 1.66 + uSnowLineOffset, vHarmWPos.y) * smoothstep(0.28, 0.78, hUp);
         baseCol = mix(baseCol, uTopColorA, snowMask * uHarmSnowMix);

         float fres = pow(1.0 - max(0.0, dot(hV, hN)), 3.0);
         vec3 addEmissive = uRimCol * fres * uHarmRimBoost;

         if (uStyleMode > 2.5) {
           // 混合画风（写实 3A 山体 + 吉卜力温润风格化道具/建筑）：
           // 保留木石 PBR 肌理，叠加柔光向阳暖调、天青阴影提亮与轻柔轮廓逆光，既精致通透又不割裂
           float ghibliLit = smoothstep(-0.25, 0.72, ndl);
           vec3 warmSun = vec3(1.06, 0.99, 0.90);
           vec3 coolShade = vec3(0.76, 0.84, 0.96);
           vec3 natCol = mix(diffuseColor.rgb, envRock * 0.96, uHarmRockMix * 0.45);
           natCol *= mix(coolShade, warmSun, ghibliLit);
           natCol = mix(natCol, uTopColorA * 0.97, snowMask * uHarmSnowMix * 0.82);
           diffuseColor.rgb = natCol;
           totalEmissiveRadiance += mix(vec3(0.95, 0.88, 0.74), uRimCol, 0.35) * fres * uHarmRimBoost * 0.45;
         } else if (uStyleMode > 0.5 && uStyleMode < 1.5) {
           // 水墨意境：三阶墨色 + 细墨轮廓，完全融入宣纸山水
           float band = floor(clamp(ndl * 0.5 + 0.5, 0.0, 0.999) * 3.0) / 2.0;
           vec3 inkCol = mix(baseCol * 0.42, mix(baseCol, vec3(0.86, 0.84, 0.78), 0.28), band);
           float edgeInk = 1.0 - smoothstep(0.14, 0.34, max(0.0, dot(hV, hN)));
           inkCol = mix(inkCol, vec3(0.07, 0.09, 0.11), edgeInk * 0.78);
           diffuseColor.rgb = inkCol * 0.50;
           totalEmissiveRadiance += inkCol * 0.24;
         } else if (uStyleMode > 1.5) {
           // 唯美日系：赛璐璐二分光照 + 暖阳边光
           float toon = smoothstep(-0.08, 0.18, ndl);
           vec3 cel = mix(baseCol * 0.52, baseCol * 1.08, toon);
           diffuseColor.rgb = cel * 0.64;
           totalEmissiveRadiance += cel * 0.12 + vec3(1.0, 0.88, 0.58) * fres * 0.16;
         } else {
           // 仙境玄石：柔暗玄岩受光 + 山体同色系星辉边缘光
           diffuseColor.rgb = baseCol;
           totalEmissiveRadiance += addEmissive;
         }`
      );
  };
  return mat;
}

// 生成手工打凿不规则青石板几何体（8 边形自然弧切 + 微拱顶面 + 倒角肩沿 + 深埋裙座，自带 aSlabMoss 边缘生苔权重）
function createBeveledFlagstoneGeometry() {
  const contour = [
    [-0.46, -0.39],
    [0.03, -0.49],
    [0.47, -0.36],
    [0.50, 0.05],
    [0.42, 0.44],
    [-0.04, 0.49],
    [-0.48, 0.37],
    [-0.50, -0.04]
  ];
  const n = contour.length;
  const pos = [];
  const uvs = [];
  const moss = [];
  const idx = [];

  // 0: 顶面中心微拱点
  pos.push(0, 0.0125, 0);
  uvs.push(0.5, 0.5);
  moss.push(0.0);

  // Ring 1 (1..n): 顶面内缘（带微弱手凿起伏）
  for (let i = 0; i < n; i++) {
    const [cx, cz] = contour[i];
    const chisel = Math.sin(i * 2.4 + 0.7) * 0.0012;
    pos.push(cx * 0.84, 0.0102 + chisel, cz * 0.84);
    uvs.push(0.5 + cx * 0.38, 0.5 + cz * 0.38);
    moss.push(0.10);
  }

  // Ring 2 (n+1..2n): 倒角肩缘（微斜切，接缝处自然生苔）
  for (let i = 0; i < n; i++) {
    const [cx, cz] = contour[i];
    pos.push(cx * 1.0, 0.0022, cz * 1.0);
    uvs.push(0.5 + cx * 0.46, 0.5 + cz * 0.46);
    moss.push(0.58);
  }

  // Ring 3 (2n+1..3n): 深埋裙座（嵌进开挖山道床内 0.025，坡面绝不悬空）
  for (let i = 0; i < n; i++) {
    const [cx, cz] = contour[i];
    pos.push(cx * 1.06, -0.026, cz * 1.06);
    uvs.push(0.5 + cx * 0.50, 0.5 + cz * 0.50);
    moss.push(1.0);
  }

  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const r1a = 1 + i;
    const r1b = 1 + next;
    const r2a = 1 + n + i;
    const r2b = 1 + n + next;
    const r3a = 1 + 2 * n + i;
    const r3b = 1 + 2 * n + next;

    // 顶面扇形
    idx.push(0, r1b, r1a);
    // 倒角肩带
    idx.push(r1a, r1b, r2b, r1a, r2b, r2a);
    // 侧壁埋座
    idx.push(r2a, r2b, r3b, r2a, r3b, r3a);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSlabMoss', new THREE.Float32BufferAttribute(moss, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// 生成路肩天然风化护缘石块几何体（微扁多面凿石 + 底部生苔权重）
function createNaturalCurbstoneGeometry() {
  const geo = new THREE.IcosahedronGeometry(0.026, 1);
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  const moss = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const facet = 0.84 + 0.24 * Math.sin(x * 74.0 + z * 58.0) * Math.cos(y * 62.0 - x * 41.0);
    x *= facet * 1.18;
    z *= facet * 0.94;
    y = y > 0 ? y * 0.56 * facet : y * 0.72;
    pos.setXYZ(i, x, y, z);
    uvs[i * 2] = 0.5 + x * 9.5;
    uvs[i * 2 + 1] = 0.5 + z * 9.5;
    moss[i] = Math.max(0, Math.min(1, (0.011 - y) / 0.024));
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aSlabMoss', new THREE.BufferAttribute(moss, 1));
  geo.computeVertexNormals();
  return geo;
}

// 3A 青石板与路缘石材质：Poly Haven 手凿花岗石板 PBR + 实例独立纹理偏移 + 边缘生苔 + 微湿反光 + 四画风融色
function createFlagstonePBRMaterial(pbrMaps, sharedUniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x869099,
    map: pbrMaps?.slabDiff || null,
    normalMap: pbrMaps?.slabNor || null,
    normalScale: new THREE.Vector2(1.85, 1.85),
    roughnessMap: pbrMaps?.slabArm || null,
    aoMap: pbrMaps?.slabArm || null,
    aoMapIntensity: 1.15,
    roughness: 0.86,
    metalness: 0.02
  });

  if (!sharedUniforms) return mat;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aSlabMoss;
         varying float vSlabMoss;
         varying vec3 vSlabWPos;
         varying vec3 vSlabWNorm;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
         #ifdef USE_INSTANCING
           vec2 slabUvShift = fract(vec2(
             instanceMatrix[3].x * 2.17 + instanceMatrix[3].z * 1.31,
             instanceMatrix[3].z * 2.63 - instanceMatrix[3].x * 1.19
           ));
           #ifdef USE_MAP
             vMapUv += slabUvShift;
           #endif
           #ifdef USE_NORMALMAP
             vNormalMapUv += slabUvShift;
           #endif
           #ifdef USE_ROUGHNESSMAP
             vRoughnessMapUv += slabUvShift;
           #endif
           #ifdef USE_AOMAP
             vAoMapUv += slabUvShift;
           #endif
         #endif`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vSlabMoss = aSlabMoss;
         #ifdef USE_INSTANCING
           vec4 sWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
           vSlabWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
         #else
           vec4 sWp = modelMatrix * vec4(transformed, 1.0);
           vSlabWNorm = normalize(mat3(modelMatrix) * normal);
         #endif
         vSlabWPos = sWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vSlabMoss;
         varying vec3 vSlabWPos;
         varying vec3 vSlabWNorm;
         uniform float uStyleMode;
         uniform float uSnowLineOffset;
         uniform float uRainWetness;
         uniform float uMountainForm;
         uniform vec3 uRockColorA;
         uniform vec3 uMidColorA;
         uniform vec3 uTopColorA;
         uniform vec3 uRimCol;
         uniform vec3 uSunDir;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 sN = normalize(vSlabWNorm);
         vec3 sV = normalize(cameraPosition - vSlabWPos);
         float sUp = clamp(sN.y, 0.0, 1.0);
         float sNdl = dot(sN, normalize(uSunDir));
         float sWave = fract(sin(dot(vSlabWPos.xz, vec2(12.9898, 78.233))) * 43758.5453);
         float sPatch = sin(vSlabWPos.x * 7.5 + vSlabWPos.z * 6.2) * 0.5 + 0.5;

         float slabSnow = smoothstep(1.04 + uSnowLineOffset, 1.62 + uSnowLineOffset, vSlabWPos.y) * smoothstep(0.32, 0.80, sUp);
         float slabMossEdge = smoothstep(0.28, 0.92, vSlabMoss + (sPatch - 0.5) * 0.28) * (1.0 - slabSnow * 0.85);
         float slabWet = clamp(uRainWetness * (0.68 + 0.32 * sWave), 0.0, 1.0) * (1.0 - slabMossEdge * 0.80) * (1.0 - slabSnow * 0.85);

         if (uStyleMode > 2.5) {
           // 彻底同源山岩配色：3D 青石板直接向山体 uRockColorA 收敛（明度差 ±8%，低饱和度）
           vec3 rockDerived = uRockColorA * mix(0.93, 1.08, sPatch * 0.55 + sWave * 0.25);
           vec3 stoneCol = mix(diffuseColor.rgb * 0.72, rockDerived, 0.72);
           if (uMountainForm > 0.5 && uMountainForm < 1.5) {
             stoneCol = mix(stoneCol, vec3(0.46, 0.72, 0.88), 0.44);
           } else if (uMountainForm > 1.5 && uMountainForm < 2.5) {
             stoneCol = mix(stoneCol, vec3(0.64, 0.44, 0.28), 0.48);
           } else if (uMountainForm > 2.5 && uMountainForm < 3.5) {
             stoneCol = mix(stoneCol, vec3(0.48, 0.39, 0.25), 0.44);
           } else if (uMountainForm > 3.5 && uMountainForm < 4.5) {
             stoneCol = mix(stoneCol, vec3(0.68, 0.54, 0.26), 0.46);
           } else if (uMountainForm > 4.5) {
             stoneCol = mix(stoneCol, vec3(0.60, 0.68, 0.78), 0.45);
           }
           vec3 mossEdgeCol = uMidColorA * vec3(0.22, 0.38, 0.22);
           float creviceAo = mix(1.0, 0.62, smoothstep(0.42, 0.98, vSlabMoss));
           stoneCol *= creviceAo;
           stoneCol = mix(stoneCol, mossEdgeCol, slabMossEdge * 0.30);
           float velvetRim = pow(1.0 - max(dot(sV, sN), 0.0), 2.5) * slabMossEdge;
           stoneCol += mossEdgeCol * velvetRim * 0.14;
           stoneCol *= mix(1.0, 0.64, slabWet * 0.80);
           stoneCol = mix(stoneCol, uTopColorA * 0.95, slabSnow * 0.60);
           diffuseColor.rgb = stoneCol;
         } else {
           vec3 envRock = mix(uRockColorA * 0.96, uRockColorA * 1.07, sUp * 0.45);
           vec3 baseCol = mix(diffuseColor.rgb, envRock, 0.78);
           baseCol = mix(baseCol, uTopColorA, slabSnow * 0.76);
           float fres = pow(1.0 - max(0.0, dot(sV, sN)), 3.0);
           if (uStyleMode > 0.5 && uStyleMode < 1.5) {
             float band = floor(clamp(sNdl * 0.5 + 0.5, 0.0, 0.999) * 3.0) / 2.0;
             vec3 inkCol = mix(baseCol * 0.42, mix(baseCol, vec3(0.86, 0.84, 0.78), 0.28), band);
             float edgeInk = 1.0 - smoothstep(0.14, 0.34, max(0.0, dot(sV, sN)));
             inkCol = mix(inkCol, vec3(0.07, 0.09, 0.11), edgeInk * 0.78);
             diffuseColor.rgb = inkCol * 0.50;
             totalEmissiveRadiance += inkCol * 0.24;
           } else if (uStyleMode > 1.5) {
             float toon = smoothstep(-0.08, 0.18, sNdl);
             vec3 cel = mix(baseCol * 0.52, baseCol * 1.08, toon);
             diffuseColor.rgb = cel * 0.64;
             totalEmissiveRadiance += cel * 0.12 + vec3(1.0, 0.88, 0.58) * fres * 0.16;
           } else {
             diffuseColor.rgb = baseCol;
             totalEmissiveRadiance += uRimCol * fres * 0.22;
           }
         }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         if (uStyleMode > 2.5) {
           float rTop = clamp(roughnessFactor * 0.84, 0.30, 0.90);
           float rMoss = mix(rTop, 0.92, slabMossEdge * 0.82);
           roughnessFactor = mix(rMoss, 0.16, slabWet * 0.85);
           roughnessFactor = mix(roughnessFactor, 0.74, slabSnow * 0.65);
         }`
      );
  };
  return mat;
}

// 自然形成的古藤蔓桥构建器（供主山跨溪桥、双峰悬谷桥与《千里浮山》群峰裂谷桥共用）
// 粗壮扭结深褐老藤主干扎根两崖 + 螺旋细藤扶手 + 天然扁青石/旧木踏面 + 暗翠青苔嫩叶 + 随风轻晃下垂藤须
export function buildNaturalVineBridge({
  a,
  b,
  archRise = 0,
  sag = 0.08,
  width = 0.13,
  seed = 2026,
  mobile = false,
  sharedUniforms = null,
  materials = null,
  disposableGeos = [],
  disposableMats = [],
  swayTendrils = [],
  addGlowBuds = false
}) {
  const bridgeGroup = new THREE.Group();
  bridgeGroup.name = 'NaturalIntertwinedVineBridge';
  const rand = mulberry32((Math.abs(Number(seed) || 1) * 353 + 17) >>> 0);

  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const spanLen = Math.max(0.18, Math.hypot(dx, dz));
  const dirX = dx / spanLen;
  const dirZ = dz / spanLen;
  const perpX = -dirZ;
  const perpZ = dirX;
  const yaw = Math.atan2(dirX, dirZ);
  const scaleFactor = Math.max(0.85, Math.min(2.6, spanLen / 0.95));

  // 若未传入共享材质，按山体同源着色器构建老藤/细藤/青苔石踏面/嫩叶材质
  const ownMats = !materials;
  const gnarledVineMat = materials?.gnarledVineMat || applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x3f3328, roughness: 0.92, metalness: 0.02 }),
    sharedUniforms,
    { rockMix: 0.36, snowMix: 0.64, rimBoost: 0.14 }
  );
  const tendrilMat = materials?.tendrilMat || applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x333b2a, roughness: 0.88, metalness: 0.02 }),
    sharedUniforms,
    { rockMix: 0.30, snowMix: 0.56, rimBoost: 0.14 }
  );
  const treadMat = materials?.treadMat || applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x5c646a, roughness: 0.90, metalness: 0.02 }),
    sharedUniforms,
    { rockMix: 0.72, snowMix: 0.72, rimBoost: 0.12 }
  );
  const vineLeafMat = materials?.vineLeafMat || applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x3e6b3a, roughness: 0.78, metalness: 0.02, side: THREE.DoubleSide }),
    sharedUniforms,
    { rockMix: 0.18, snowMix: 0.66, rimBoost: 0.18 }
  );
  const glowBudMat = materials?.glowBudMat || new THREE.MeshBasicMaterial({ color: 0xdff5b8 });
  if (ownMats) {
    disposableMats.push(gnarledVineMat, tendrilMat, treadMat, vineLeafMat, glowBudMat);
  }

  const curvePoint = (t, sideOff = 0, yOff = 0) => {
    const tc = Math.max(-0.14, Math.min(1.14, t));
    const midBell = Math.sin(Math.max(0, Math.min(1, tc)) * Math.PI);
    const yArch = archRise > 0 ? midBell * archRise : -midBell * sag;
    // 两端超出 [0,1] 向下深扎山崖岩石内部，形成“从崖石里自然长出”的抓地藤根
    const rootDive = tc < 0 ? tc * 0.42 * scaleFactor : (tc > 1 ? -(tc - 1) * 0.42 * scaleFactor : 0);
    return new THREE.Vector3(
      a.x * (1 - tc) + b.x * tc + perpX * sideOff,
      a.y * (1 - tc) + b.y * tc + yArch + yOff + rootDive,
      a.z * (1 - tc) + b.z * tc + perpZ * sideOff
    );
  };

  // 1) 两侧粗壮扭结深褐老藤主干（双股麻花状缠绕 + 两端抓岩根须）
  const mainRadius = Math.max(0.011, width * 0.115);
  const twistRadius = mainRadius * 0.56;
  const tubeSegs = mobile ? 16 : 24;

  for (const sgn of [-1, 1]) {
    const baseSide = sgn * (width * 0.46);
    const primaryPts = [];
    const braidedPts = [];
    const handrailPts = [];

    for (let k = 0; k <= 12; k++) {
      const t = -0.10 + (k / 12) * 1.20;
      const organicWiggle = Math.sin(t * Math.PI * 3.0 + sgn * 1.2) * (width * 0.075);
      const yWiggle = Math.cos(t * Math.PI * 2.5 + sgn) * (mainRadius * 0.55);
      primaryPts.push(curvePoint(t, baseSide + organicWiggle, -mainRadius * 0.35 + yWiggle));

      // 第二股缠绕老藤绕主干螺旋攀附
      const helixA = t * Math.PI * 7.5 + sgn * 0.8;
      braidedPts.push(curvePoint(
        t,
        baseSide + organicWiggle + Math.cos(helixA) * mainRadius * 1.35,
        -mainRadius * 0.35 + yWiggle + Math.sin(helixA) * mainRadius * 1.35
      ));

      // 自然弯曲的藤蔓扶手（在跨中随重力自然下垂，两端回扎入岩壁老根）
      if (k >= 1 && k <= 11) {
        const ht = Math.max(-0.06, Math.min(1.06, t));
        const railLift = Math.sin(Math.max(0, Math.min(1, ht)) * Math.PI) * (width * 0.58)
          + (1 - Math.sin(Math.max(0, Math.min(1, ht)) * Math.PI)) * (width * 0.34);
        const railSway = Math.sin(ht * Math.PI * 4.0 + sgn * 2.1) * (width * 0.08);
        handrailPts.push(curvePoint(ht, baseSide * 1.08 + railSway, railLift));
      }
    }

    const pGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(primaryPts), tubeSegs, mainRadius, 6, false);
    const bGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(braidedPts), tubeSegs, twistRadius, 5, false);
    const hGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(handrailPts), Math.max(12, tubeSegs - 4), mainRadius * 0.54, 5, false);
    disposableGeos.push(pGeo, bGeo, hGeo);
    bridgeGroup.add(
      new THREE.Mesh(pGeo, gnarledVineMat),
      new THREE.Mesh(bGeo, tendrilMat),
      new THREE.Mesh(hGeo, tendrilMat)
    );

    // 侧向斜拉藤蔓筋（代替生硬木柱，将扶手藤与主干藤自然编织拉紧）
    const tieCount = mobile ? 4 : 6;
    for (let ti = 1; ti <= tieCount; ti++) {
      const tt = ti / (tieCount + 1);
      const pLow = curvePoint(tt, baseSide, -mainRadius * 0.2);
      const railLift = Math.sin(tt * Math.PI) * (width * 0.58) + (1 - Math.sin(tt * Math.PI)) * (width * 0.34);
      const pTop = curvePoint(tt + (ti % 2 === 0 ? 0.03 : -0.03), baseSide * 1.08, railLift);
      const pMid = pLow.clone().lerp(pTop, 0.5);
      pMid.x += perpX * sgn * (width * 0.05);
      pMid.z += perpZ * sgn * (width * 0.05);
      const tieGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([pLow, pMid, pTop]), 5, mainRadius * 0.34, 4, false);
      disposableGeos.push(tieGeo);
      bridgeGroup.add(new THREE.Mesh(tieGeo, tendrilMat));
    }

    // 两端抓岩藤爪根（牢牢扣入崖石缝隙）
    for (const endT of [0.02, 0.98]) {
      const rootStart = curvePoint(endT, baseSide, 0.01);
      const dirSign = endT < 0.5 ? -1 : 1;
      const rootMid = rootStart.clone().add(new THREE.Vector3(
        dirX * dirSign * 0.07 * scaleFactor + perpX * sgn * 0.05 * scaleFactor,
        -0.02 * scaleFactor,
        dirZ * dirSign * 0.07 * scaleFactor + perpZ * sgn * 0.05 * scaleFactor
      ));
      const rootTip = rootMid.clone().add(new THREE.Vector3(
        dirX * dirSign * 0.06 * scaleFactor + perpX * sgn * 0.04 * scaleFactor,
        -0.11 * scaleFactor,
        dirZ * dirSign * 0.06 * scaleFactor + perpZ * sgn * 0.04 * scaleFactor
      ));
      const rootGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([rootStart, rootMid, rootTip]), 6, mainRadius * 0.72, 5, false);
      disposableGeos.push(rootGeo);
      bridgeGroup.add(new THREE.Mesh(rootGeo, gnarledVineMat));
    }
  }

  // 2) 老藤托起的天然风化扁青石 / 旧木踏面（不规则自然排布 + 缝隙暗翠苔垫）
  const stepCount = Math.max(7, Math.min(mobile ? 12 : 18, Math.round(spanLen / (width * 0.52))));
  const treadGeo = new THREE.CylinderGeometry(width * 0.44, width * 0.48, Math.max(0.012, width * 0.11), 7);
  treadGeo.scale(1.12, 1.0, 0.56);
  const mossPadGeo = new THREE.IcosahedronGeometry(width * 0.16, 0);
  mossPadGeo.scale(1.25, 0.45, 0.95);
  disposableGeos.push(treadGeo, mossPadGeo);

  for (let i = 0; i <= stepCount; i++) {
    const t = i / stepCount;
    const p = curvePoint(t, (rand() - 0.5) * width * 0.07, 0.004);
    const pN = curvePoint(Math.min(1, t + 0.04), 0, 0.004);
    const pP = curvePoint(Math.max(0, t - 0.04), 0, 0.004);
    const slopePitch = -Math.atan2(pN.y - pP.y, Math.max(0.001, Math.hypot(pN.x - pP.x, pN.z - pP.z)));

    const step = new THREE.Mesh(treadGeo, treadMat);
    step.position.copy(p);
    step.rotation.order = 'YXZ';
    step.rotation.y = yaw + (rand() - 0.5) * 0.18;
    step.rotation.x = slopePitch + (rand() - 0.5) * 0.04;
    step.scale.set(0.88 + rand() * 0.24, 0.85 + rand() * 0.28, 0.86 + rand() * 0.28);
    bridgeGroup.add(step);

    // 踏面缝隙与边缘随机点缀暗翠苔垫
    if (rand() < 0.58) {
      const mSgn = rand() > 0.5 ? 1 : -1;
      const moss = new THREE.Mesh(mossPadGeo, vineLeafMat);
      moss.position.copy(curvePoint(t, mSgn * width * (0.34 + rand() * 0.12), 0.008));
      moss.rotation.y = rand() * Math.PI * 2;
      moss.scale.setScalar(0.65 + rand() * 0.65);
      bridgeGroup.add(moss);
    }
  }

  // 3) 自然下垂、随风轻晃的藤须 + 嫩绿小叶（高空桥额外点缀几颗柔和微光露芽）
  const tendrilCount = mobile ? 6 : 12;
  const leafGeo = new THREE.ConeGeometry(Math.max(0.009, width * 0.075), Math.max(0.026, width * 0.22), 4);
  leafGeo.scale(0.35, 1.0, 1.0);
  const budGeo = addGlowBuds ? new THREE.SphereGeometry(Math.max(0.006, width * 0.048), 6, 6) : null;
  disposableGeos.push(leafGeo);
  if (budGeo) disposableGeos.push(budGeo);

  for (let i = 0; i < tendrilCount; i++) {
    const t = 0.12 + (i / Math.max(1, tendrilCount - 1)) * 0.76 + (rand() - 0.5) * 0.05;
    const sgn = i % 2 === 0 ? 1 : -1;
    const hangLen = (0.12 + rand() * 0.22) * scaleFactor;
    const anchor = curvePoint(t, sgn * width * 0.48, -mainRadius * 0.3);

    const pivot = new THREE.Group();
    pivot.position.copy(anchor);

    const tPts = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3((rand() - 0.5) * 0.02 * scaleFactor, -hangLen * 0.48, (rand() - 0.5) * 0.02 * scaleFactor),
      new THREE.Vector3((rand() - 0.5) * 0.04 * scaleFactor, -hangLen, (rand() - 0.5) * 0.04 * scaleFactor)
    ];
    const tGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tPts), 6, Math.max(0.0024, mainRadius * 0.24), 4, false);
    disposableGeos.push(tGeo);
    pivot.add(new THREE.Mesh(tGeo, tendrilMat));

    // 每条垂藤点缀 2~3 片清雅小藤叶
    const leavesPer = mobile ? 2 : 3;
    for (let li = 0; li < leavesPer; li++) {
      const lt = 0.28 + (li / leavesPer) * 0.62;
      const lp = new THREE.Vector3().lerpVectors(tPts[0], tPts[2], lt);
      const leaf = new THREE.Mesh(leafGeo, vineLeafMat);
      leaf.position.copy(lp);
      leaf.rotation.set((rand() - 0.5) * 0.8, rand() * Math.PI * 2, (li % 2 === 0 ? 1 : -1) * 0.65);
      pivot.add(leaf);
    }

    if (budGeo && i % 3 === 0) {
      const bud = new THREE.Mesh(budGeo, glowBudMat);
      bud.position.copy(tPts[2]);
      pivot.add(bud);
    }

    bridgeGroup.add(pivot);
    swayTendrils.push({
      pivot,
      phase: rand() * Math.PI * 2,
      speed: 1.25 + rand() * 0.75,
      amp: 0.065 + rand() * 0.055
    });
  }

  return bridgeGroup;
}

// 实体化整座浮山的立体路网：3A 同源青石板 + 路缘苔石 + 自然古藤蔓跨溪桥与双峰古藤桥 + 观景木栈台
export function buildMountainTrailGroup(trail, { field, mobile = false, sharedUniforms = null, pbrMaps = null }) {
  const group = new THREE.Group();
  const disposableGeos = [];
  const disposableMats = [];
  const swayTendrils = [];

  const stoneMat = applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({
      color: 0xaab6c2,
      map: pbrMaps?.slabDiff || null,
      normalMap: pbrMaps?.slabNor || null,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: pbrMaps?.slabArm || null,
      roughness: 0.90,
      metalness: 0.03
    }),
    sharedUniforms,
    { rockMix: 0.54, snowMix: 0.78, rimBoost: 0.22 }
  );
  const flagstoneMat = createFlagstonePBRMaterial(pbrMaps, sharedUniforms);
  const warmWoodMat = applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x625a52, roughness: 0.86, metalness: 0.04 }),
    sharedUniforms,
    { rockMix: 0.44, snowMix: 0.72, rimBoost: 0.20 }
  );
  const darkWoodMat = applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x343a42, roughness: 0.90, metalness: 0.04 }),
    sharedUniforms,
    { rockMix: 0.52, snowMix: 0.45, rimBoost: 0.16 }
  );
  const railWoodMat = applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x5c4743, roughness: 0.80, metalness: 0.05 }),
    sharedUniforms,
    { rockMix: 0.42, snowMix: 0.58, rimBoost: 0.18 }
  );
  const ropeGoldMat = applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x8ea6b5, roughness: 0.55, metalness: 0.30 }),
    sharedUniforms,
    { rockMix: 0.30, snowMix: 0.30, rimBoost: 0.26 }
  );
  const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xf4dca0 });
  disposableMats.push(stoneMat, flagstoneMat, warmWoodMat, darkWoodMat, railWoodMat, ropeGoldMat, lampGlowMat);

  // 1) 3A 立体手凿不规则青石板台阶 + 路缘苔石（紧贴物理开挖山道床，支持真实光影投影与错缝生苔）
  const rand = mulberry32(88317);
  const slabSlots = [];
  const curbSlots = [];
  const pavX = field.pavilionSpot.x;
  const pavZ = field.pavilionSpot.z;
  const deckX = trail.overlookDeck.x;
  const deckZ = trail.overlookDeck.z;
  const brA = trail.bridge.a;
  const brB = trail.bridge.b;
  const skyA = trail.skyBridge?.a || null;
  const skyB = trail.skyBridge?.b || null;

  const isBlockedSpot = (x, z, pad = 0) => {
    if (Math.hypot(x - pavX, z - pavZ) < 0.22 + pad) return true;
    if (Math.hypot(x - deckX, z - deckZ) < 0.145 + pad) return true;
    if (Math.hypot(x - brA.x, z - brA.z) < 0.115 + pad) return true;
    if (Math.hypot(x - brB.x, z - brB.z) < 0.115 + pad) return true;
    if (skyA && Math.hypot(x - skyA.x, z - skyA.z) < 0.105 + pad) return true;
    if (skyB && Math.hypot(x - skyB.x, z - skyB.z) < 0.105 + pad) return true;
    const { lz } = field.toLocal(x, z);
    if (field.distanceToStream(x, z) < field.streamHalfWidth(lz) + 0.06 + pad) return true;
    return false;
  };

  const baseStepSpacing = mobile ? 0.118 : 0.096;
  const curbSpacing = mobile ? 0.30 : 0.21;
  const gritSlots = [];

  for (const edge of trail.edges) {
    if (edge.kind !== 'stone_steps' || edge.totalLen < 0.08) continue;
    const isBranch = !!edge.isBranch;
    const widthScale = isBranch ? 0.76 : 1.0;
    let dist = 0.04;
    let stepIdx = 0;

    while (dist < edge.totalLen - 0.03) {
      const u = dist / edge.totalLen;
      const p = edge.sampleAt(u);
      const perpX = -p.tz;
      const perpZ = p.tx;

      if (!isBlockedSpot(p.x, p.z, 0)) {
        const probePose = sampleFourPointConformPose({
          field,
          x: p.x,
          z: p.z,
          tx: p.tx,
          tz: p.tz,
          halfWidth: 0.044 * widthScale,
          halfLength: 0.032,
          embedRatio: 0.40
        });
        const doPair = !isBranch && !mobile && probePose.localSlope < 0.24 && rand() < 0.32;

        if (doPair) {
          for (const sgn of [-1, 1]) {
            const lat = sgn * (0.032 + rand() * 0.012);
            const sx = p.x + perpX * lat + p.tx * (rand() - 0.5) * 0.020;
            const sz = p.z + perpZ * lat + p.tz * (rand() - 0.5) * 0.020;
            if (isBlockedSpot(sx, sz, -0.01)) continue;
            const pose = sampleFourPointConformPose({
              field,
              x: sx,
              z: sz,
              tx: p.tx,
              tz: p.tz,
              halfWidth: 0.028 * widthScale,
              halfLength: 0.026,
              embedRatio: 0.42
            });
            slabSlots.push({
              x: sx,
              y: pose.y,
              z: sz,
              yaw: pose.yaw + (rand() - 0.5) * 0.32,
              pitch: pose.pitch + (rand() - 0.5) * 0.035,
              roll: pose.roll + (rand() - 0.5) * 0.03,
              sx: (0.044 + rand() * 0.016) * widthScale,
              sy: 0.90 + rand() * 0.18,
              sz: 0.036 + rand() * 0.014,
              tone: 0.88 + rand() * 0.16,
              cool: rand()
            });
          }
        } else {
          const lat = (stepIdx % 2 === 0 ? 1 : -1) * (0.010 + rand() * 0.012) * widthScale;
          const sx = p.x + perpX * lat;
          const sz = p.z + perpZ * lat;
          const pose = sampleFourPointConformPose({
            field,
            x: sx,
            z: sz,
            tx: p.tx,
            tz: p.tz,
            halfWidth: 0.045 * widthScale,
            halfLength: 0.030,
            embedRatio: probePose.localSlope > 0.26 ? 0.44 : 0.40
          });
          slabSlots.push({
            x: sx,
            y: pose.y,
            z: sz,
            yaw: pose.yaw + (rand() - 0.5) * 0.24,
            pitch: pose.pitch + (rand() - 0.5) * 0.03,
            roll: pose.roll + (rand() - 0.5) * 0.03,
            sx: (0.070 + rand() * 0.024) * widthScale,
            sy: 0.92 + rand() * 0.18,
            sz: (0.036 + rand() * 0.014) * (pose.localSlope > 0.28 ? 0.92 : 1.04),
            tone: 0.88 + rand() * 0.16,
            cool: rand()
          });
        }

        // 在石阶缝隙与路肩随机压入细碎路缘石粒，进一步柔化石板与坡面交界
        if (!mobile && rand() < 0.55) {
          const gSide = rand() > 0.5 ? 1 : -1;
          const gLat = gSide * ((isBranch ? 0.068 : 0.092) + rand() * 0.034);
          const gx = p.x + perpX * gLat + p.tx * (rand() - 0.5) * 0.04;
          const gz = p.z + perpZ * gLat + p.tz * (rand() - 0.5) * 0.04;
          if (!isBlockedSpot(gx, gz, -0.01)) {
            const gy = field.sampleSurfaceY(gx, gz, 3);
            if (Number.isFinite(gy) && gy > 0.04) {
              gritSlots.push({
                x: gx,
                y: gy - 0.004,
                z: gz,
                yaw: rand() * Math.PI * 2,
                pitch: (rand() - 0.5) * 0.4,
                roll: (rand() - 0.5) * 0.4,
                sx: 0.75 + rand() * 0.95,
                sy: 0.65 + rand() * 0.65,
                sz: 0.75 + rand() * 0.95,
                tone: 0.68 + rand() * 0.30,
                cool: rand()
              });
            }
          }
        }
      }

      const slopePace = p.y > 0.75 ? 0.86 : 1.0;
      dist += baseStepSpacing * slopePace * (0.84 + rand() * 0.34);
      stepIdx++;
    }

    // 路肩护缘石块（沿弯道外侧与内侧零星嵌埋，增强山径边缘立体轮廓与光影咬合）
    let cDist = 0.08 + rand() * 0.08;
    let cSideFlip = rand() > 0.5 ? 1 : -1;
    while (cDist < edge.totalLen - 0.06) {
      const u = cDist / edge.totalLen;
      const p = edge.sampleAt(u);
      const perpX = -p.tz;
      const perpZ = p.tx;
      const side = cSideFlip;
      cSideFlip *= -1;
      const lat = side * ((isBranch ? 0.096 : 0.124) + rand() * 0.022);
      const cx = p.x + perpX * lat;
      const cz = p.z + perpZ * lat;
      if (Math.hypot(cx, cz) < 1.68 && !isBlockedSpot(cx, cz, 0.01)) {
        const cy = field.sampleSurfaceY(cx, cz, 3);
        if (Number.isFinite(cy) && cy > 0.04) {
          curbSlots.push({
            x: cx,
            y: cy - 0.015,
            z: cz,
            yaw: Math.atan2(p.tx, p.tz) + (rand() - 0.5) * 1.4,
            pitch: (rand() - 0.5) * 0.28,
            roll: (rand() - 0.5) * 0.28,
            sx: 0.78 + rand() * 0.68,
            sy: 0.62 + rand() * 0.52,
            sz: 0.82 + rand() * 0.72,
            tone: 0.76 + rand() * 0.28,
            cool: rand()
          });
        }
      }
      cDist += curbSpacing * (0.72 + rand() * 0.56);
    }
  }

  const instDummy = new THREE.Object3D();
  const instColor = new THREE.Color();
  instDummy.rotation.order = 'YXZ';

  if (slabSlots.length > 0) {
    const slabGeo = createDeepBuriedFlagstoneGeometry();
    disposableGeos.push(slabGeo);
    const slabInst = new THREE.InstancedMesh(slabGeo, flagstoneMat, slabSlots.length);
    slabInst.castShadow = !mobile;
    slabInst.receiveShadow = !mobile;
    slabSlots.forEach((sl, idx) => {
      instDummy.position.set(sl.x, sl.y, sl.z);
      instDummy.rotation.set(sl.pitch, sl.yaw, sl.roll);
      instDummy.scale.set(sl.sx, sl.sy, sl.sz);
      instDummy.updateMatrix();
      slabInst.setMatrixAt(idx, instDummy.matrix);
      // 每块青石板微调冷暖明暗（青灰岩 / 浅花岗 / 微湿深岩）
      instColor.setRGB(
        sl.tone * (0.94 + sl.cool * 0.08),
        sl.tone * (0.97 + sl.cool * 0.05),
        sl.tone * (1.02 - sl.cool * 0.05)
      );
      slabInst.setColorAt(idx, instColor);
    });
    slabInst.instanceMatrix.needsUpdate = true;
    if (slabInst.instanceColor) slabInst.instanceColor.needsUpdate = true;
    group.add(slabInst);
  }

  if (curbSlots.length > 0) {
    const curbGeo = createNaturalCurbstoneGeometry();
    disposableGeos.push(curbGeo);
    const curbInst = new THREE.InstancedMesh(curbGeo, flagstoneMat, curbSlots.length);
    curbInst.castShadow = !mobile;
    curbInst.receiveShadow = !mobile;
    curbSlots.forEach((cb, idx) => {
      instDummy.position.set(cb.x, cb.y, cb.z);
      instDummy.rotation.set(cb.pitch, cb.yaw, cb.roll);
      instDummy.scale.set(cb.sx, cb.sy, cb.sz);
      instDummy.updateMatrix();
      curbInst.setMatrixAt(idx, instDummy.matrix);
      instColor.setRGB(
        cb.tone * (0.90 + cb.cool * 0.08),
        cb.tone * (0.96 + cb.cool * 0.04),
        cb.tone * (0.98 - cb.cool * 0.04)
      );
      curbInst.setColorAt(idx, instColor);
    });
    curbInst.instanceMatrix.needsUpdate = true;
    if (curbInst.instanceColor) curbInst.instanceColor.needsUpdate = true;
    group.add(curbInst);
  }

  if (gritSlots.length > 0) {
    const gritGeo = createTrailGritPebbleGeometry();
    disposableGeos.push(gritGeo);
    const gritInst = new THREE.InstancedMesh(gritGeo, flagstoneMat, gritSlots.length);
    gritInst.receiveShadow = !mobile;
    gritSlots.forEach((gr, idx) => {
      instDummy.position.set(gr.x, gr.y, gr.z);
      instDummy.rotation.set(gr.pitch, gr.yaw, gr.roll);
      instDummy.scale.set(gr.sx, gr.sy, gr.sz);
      instDummy.updateMatrix();
      gritInst.setMatrixAt(idx, instDummy.matrix);
      instColor.setRGB(
        gr.tone * (0.88 + gr.cool * 0.08),
        gr.tone * (0.94 + gr.cool * 0.04),
        gr.tone * (0.96 - gr.cool * 0.04)
      );
      gritInst.setColorAt(idx, instColor);
    });
    gritInst.instanceMatrix.needsUpdate = true;
    if (gritInst.instanceColor) gritInst.instanceColor.needsUpdate = true;
    group.add(gritInst);
  }

  // 1b) 沿主环弯道与桥口稀疏点缀「古石微光路灯柱」，勾勒环山步道的蜿蜒走向与夜间温暖层次
  const lanternSlots = [];
  for (const edge of trail.edges) {
    if (edge.kind !== 'stone_steps') continue;
    let accum = 0.25;
    for (let i = 1; i < edge.samples.length - 1; i++) {
      const prev = edge.samples[i - 1];
      const cur = edge.samples[i];
      accum += Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
      if (accum < (mobile ? 0.72 : 0.52)) continue;
      accum = 0;
      if (Math.hypot(cur.x - trail.overlookDeck.x, cur.z - trail.overlookDeck.z) < 0.20) continue;
      const outDot = (-cur.tz) * cur.x + cur.tx * cur.z;
      const outSgn = outDot >= 0 ? 1 : -1;
      const kx = cur.x + (-cur.tz) * outSgn * 0.095;
      const kz = cur.z + cur.tx * outSgn * 0.095;
      const ky = field.sampleSurfaceY(kx, kz, 3);
      if (!Number.isFinite(ky) || ky < 0.05) continue;
      lanternSlots.push({
        x: kx,
        y: ky,
        z: kz,
        yaw: Math.atan2(cur.tx, cur.tz) + (rand() - 0.5) * 0.25
      });
    }
  }
  if (lanternSlots.length > 0) {
    const pillarGeo = new THREE.CylinderGeometry(0.0085, 0.012, 0.058, 6);
    const capGeo = new THREE.ConeGeometry(0.022, 0.016, 6);
    const bulbGeo = new THREE.SphereGeometry(0.0085, 6, 6);
    disposableGeos.push(pillarGeo, capGeo, bulbGeo);

    const pillarInst = new THREE.InstancedMesh(pillarGeo, stoneMat, lanternSlots.length);
    const capInst = new THREE.InstancedMesh(capGeo, stoneMat, lanternSlots.length);
    const bulbInst = new THREE.InstancedMesh(bulbGeo, lampGlowMat, lanternSlots.length);
    const dummy = new THREE.Object3D();

    lanternSlots.forEach((ls, idx) => {
      dummy.rotation.set(0, ls.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.position.set(ls.x, ls.y + 0.026, ls.z);
      dummy.updateMatrix();
      pillarInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(ls.x, ls.y + 0.068, ls.z);
      dummy.updateMatrix();
      capInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(ls.x, ls.y + 0.056, ls.z);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(idx, dummy.matrix);
    });
    pillarInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    bulbInst.instanceMatrix.needsUpdate = true;
    group.add(pillarInst, capInst, bulbInst);
  }

  // 2) 跨溪自然古藤蔓桥（粗壮扭结老藤扎根溪岸岩隙 + 细藤扶手 + 青苔扁石踏面 + 随风摇曳垂藤）
  const { a: bA, b: bB, peakY } = trail.bridge;
  const bDx = bB.x - bA.x;
  const bDz = bB.z - bA.z;
  const bLen = Math.max(0.18, Math.hypot(bDx, bDz));
  const bDirX = bDx / bLen;
  const bDirZ = bDz / bLen;
  const bPerpX = -bDirZ;
  const bPerpZ = bDirX;
  const archRise = Math.max(0.055, peakY - (bA.y + bB.y) * 0.5);

  const vineBridgeMats = {
    gnarledVineMat: darkWoodMat,
    tendrilMat: railWoodMat,
    treadMat: stoneMat,
    vineLeafMat: applyMountainHarmonizedShader(
      new THREE.MeshStandardMaterial({ color: 0x3b6638, roughness: 0.80, metalness: 0.02, side: THREE.DoubleSide }),
      sharedUniforms,
      { rockMix: 0.22, snowMix: 0.68, rimBoost: 0.16 }
    ),
    glowBudMat: lampGlowMat
  };
  disposableMats.push(vineBridgeMats.vineLeafMat);

  const streamVineBridge = buildNaturalVineBridge({
    a: bA,
    b: bB,
    archRise,
    sag: 0,
    width: 0.122,
    seed: 1031,
    mobile,
    sharedUniforms,
    materials: vineBridgeMats,
    disposableGeos,
    disposableMats,
    swayTendrils,
    addGlowBuds: false
  });
  group.add(streamVineBridge);

  // 3) ✨ 双峰凌空自然古藤蔓桥（待 R2 3A 活体盘根古藤桥就绪后自动热替换为真实 Blender 雕刻盘根桥）
  let skyVineBridge = null;
  if (trail.skyBridge) {
    const { a: sA, b: sB, sag } = trail.skyBridge;
    skyVineBridge = buildNaturalVineBridge({
      a: sA,
      b: sB,
      archRise: 0,
      sag: Math.max(0.05, sag || 0.08),
      width: 0.114,
      seed: 2089,
      mobile,
      sharedUniforms,
      materials: vineBridgeMats,
      disposableGeos,
      disposableMats,
      swayTendrils,
      addGlowBuds: true
    });
    group.add(skyVineBridge);
  }

  // R2 3A 活体盘根古藤桥热替换（同步覆盖跨溪桥与双峰悬谷桥，彻底呈现盘根错节的自然植物生长感）
  let livingBridge3AGroup = null;
  function mount3AVineBridge(gltfScene) {
    if (!gltfScene) return false;
    if (livingBridge3AGroup) {
      livingBridge3AGroup.traverse((c) => {
        if (c.isMesh && c.material) {
          if (Array.isArray(c.material)) c.material.forEach((m) => m?.dispose?.());
          else c.material.dispose?.();
        }
      });
      group.remove(livingBridge3AGroup);
      livingBridge3AGroup = null;
    }

    const holder = new THREE.Group();
    holder.name = 'LivingVineBridge3A_Origin';

    const placeBridge = (endA, endB, widthScale = 1.0, yLift = 0.025) => {
      const dx = endB.x - endA.x;
      const dz = endB.z - endA.z;
      const dy = endB.y - endA.y;
      const span = Math.max(0.20, Math.hypot(dx, dz));
      const midX = (endA.x + endB.x) * 0.5;
      const midY = (endA.y + endB.y) * 0.5 + yLift;
      const midZ = (endA.z + endB.z) * 0.5;
      const yaw = Math.atan2(-dz, dx);
      const pitch = Math.atan2(dy, span);

      const wrap = new THREE.Group();
      wrap.position.set(midX, midY, midZ);
      wrap.rotation.order = 'YXZ';
      wrap.rotation.y = yaw;
      wrap.rotation.z = pitch;

      const clone = gltfScene.clone(true);
      // 3A 活体盘根古藤桥标准净跨 2.60，按真实跨度 1.12 倍缩放使两端粗壮树根爪深扎进崖壁
      const sx = (span * 1.12) / 2.60;
      const syz = Math.max(0.24, Math.min(0.68, sx * 1.08 * widthScale));
      clone.scale.set(sx, syz, syz);
      clone.traverse((o) => {
        if (!o.isMesh) return;
        if (!mobile) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
        if (o.material) {
          o.material = o.material.clone();
          if (typeof o.material.roughness === 'number') o.material.roughness = Math.max(o.material.roughness, 0.72);
          applyMountainHarmonizedShader(o.material, sharedUniforms, { rockMix: 0.22, snowMix: 0.72, rimBoost: 0.16 });
        }
      });
      wrap.add(clone);
      holder.add(wrap);
    };

    placeBridge(bA, bB, 1.05, Math.max(0.02, archRise * 0.45));
    if (trail.skyBridge) {
      placeBridge(trail.skyBridge.a, trail.skyBridge.b, 0.96, 0.015);
    }

    streamVineBridge.visible = false;
    if (skyVineBridge) skyVineBridge.visible = false;
    livingBridge3AGroup = holder;
    group.add(holder);
    return true;
  }

  // 4) 临崖观景木栈台
  const deck = trail.overlookDeck;
  const deckYaw = Math.atan2(deck.outX, deck.outZ);
  const deckGroup = new THREE.Group();
  deckGroup.position.set(deck.x, deck.y + 0.022, deck.z);
  deckGroup.rotation.y = deckYaw;

  const deckW = 0.22;
  const deckD = 0.19;
  const deckPlankGeo = new THREE.BoxGeometry(deckW, 0.013, 0.034);
  disposableGeos.push(deckPlankGeo);
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Mesh(deckPlankGeo, warmWoodMat);
    p.position.set(0, 0, -deckD * 0.42 + i * (deckD * 0.21));
    deckGroup.add(p);
  }

  const deckPileGeo = new THREE.CylinderGeometry(0.011, 0.013, 0.24, 6);
  const deckPostGeo = new THREE.CylinderGeometry(0.007, 0.008, 0.072, 6);
  disposableGeos.push(deckPileGeo, deckPostGeo);
  for (const sx of [-deckW * 0.44, deckW * 0.44]) {
    for (const sz of [-deckD * 0.44, deckD * 0.44]) {
      const pile = new THREE.Mesh(deckPileGeo, darkWoodMat);
      pile.position.set(sx, -0.115, sz);
      deckGroup.add(pile);
    }
    const post = new THREE.Mesh(deckPostGeo, railWoodMat);
    post.position.set(sx, 0.036, deckD * 0.44);
    deckGroup.add(post);
  }
  const midPost = new THREE.Mesh(deckPostGeo, railWoodMat);
  midPost.position.set(0, 0.036, deckD * 0.44);
  const frontRailGeo = new THREE.BoxGeometry(deckW * 0.92, 0.010, 0.010);
  disposableGeos.push(frontRailGeo);
  const frontRail = new THREE.Mesh(frontRailGeo, railWoodMat);
  frontRail.position.set(0, 0.068, deckD * 0.44);
  deckGroup.add(midPost, frontRail);
  group.add(deckGroup);

  // 5) 桥头、栈台与幽林终点路畔微光矮石灯
  const lampSpots = [
    { x: bA.x + bPerpX * 0.135, z: bA.z + bPerpZ * 0.135 },
    { x: deck.x + deck.outX * 0.16, z: deck.z + deck.outZ * 0.16 }
  ];
  if (trail.groveEnd) lampSpots.push({ x: trail.groveEnd.x + 0.09, z: trail.groveEnd.z + 0.09 });
  else lampSpots.push({ x: trail.backPass.x * 1.06, z: trail.backPass.z * 1.06 });

  const lampPostGeo = new THREE.CylinderGeometry(0.011, 0.015, 0.062, 6);
  const lampCoreGeo = new THREE.BoxGeometry(0.020, 0.022, 0.020);
  const lampHatGeo = new THREE.ConeGeometry(0.032, 0.020, 6);
  disposableGeos.push(lampPostGeo, lampCoreGeo, lampHatGeo);
  for (const ls of lampSpots) {
    if (Math.hypot(ls.x, ls.z) > 1.66) continue;
    const ly = field.sampleSurfaceY(ls.x, ls.z, 4);
    const lg = new THREE.Group();
    const lp = new THREE.Mesh(lampPostGeo, stoneMat);
    lp.position.y = 0.029;
    const lc = new THREE.Mesh(lampCoreGeo, lampGlowMat);
    lc.position.y = 0.068;
    const lh = new THREE.Mesh(lampHatGeo, stoneMat);
    lh.position.y = 0.090;
    lg.add(lp, lc, lh);
    lg.position.set(ls.x, ly - 0.008, ls.z);
    group.add(lg);
  }

  // 按画风 × 季节自动融色（让木拱桥、双峰浮桥、观景栈台与青石板自然融入整体山色）
  let lastThemeKey = '';
  const tmpC = new THREE.Color();
  const snowC = new THREE.Color(0xd7e6f5);
  function updateTheme(styleId = 'ethereal', snowLineOffset = 0.1) {
    const isWinter = snowLineOffset < -0.4;
    const isAutumn = snowLineOffset > 0.03 && snowLineOffset < 0.08;
    const key = `${styleId}_${isWinter ? 'w' : (isAutumn ? 'a' : 'n')}`;
    if (key === lastThemeKey) return;
    lastThemeKey = key;

    if (styleId === 'natural') {
      warmWoodMat.color.setHex(isAutumn ? 0x765e4c : 0x64584c);
      darkWoodMat.color.setHex(0x3a3734);
      railWoodMat.color.setHex(isAutumn ? 0x6f4a3c : 0x5c473e);
      ropeGoldMat.color.setHex(0xa89b80);
      stoneMat.color.setHex(isWinter ? 0xd0dce6 : 0x9aa4ae);
      flagstoneMat.color.setHex(isWinter ? 0xd2dce6 : 0x869099);
    } else if (styleId === 'inkWash') {
      // 水墨意境：淡墨青灰老木 + 焦墨桥柱 + 赭墨扶手
      warmWoodMat.color.setHex(isAutumn ? 0x6b5848 : 0x555e61);
      darkWoodMat.color.setHex(0x272e33);
      railWoodMat.color.setHex(isAutumn ? 0x6b4638 : 0x454f52);
      ropeGoldMat.color.setHex(0x88918e);
      stoneMat.color.setHex(isWinter ? 0xd2dbe2 : 0xb8c2c4);
      flagstoneMat.color.setHex(isWinter ? 0xd8e0e6 : 0xbcc4c6);
    } else if (styleId === 'animeScenic') {
      // 唯美日系：清透风化杉木 + 柔和古木栏杆（低饱和不跳戏）
      warmWoodMat.color.setHex(isAutumn ? 0x87684f : 0x766454);
      darkWoodMat.color.setHex(0x4a3d33);
      railWoodMat.color.setHex(isAutumn ? 0x7f483d : 0x6b4d44);
      ropeGoldMat.color.setHex(0xc2a878);
      stoneMat.color.setHex(isWinter ? 0xdce8f5 : 0xcbd4dc);
      flagstoneMat.color.setHex(isWinter ? 0xe2ecf6 : 0xd2dbe2);
    } else {
      // 仙境玄石：玄青风化老杉木 + 苍黛梁栏 + 幽蓝微光悬索，与玄石青苔山体浑然一体
      warmWoodMat.color.setHex(isAutumn ? 0x5c4f48 : 0x445363);
      darkWoodMat.color.setHex(0x253242);
      railWoodMat.color.setHex(isAutumn ? 0x664840 : 0x3b4d5e);
      ropeGoldMat.color.setHex(isAutumn ? 0xc2a26d : 0x82b4c9);
      stoneMat.color.setHex(isWinter ? 0xd8e8f8 : 0xaab8c7);
      flagstoneMat.color.setHex(isWinter ? 0xd8e8f8 : 0xb4c2d0);
    }

    if (isWinter) {
      warmWoodMat.color.lerp(snowC, 0.44);
      railWoodMat.color.lerp(snowC, 0.34);
      vineBridgeMats.vineLeafMat.color.setHex(0x6e857a);
      tmpC.copy(darkWoodMat.color).lerp(snowC, 0.18);
      darkWoodMat.color.copy(tmpC);
    } else if (isAutumn) {
      vineBridgeMats.vineLeafMat.color.setHex(0x6d6934);
    } else {
      vineBridgeMats.vineLeafMat.color.setHex(styleId === 'inkWash' ? 0x3b4e42 : 0x3b6638);
    }
  }
  updateTheme('ethereal', sharedUniforms?.uSnowLineOffset?.value ?? 0.1);

  function update(time = 0) {
    for (let i = 0; i < swayTendrils.length; i++) {
      const td = swayTendrils[i];
      td.pivot.rotation.z = Math.sin(time * td.speed + td.phase) * td.amp;
      td.pivot.rotation.x = Math.cos(time * td.speed * 0.8 + td.phase) * td.amp * 0.65;
    }
  }

  return {
    group,
    update,
    updateTheme,
    mount3AVineBridge,
    dispose() {
      if (livingBridge3AGroup) {
        livingBridge3AGroup.traverse((c) => {
          if (c.isMesh && c.material) {
            if (Array.isArray(c.material)) c.material.forEach((m) => m?.dispose?.());
            else c.material.dispose?.();
          }
        });
        group.remove(livingBridge3AGroup);
        livingBridge3AGroup = null;
      }
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
    }
  };
}

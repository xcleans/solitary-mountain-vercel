import * as THREE from 'three';
import { mulberry32 } from './seasons.js';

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
           // 自然写实：保留真实木石 PBR 质感，仅柔和融入山体自然风化色调与冬雪，无荧光与卡通勾边
           vec3 natCol = mix(diffuseColor.rgb, envRock * 0.95, uHarmRockMix * 0.62);
           natCol = mix(natCol, uTopColorA * 0.96, snowMask * uHarmSnowMix * 0.85);
           diffuseColor.rgb = natCol;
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

// 实体化整座浮山的立体路网：极轻岩苔踏痕 + 纤巧手凿风化青石阶 + 跨溪木拱桥 + 双峰凌空悬索浮桥 + 观景木栈台
export function buildMountainTrailGroup(trail, { field, mobile = false, sharedUniforms = null }) {
  const group = new THREE.Group();
  const disposableGeos = [];
  const disposableMats = [];

  const stoneMat = applyMountainHarmonizedShader(
    new THREE.MeshStandardMaterial({ color: 0x9aa8b4, roughness: 0.92, metalness: 0.03 }),
    sharedUniforms,
    { rockMix: 0.68, snowMix: 0.80, rimBoost: 0.22 }
  );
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
  disposableMats.push(stoneMat, warmWoodMat, darkWoodMat, railWoodMat, ropeGoldMat, lampGlowMat);

  // 1) 山道路面本体已物理开挖在山体网格（aTrail + 384px 路径距离贴图）并由山体着色器绘制青石板阶；
  // 沿主环弯道与桥口稀疏点缀「古石微光路灯柱」，勾勒环山步道的蜿蜒走向与夜间温暖层次
  const lanternSlots = [];
  const rand = mulberry32(88317);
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

  // 2) 跨溪弧形小木拱桥（纤巧比例，与山体同源着色）
  const { a: bA, b: bB, peakY } = trail.bridge;
  const bDx = bB.x - bA.x;
  const bDz = bB.z - bA.z;
  const bLen = Math.max(0.18, Math.hypot(bDx, bDz));
  const bDirX = bDx / bLen;
  const bDirZ = bDz / bLen;
  const bPerpX = -bDirZ;
  const bPerpZ = bDirX;
  const bYaw = Math.atan2(bDirX, bDirZ);
  const bridgeWidth = 0.128;
  const archRise = Math.max(0.055, peakY - (bA.y + bB.y) * 0.5);

  const bridgePoint = (t, sideOff = 0, yOff = 0) => new THREE.Vector3(
    bA.x * (1 - t) + bB.x * t + bPerpX * sideOff,
    bA.y * (1 - t) + bB.y * t + Math.sin(t * Math.PI) * archRise + yOff,
    bA.z * (1 - t) + bB.z * t + bPerpZ * sideOff
  );

  const plankGeo = new THREE.BoxGeometry(bridgeWidth, 0.015, (bLen / 11) * 0.86);
  disposableGeos.push(plankGeo);
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const p = bridgePoint(t, 0, 0.010);
    const pNext = bridgePoint(Math.min(1, t + 0.04), 0, 0.010);
    const pPrev = bridgePoint(Math.max(0, t - 0.04), 0, 0.010);
    const slopePitch = -Math.atan2(pNext.y - pPrev.y, Math.max(0.001, Math.hypot(pNext.x - pPrev.x, pNext.z - pPrev.z)));
    const plank = new THREE.Mesh(plankGeo, warmWoodMat);
    plank.position.copy(p);
    plank.rotation.order = 'YXZ';
    plank.rotation.y = bYaw;
    plank.rotation.x = slopePitch;
    group.add(plank);
  }

  const postGeo = new THREE.CylinderGeometry(0.007, 0.008, 0.072, 6);
  const pileGeo = new THREE.CylinderGeometry(0.011, 0.013, 0.14, 6);
  disposableGeos.push(postGeo, pileGeo);

  for (const sgn of [-1, 1]) {
    const side = sgn * (bridgeWidth * 0.48);
    const beamPts = [];
    const railPts = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      beamPts.push(bridgePoint(t, side, 0.002));
      railPts.push(bridgePoint(t, side, 0.068));
    }
    const beamGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(beamPts), 14, 0.009, 6, false);
    const railGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 14, 0.007, 6, false);
    disposableGeos.push(beamGeo, railGeo);
    group.add(new THREE.Mesh(beamGeo, darkWoodMat), new THREE.Mesh(railGeo, railWoodMat));

    for (const ptT of [0.04, 0.34, 0.66, 0.96]) {
      const post = new THREE.Mesh(postGeo, railWoodMat);
      post.position.copy(bridgePoint(ptT, side, 0.036));
      group.add(post);
    }
    for (const endT of [0.06, 0.94]) {
      const pile = new THREE.Mesh(pileGeo, darkWoodMat);
      pile.position.copy(bridgePoint(endT, side * 0.85, -0.065));
      group.add(pile);
    }
  }

  // 3) ✨ 双峰凌空悬索浮桥（悬链线微垂木板 + 双侧牌楼桥塔 + 古铜悬索 + 暖光吊灯珠）
  if (trail.skyBridge) {
    const { a: sA, b: sB, sag } = trail.skyBridge;
    const sDx = sB.x - sA.x;
    const sDz = sB.z - sA.z;
    const sLen = Math.max(0.25, Math.hypot(sDx, sDz));
    const sDirX = sDx / sLen;
    const sDirZ = sDz / sLen;
    const sPerpX = -sDirZ;
    const sPerpZ = sDirX;
    const sYaw = Math.atan2(sDirX, sDirZ);
    const skyWidth = 0.115;

    const skyPt = (t, sideOff = 0, yOff = 0) => new THREE.Vector3(
      sA.x * (1 - t) + sB.x * t + sPerpX * sideOff,
      sA.y * (1 - t) + sB.y * t - Math.sin(t * Math.PI) * sag + yOff,
      sA.z * (1 - t) + sB.z * t + sPerpZ * sideOff
    );

    // 14 块镂空缝隙悬索木桥板
    const skyPlanks = mobile ? 10 : 14;
    const skyPlankGeo = new THREE.BoxGeometry(skyWidth, 0.013, (sLen / skyPlanks) * 0.72);
    disposableGeos.push(skyPlankGeo);
    for (let i = 0; i <= skyPlanks; i++) {
      const t = i / skyPlanks;
      const p = skyPt(t, 0, 0.008);
      const pN = skyPt(Math.min(1, t + 0.04), 0, 0.008);
      const pP = skyPt(Math.max(0, t - 0.04), 0, 0.008);
      const pitch = -Math.atan2(pN.y - pP.y, Math.max(0.001, Math.hypot(pN.x - pP.x, pN.z - pP.z)));
      const plank = new THREE.Mesh(skyPlankGeo, warmWoodMat);
      plank.position.copy(p);
      plank.rotation.order = 'YXZ';
      plank.rotation.y = sYaw;
      plank.rotation.x = pitch;
      group.add(plank);
    }

    // 两端桥头纤细古木牌楼塔 + 深嵌山石基座
    const towerPostGeo = new THREE.CylinderGeometry(0.0075, 0.0105, 0.21, 6);
    const towerLintGeo = new THREE.BoxGeometry(skyWidth * 1.28, 0.013, 0.018);
    const towerFootGeo = new THREE.CylinderGeometry(0.082, 0.11, 0.12, 6);
    disposableGeos.push(towerPostGeo, towerLintGeo, towerFootGeo);

    for (const endPt of [sA, sB]) {
      const foot = new THREE.Mesh(towerFootGeo, stoneMat);
      foot.position.set(endPt.x, endPt.y - 0.055, endPt.z);
      group.add(foot);
      for (const sgn of [-1, 1]) {
        const tp = new THREE.Mesh(towerPostGeo, darkWoodMat);
        tp.position.set(endPt.x + sPerpX * sgn * (skyWidth * 0.54), endPt.y + 0.072, endPt.z + sPerpZ * sgn * (skyWidth * 0.54));
        group.add(tp);
      }
      const beam = new THREE.Mesh(towerLintGeo, railWoodMat);
      beam.position.set(endPt.x, endPt.y + 0.165, endPt.z);
      beam.rotation.y = sYaw;
      group.add(beam);
    }

    // 两侧主悬索 + 底部托索 + 竖向拉绳 + 微光吊灯珠
    const hangerGeo = new THREE.CylinderGeometry(0.0018, 0.0018, 1.0, 4);
    const beadGeo = new THREE.SphereGeometry(0.0085, 7, 7);
    disposableGeos.push(hangerGeo, beadGeo);

    for (const sgn of [-1, 1]) {
      const side = sgn * (skyWidth * 0.52);
      const topCablePts = [];
      const botCablePts = [];
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        const cableDip = Math.sin(t * Math.PI) * (sag + 0.075);
        topCablePts.push(new THREE.Vector3(
          sA.x * (1 - t) + sB.x * t + sPerpX * side,
          sA.y * (1 - t) + sB.y * t + 0.155 - cableDip,
          sA.z * (1 - t) + sB.z * t + sPerpZ * side
        ));
        botCablePts.push(skyPt(t, side * 0.92, 0.005));
      }
      const topGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(topCablePts), 16, 0.0038, 5, false);
      const botGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(botCablePts), 16, 0.0036, 5, false);
      disposableGeos.push(topGeo, botGeo);
      group.add(new THREE.Mesh(topGeo, ropeGoldMat), new THREE.Mesh(botGeo, darkWoodMat));

      // 竖向吊索 + 桥索微光小灯珠
      for (const ht of [0.22, 0.50, 0.78]) {
        const pBot = skyPt(ht, side * 0.94, 0.010);
        const topY = sA.y * (1 - ht) + sB.y * ht + 0.155 - Math.sin(ht * Math.PI) * (sag + 0.075);
        const hLen = Math.max(0.03, topY - pBot.y);
        const hanger = new THREE.Mesh(hangerGeo, ropeGoldMat);
        hanger.scale.set(1, hLen, 1);
        hanger.position.set(pBot.x, pBot.y + hLen * 0.5, pBot.z);
        group.add(hanger);

        const bead = new THREE.Mesh(beadGeo, lampGlowMat);
        bead.position.set(pBot.x, topY - 0.005, pBot.z);
        group.add(bead);
      }
    }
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

    if (styleId === 'inkWash') {
      // 水墨意境：淡墨青灰老木 + 焦墨桥柱 + 赭墨扶手
      warmWoodMat.color.setHex(isAutumn ? 0x6b5848 : 0x555e61);
      darkWoodMat.color.setHex(0x272e33);
      railWoodMat.color.setHex(isAutumn ? 0x6b4638 : 0x454f52);
      ropeGoldMat.color.setHex(0x88918e);
      stoneMat.color.setHex(isWinter ? 0xd2dbe2 : 0xb8c2c4);
    } else if (styleId === 'animeScenic') {
      // 唯美日系：清透风化杉木 + 柔和古木栏杆（低饱和不跳戏）
      warmWoodMat.color.setHex(isAutumn ? 0x87684f : 0x766454);
      darkWoodMat.color.setHex(0x4a3d33);
      railWoodMat.color.setHex(isAutumn ? 0x7f483d : 0x6b4d44);
      ropeGoldMat.color.setHex(0xc2a878);
      stoneMat.color.setHex(isWinter ? 0xdce8f5 : 0xcbd4dc);
    } else {
      // 仙境玄石：玄青风化老杉木 + 苍黛梁栏 + 幽蓝微光悬索，与玄石青苔山体浑然一体
      warmWoodMat.color.setHex(isAutumn ? 0x5c4f48 : 0x445363);
      darkWoodMat.color.setHex(0x253242);
      railWoodMat.color.setHex(isAutumn ? 0x664840 : 0x3b4d5e);
      ropeGoldMat.color.setHex(isAutumn ? 0xc2a26d : 0x82b4c9);
      stoneMat.color.setHex(isWinter ? 0xd8e8f8 : 0xaab8c7);
    }

    if (isWinter) {
      warmWoodMat.color.lerp(snowC, 0.44);
      railWoodMat.color.lerp(snowC, 0.34);
      tmpC.copy(darkWoodMat.color).lerp(snowC, 0.18);
      darkWoodMat.color.copy(tmpC);
    }
  }
  updateTheme('ethereal', sharedUniforms?.uSnowLineOffset?.value ?? 0.1);

  return {
    group,
    updateTheme,
    dispose() {
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
    }
  };
}

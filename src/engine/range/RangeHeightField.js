import * as THREE from 'three';

export const HEX_RADIUS = 2.55;
export const HEX_SQRT3 = Math.sqrt(3);
export const HEX_INRADIUS = HEX_RADIUS * HEX_SQRT3 * 0.5; // ~2.20836

// 与 api/_lib/hexRange.js 严格一致的平顶六边形 6 邻域方向
export const HEX_DIRS = [
  [1, 0],   // dir 0: +30°
  [1, -1],  // dir 1: -30°
  [0, -1],  // dir 2: -90°
  [-1, 0],  // dir 3: -150°
  [-1, 1],  // dir 4: +150°
  [0, 1]    // dir 5: +90°
];

export function hexKey(q, r) {
  return `${Math.trunc(q)},${Math.trunc(r)}`;
}

export function hexToWorld(q, r) {
  return {
    x: HEX_RADIUS * 1.5 * q,
    z: HEX_RADIUS * HEX_SQRT3 * (r + q * 0.5)
  };
}

export function hexDist(q1, r1, q2, r2) {
  const dq = q1 - q2;
  const dr = r1 - r2;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

export function canonicalEdgeKey(q1, r1, q2, r2) {
  const a = hexKey(q1, r1);
  const b = hexKey(q2, r2);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(ix, iz, seed) {
  let n = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed | 0, 2147483647);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x, z, seed, octaves = 4) {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise2D(x * freq, z * freq, seed + i * 1013);
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return val / norm;
}

export function ridgedFbm2D(x, z, seed, octaves = 4) {
  let val = 0;
  let amp = 0.52;
  let freq = 1.0;
  let norm = 0;
  let weight = 1.0;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(x * freq, z * freq, seed + i * 2027);
    let r = 1.0 - Math.abs(n * 2.0 - 1.0);
    r = r * r * weight;
    weight = clamp(r * 1.65, 0.25, 1.0);
    val += r * amp;
    norm += amp;
    freq *= 2.12;
    amp *= 0.48;
  }
  return val / norm;
}

// 多项式光滑并集（Metaball smooth-min），让相邻解锁区块自然融合成连续山体与弯曲山谷，彻底消灭正六边形直线折边
function smin(a, b, k) {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0.0, 1.0);
  return b * (1.0 - h) + a * h - k * h * (1.0 - h);
}

// 确定性裂谷边判定（约 25% 的相邻边作为险峻深渊裂谷架设点睛悬索云桥，其余 75% 以连绵山梁/林间垭口自然相连）
export function isChasmEdge(seed, q1, r1, q2, r2, archetypeA = '', archetypeB = '') {
  const key = canonicalEdgeKey(q1, r1, q2, r2);
  let h = (Number(seed) || 102) * 2654435761;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  }
  const bucket = (h >>> 0) % 100;
  // 限制与原点 (0,0) 直接相连的桥数量克制（最多约 1~2 座），外环之间也保持 ~25% 稀疏点睛
  const involvesOrigin = (q1 === 0 && r1 === 0) || (q2 === 0 && r2 === 0);
  const canyonBonus = (archetypeA === 'canyon_falls' || archetypeB === 'canyon_falls') ? 6 : 0;
  const threshold = involvesOrigin ? 24 : (22 + canyonBonus);
  return bucket < threshold;
}

// 从已解锁区块列表中提取所有「裂谷边」用于精确切削深渊峡谷 & 桥头锚定
export function collectChasmEdges(seed, unlockedChunks = []) {
  const byKey = new Map();
  for (const c of unlockedChunks) {
    byKey.set(hexKey(c.q, c.r), c);
  }
  if (!byKey.has('0,0')) {
    byKey.set('0,0', { q: 0, r: 0, archetypeId: 'origin_mountain', worldPos: { x: 0, z: 0 } });
  }

  const edges = [];
  const seen = new Set();
  for (const c of byKey.values()) {
    for (let d = 0; d < 6; d++) {
      const nq = c.q + HEX_DIRS[d][0];
      const nr = c.r + HEX_DIRS[d][1];
      const nk = hexKey(nq, nr);
      const nb = byKey.get(nk);
      if (!nb) continue;
      const ek = canonicalEdgeKey(c.q, c.r, nq, nr);
      if (seen.has(ek)) continue;
      seen.add(ek);
      if (!isChasmEdge(seed, c.q, c.r, nq, nr, c.archetypeId, nb.archetypeId)) continue;

      const pa = hexToWorld(c.q, c.r);
      const pb = hexToWorld(nq, nr);
      const mx = (pa.x + pb.x) * 0.5;
      const mz = (pa.z + pb.z) * 0.5;
      const dx = pb.x - pa.x;
      const dz = pb.z - pa.z;
      const len = Math.hypot(dx, dz) || 1;
      edges.push({
        key: ek,
        a: { q: c.q, r: c.r, x: pa.x, z: pa.z },
        b: { q: nq, r: nr, x: pb.x, z: pb.z },
        mx,
        mz,
        dirX: dx / len, // 沿两峰连线方向（桥跨方向）
        dirZ: dz / len,
        tanX: -dz / len, // 沿共享边方向（峡谷走向）
        tanZ: dx / len
      });
    }
  }
  return edges;
}

// 创建跨区块全局连续山脉高度场（同一世界坐标 (wx, wz) 在任意相邻区块中采样值与法线 100% 一致）
export function createRangeWorldField({ seed, unlockedChunks = [], originField = null }) {
  const safeSeed = (Math.abs(Number(seed) || 102) >>> 0) || 102;
  const centers = [];
  const unlockedSet = new Set(['0,0']);
  centers.push({ q: 0, r: 0, x: 0, z: 0, peakBoost: 0.0, isOrigin: true, archetypeId: 'origin_mountain' });

  for (const c of unlockedChunks) {
    if (!c) continue;
    const k = hexKey(c.q, c.r);
    if (k === '0,0' || unlockedSet.has(k)) continue;
    unlockedSet.add(k);
    const wp = hexToWorld(c.q, c.r);
    const h = (Math.imul(c.q, 73856093) ^ Math.imul(c.r, 19349663) ^ Math.imul(safeSeed, 83492791)) >>> 0;
    const baseBoost = c.archetypeId === 'ridge_spire'
      ? 1.72
      : (c.archetypeId === 'saddle_cloud' ? 1.28 : 1.44);
    const jitterAngle = ((h % 360) * Math.PI) / 180;
    const jitterR = 0.22 + ((h >>> 8) % 35) / 100;
    centers.push({
      q: c.q,
      r: c.r,
      x: wp.x,
      z: wp.z,
      // 峰顶轻微偏心，打破正六边形中心对称的“阵列窝窝头”感
      peakX: wp.x + Math.cos(jitterAngle) * jitterR,
      peakZ: wp.z + Math.sin(jitterAngle) * jitterR,
      peakBoost: baseBoost * (c.macroScaleY || 1.0),
      isOrigin: false,
      archetypeId: c.archetypeId || 'ridge_spire'
    });
  }

  const chasmEdges = collectChasmEdges(safeSeed, unlockedChunks);

  // 主山脉脊线方向角（全山脉统一的东方《千里江山图》奔腾主脉走向）
  const spineAngle = ((safeSeed % 360) * Math.PI) / 180;
  const cosS = Math.cos(spineAngle);
  const sinS = Math.sin(spineAngle);

  // 1) 有机连续山体域边界距离场（Signed Distance: < 0 表示山体内部，> 0 表示星海悬崖之外）
  function sampleOrganicSdf(wx, wz) {
    // 域扭曲：给外轮廓注入大尺度自然海湾/峭壁岬角（严禁正六边形笔直边）
    const warpX = (fbm2D(wx * 0.26 + 3.1, wz * 0.26 - 1.7, safeSeed + 17, 3) - 0.5) * 0.54;
    const warpZ = (fbm2D(wx * 0.26 - 4.3, wz * 0.26 + 2.9, safeSeed + 53, 3) - 0.5) * 0.54;
    const px = wx + warpX;
    const pz = wz + warpZ;

    // 细粒度悬崖锯齿裂隙
    const cliffCrag = (ridgedFbm2D(wx * 0.68, wz * 0.68, safeSeed + 89, 3) - 0.48) * 0.20;

    let d = 99.0;
    for (let i = 0; i < centers.length; i++) {
      const c = centers[i];
      const rad = c.isOrigin ? 2.04 : 2.00;
      const dc = Math.hypot(px - c.x, pz - c.z) - rad;
      d = i === 0 ? dc : smin(d, dc, 2.25);
    }
    return d + cliffCrag;
  }

  // 2) 未裁剪的连续世界山脊高度（保证相邻已解锁区块之间形成 35%~68% 高度的连绵山梁与马鞍垭口）
  function sampleRawRidgeHeight(wx, wz) {
    // 坐标沿主山脉走向旋转 + Domain Warping
    const rx = wx * cosS + wz * sinS;
    const rz = -wx * sinS + wz * cosS;
    const dwX = (fbm2D(rx * 0.16 + 1.2, rz * 0.16 - 2.3, safeSeed + 101, 3) - 0.5) * 2.2;
    const dwZ = (fbm2D(rx * 0.16 - 3.4, rz * 0.16 + 0.9, safeSeed + 211, 3) - 0.5) * 2.2;

    // 主山脉连续龙脊（跨区块延伸不断裂）
    const macroRidge = ridgedFbm2D((rx + dwX) * 0.17, (rz + dwZ) * 0.21, safeSeed + 307, 4);
    // 次级支脉与侵蚀山沟
    const subRidge = ridgedFbm2D(wx * 0.42 + dwX * 0.35, wz * 0.42 + dwZ * 0.35, safeSeed + 409, 3);
    // 缓坡山梁与台地起伏
    const macroRoll = fbm2D(wx * 0.14 - 5.2, wz * 0.14 + 4.1, safeSeed + 521, 3);

    // 基础连绵山梁海拔（0.52 ~ 1.45，高对比刀脊与幽深山坳，绝不归零！）
    const sharpRidge = Math.pow(macroRidge, 1.35);
    const cragDetail = Math.pow(subRidge, 1.25);
    let h = 0.42 + sharpRidge * 1.18 + cragDetail * 0.46 + (macroRoll - 0.5) * 0.34;

    // 各扩展区块内的偏心奇峰隆起（东方刀脊/险峰剪影，陡崖露石、峰峦错落）
    let peakSum = 0;
    for (let i = 1; i < centers.length; i++) {
      const c = centers[i];
      const dx = wx - c.peakX;
      const dz = wz - c.peakZ;
      // 沿山脉走向拉长形成险峻山脊与副峰
      const lx = dx * cosS + dz * sinS;
      const lz = -dx * sinS + dz * cosS;
      const ellipD2 = (lx * lx) * 0.28 + (lz * lz) * 0.68;
      const spireShape = Math.exp(-Math.pow(ellipD2, 0.82));
      const lobe = spireShape * c.peakBoost * (0.72 + 0.44 * cragDetail);
      peakSum = Math.max(peakSum, lobe);
    }
    h += peakSum;

    // 稀疏深渊裂谷切削（仅在 ~25% 裂谷边切出 V 型绝壁峡谷，让点睛云桥跨越真正深渊）
    for (let i = 0; i < chasmEdges.length; i++) {
      const e = chasmEdges[i];
      const vx = wx - e.mx;
      const vz = wz - e.mz;
      const across = Math.abs(vx * e.dirX + vz * e.dirZ); // 垂直于峡谷的距离（桥跨方向）
      const along = Math.abs(vx * e.tanX + vz * e.tanZ);  // 沿峡谷走向的距离
      if (across < 1.35 && along < 2.2) {
        const gorgeProfile = (1.0 - smoothstep(0.18, 0.96, across)) * (1.0 - smoothstep(0.9, 2.05, along));
        // 切穿成险峻峡谷（底部降至 -0.32），并在峡谷两侧 0.95~1.35 处保留略微高耸的崖肩作桥台
        const shoulder = smoothstep(0.65, 1.05, across) * (1.0 - smoothstep(1.05, 1.48, across)) * (1.0 - smoothstep(0.6, 1.65, along));
        h = h * (1.0 - gorgeProfile * 0.92) - gorgeProfile * 0.42 + shoulder * 0.16;
      }
    }

    return h;
  }

  // 3) 最终世界高度（山体内部连续高耸，外侧悬崖自然陡降成浮空山根）
  function sampleHeight(wx, wz) {
    const sdf = sampleOrganicSdf(wx, wz);
    const rawH = sampleRawRidgeHeight(wx, wz);

    // 悬崖边缘衰减：sdf < -0.32 完全保留山脊高度；sdf ∈ [-0.32, 0.14] 陡崖自然折落；sdf > 0.14 垂入倒悬浮空山根
    const landMask = 1.0 - smoothstep(-0.34, 0.14, sdf);
    if (landMask >= 0.999) return rawH;

    // 外悬崖峭壁阶梯感
    const cliffStep = Math.pow(landMask, 0.65);
    const rootDepth = -0.18 - smoothstep(0.02, 0.55, sdf) * 1.12;
    return rawH * cliffStep + rootDepth * (1.0 - cliffStep);
  }

  // 4) 跨区块解析/中心差分世界法线（共享边两侧采自同一全局函数，保证 0 法线折痕！）
  function sampleNormal(wx, wz, eps = 0.08) {
    const hL = sampleHeight(wx - eps, wz);
    const hR = sampleHeight(wx + eps, wz);
    const hD = sampleHeight(wx, wz - eps);
    const hU = sampleHeight(wx, wz + eps);
    const nx = hL - hR;
    const ny = 2.0 * eps;
    const nz = hD - hU;
    const inv = 1.0 / (Math.hypot(nx, ny, nz) || 1);
    return { x: nx * inv, y: ny * inv, z: nz * inv };
  }

  // 检查坐标是否处于任何一条深渊裂谷内（避免在裂谷底种树或放岩石挡桥）
  function isInChasm(wx, wz) {
    for (let i = 0; i < chasmEdges.length; i++) {
      const e = chasmEdges[i];
      const vx = wx - e.mx;
      const vz = wz - e.mz;
      const across = Math.abs(vx * e.dirX + vz * e.dirZ);
      const along = Math.abs(vx * e.tanX + vz * e.tanZ);
      if (across < 0.85 && along < 1.55) return true;
    }
    return false;
  }

  // 获取任意世界坐标处的倒悬浮空山根底面高程（全山脉连续函数，保证相邻区块底部岩根同样 0 接缝水密闭合！）
  function sampleUndersideY(wx, wz) {
    const sdf = sampleOrganicSdf(wx, wz);
    const crag = ridgedFbm2D(wx * 0.42 + 9.2, wz * 0.42 - 6.4, safeSeed + 701, 3);
    const fine = fbm2D(wx * 1.15 - 3.7, wz * 1.15 + 5.1, safeSeed + 811, 2);

    // 峰顶正下方岩根更深邃（倒锥钟乳石般悬垂至 -1.6 ~ -2.4），山梁鞍部下方为拱形连贯岩底（-0.75 ~ -1.35）
    let spireRoot = 0;
    for (let i = 0; i < centers.length; i++) {
      const c = centers[i];
      const cx = c.isOrigin ? 0 : c.peakX;
      const cz = c.isOrigin ? 0 : c.peakZ;
      const d2 = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
      const depth = c.isOrigin ? 1.55 : (1.18 + (c.peakBoost || 1.0) * 0.45);
      spireRoot = Math.max(spireRoot, Math.exp(-d2 * 0.42) * depth);
    }

    // 越接近外侧悬崖轮廓 (sdf -> +0.10)，底面平滑收拢贴合崖沿；山体内部向下垂挂成厚重悬空山岩
    const innerFactor = 1.0 - smoothstep(-0.72, 0.14, sdf);
    const baseRoot = -0.34 - innerFactor * (0.62 + spireRoot * 0.85 + crag * 0.62 + (fine - 0.5) * 0.24);

    // 确保在悬崖最外沿底面严格低于顶面至少 0.18，避免顶底穿插且形成厚实岩檐
    const topY = sampleHeight(wx, wz);
    return Math.min(topY - 0.18, baseRoot);
  }

  // 底面解析世界法线（严格朝下/朝外，跨区块共享边同样 0 法线折痕！）
  function sampleUndersideNormal(wx, wz, eps = 0.09) {
    const hL = sampleUndersideY(wx - eps, wz);
    const hR = sampleUndersideY(wx + eps, wz);
    const hD = sampleUndersideY(wx, wz - eps);
    const hU = sampleUndersideY(wx, wz + eps);
    // 底面朝 -Y 方向，法线 = normalize(dU/dx, -1, dU/dz)
    const nx = hR - hL;
    const ny = -2.0 * eps;
    const nz = hU - hD;
    const inv = 1.0 / (Math.hypot(nx, ny, nz) || 1);
    return { x: nx * inv, y: ny * inv, z: nz * inv };
  }

  return {
    seed: safeSeed,
    unlockedSet,
    centers,
    chasmEdges,
    originField,
    sampleOrganicSdf,
    sampleRawRidgeHeight,
    sampleHeight,
    sampleNormal,
    sampleUndersideY,
    sampleUndersideNormal,
    isInChasm
  };
}

// =========================================================================
// 无缝六边形网格生成器（顶面连续山脉 + 外侧自然悬崖收边 + 浮空倒悬山根）
// 关键数学保障：将六边形拆为 6 个等边三角扇区，每扇区按统一重心网格 (i, j) 细分，
// 相邻六边形在共享边上的每一个顶点都落在完全相同的世界坐标上，采样同一个 worldField -> 100% 零接缝！
// =========================================================================
export function buildWeldedHexChunkGeometry(q, r, worldField, { subdiv = 16 } = {}) {
  const center = hexToWorld(q, r);
  const corners = [];
  for (let k = 0; k < 6; k++) {
    const ang = (k * Math.PI) / 3;
    corners.push({
      x: center.x + Math.cos(ang) * HEX_RADIUS,
      z: center.z + Math.sin(ang) * HEX_RADIUS
    });
  }

  // 共享边相邻方向映射（扇区 s 对应 corners[s] -> corners[(s+1)%6]）
  // s=0: 0°..60° -> dir 0 (1,0)
  // s=1: 60°..120° -> dir 5 (0,1)
  // s=2: 120°..180° -> dir 4 (-1,1)
  // s=3: 180°..240° -> dir 3 (-1,0)
  // s=4: 240°..300° -> dir 2 (0,-1)
  // s=5: 300°..360° -> dir 1 (1,-1)
  const SECTOR_TO_DIR = [0, 5, 4, 3, 2, 1];

  const topPositions = [];
  const topNormals = [];
  const topHeights = [];
  const topUvs = [];
  const topIndices = [];

  // 用世界坐标量化键对 6 个扇区内部共用辐线去重，保持网格水密紧凑
  const vertMap = new Map();
  const addTopVertex = (wx, wz) => {
    const k = `${Math.round(wx * 10000)},${Math.round(wz * 10000)}`;
    const ex = vertMap.get(k);
    if (ex !== undefined) return ex;
    const wy = worldField.sampleHeight(wx, wz);
    const n = worldField.sampleNormal(wx, wz);
    const idx = topPositions.length / 3;
    topPositions.push(wx - center.x, wy, wz - center.z);
    topNormals.push(n.x, n.y, n.z);
    topHeights.push(wy);
    topUvs.push(wx * 0.22, wz * 0.22);
    vertMap.set(k, idx);
    return idx;
  };

  // 同时收集未接壤的外侧悬崖轮廓环，供生成浮空倒悬山根底壳
  const outerRimEdges = [];

  for (let s = 0; s < 6; s++) {
    const cA = corners[s];
    const cB = corners[(s + 1) % 6];
    const dirIdx = SECTOR_TO_DIR[s];
    const nq = q + HEX_DIRS[dirIdx][0];
    const nr = r + HEX_DIRS[dirIdx][1];
    const hasNeighbor = worldField.unlockedSet.has(hexKey(nq, nr));

    const grid = [];
    for (let i = 0; i <= subdiv; i++) {
      const row = [];
      for (let j = 0; j <= i; j++) {
        const u = i === 0 ? 0 : (i - j) / subdiv;
        const v = i === 0 ? 0 : j / subdiv;
        const w = 1 - u - v;
        const wx = center.x * w + cA.x * u + cB.x * v;
        const wz = center.z * w + cA.z * u + cB.z * v;
        const sdf = worldField.sampleOrganicSdf(wx, wz);
        row.push({ wx, wz, sdf, idx: -1 });
      }
      grid.push(row);
    }

    // 全扇区统一 SDF 阈值（0.10），确保任意共享边与内部辐线 100% 水密零裂缝，同时外缘永不露出直线六角框
    const SDF_CLIP = 0.10;
    for (let i = 0; i < subdiv; i++) {
      for (let j = 0; j <= i; j++) {
        const p0 = grid[i][j];
        const p1 = grid[i + 1][j];
        const p2 = grid[i + 1][j + 1];

        const keep1 = (p0.sdf + p1.sdf + p2.sdf) / 3.0 < SDF_CLIP;
        if (keep1) {
          if (p0.idx < 0) p0.idx = addTopVertex(p0.wx, p0.wz);
          if (p1.idx < 0) p1.idx = addTopVertex(p1.wx, p1.wz);
          if (p2.idx < 0) p2.idx = addTopVertex(p2.wx, p2.wz);
          // 逆时针向上正面 (p0 -> p2 -> p1)
          topIndices.push(p0.idx, p2.idx, p1.idx);
        }

        if (j < i) {
          const p3 = grid[i][j + 1];
          const keep2 = (p0.sdf + p3.sdf + p2.sdf) / 3.0 < SDF_CLIP;
          if (keep2) {
            if (p0.idx < 0) p0.idx = addTopVertex(p0.wx, p0.wz);
            if (p3.idx < 0) p3.idx = addTopVertex(p3.wx, p3.wz);
            if (p2.idx < 0) p2.idx = addTopVertex(p2.wx, p2.wz);
            topIndices.push(p0.idx, p3.idx, p2.idx);
          }
        }
      }
    }
  }

  // 检测所有边界有向边（只被 1 个顶面三角形使用的边），凡处于外侧悬崖（sdf > -0.15）者自动垂挂有机倒悬山根裙壁
  const edgeCount = new Map();
  for (let t = 0; t < topIndices.length; t += 3) {
    const tri = [topIndices[t], topIndices[t + 1], topIndices[t + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const revKey = `${b}_${a}`;
      if (edgeCount.has(revKey)) {
        edgeCount.delete(revKey);
      } else {
        edgeCount.set(`${a}_${b}`, [a, b]);
      }
    }
  }

  // 0) 对未接壤的外侧悬崖轮廓顶点沿 SDF 梯度平滑吸附到等值线（消灭锯齿，绝不移动共享边顶点！）
  const outerRimVerts = new Set();
  for (const [a, b] of edgeCount.values()) {
    const ax = center.x + topPositions[a * 3], az = center.z + topPositions[a * 3 + 2];
    const bx = center.x + topPositions[b * 3], bz = center.z + topPositions[b * 3 + 2];
    if (worldField.sampleOrganicSdf((ax + bx) * 0.5, (az + bz) * 0.5) > -0.06) {
      outerRimVerts.add(a);
      outerRimVerts.add(b);
    }
  }
  const TARGET_RIM_SDF = 0.09;
  for (const vi of outerRimVerts) {
    let wx = center.x + topPositions[vi * 3];
    let wz = center.z + topPositions[vi * 3 + 2];
    if (Math.hypot(wx - center.x, wz - center.z) > HEX_RADIUS * 0.96) continue;
    for (let it = 0; it < 2; it++) {
      const err = worldField.sampleOrganicSdf(wx, wz) - TARGET_RIM_SDF;
      if (Math.abs(err) < 0.015) break;
      const gx = (worldField.sampleOrganicSdf(wx + 0.05, wz) - worldField.sampleOrganicSdf(wx - 0.05, wz)) / 0.1;
      const gz = (worldField.sampleOrganicSdf(wx, wz + 0.05) - worldField.sampleOrganicSdf(wx, wz - 0.05)) / 0.1;
      const step = clamp(err / (gx * gx + gz * gz + 1e-4), -0.18, 0.18);
      wx -= gx * step;
      wz -= gz * step;
    }
    const wy = worldField.sampleHeight(wx, wz);
    const n = worldField.sampleNormal(wx, wz);
    topPositions[vi * 3] = wx - center.x;
    topPositions[vi * 3 + 1] = wy;
    topPositions[vi * 3 + 2] = wz - center.z;
    topNormals[vi * 3] = n.x;
    topNormals[vi * 3 + 1] = n.y;
    topNormals[vi * 3 + 2] = n.z;
    topHeights[vi] = wy;
  }

  // 1) 为所有顶面顶点同步构建一一对应的「连续倒悬浮空岩根底面」顶点（水密闭合，任意底部仰视视角 0 穿帮、0 空洞！）
  const topVertCount = topPositions.length / 3;
  const botStartIdx = topVertCount;
  for (let vi = 0; vi < topVertCount; vi++) {
    const lx = topPositions[vi * 3];
    const lz = topPositions[vi * 3 + 2];
    const wx = center.x + lx;
    const wz = center.z + lz;
    const by = worldField.sampleUndersideY(wx, wz);
    const bn = worldField.sampleUndersideNormal(wx, wz);
    topPositions.push(lx, by, lz);
    topNormals.push(bn.x, bn.y, bn.z);
    topHeights.push(by);
    topUvs.push(wx * 0.22, wz * 0.22);
  }

  // 2) 镜像全部顶面三角形生成朝下/朝外的实心底壳三角形（反绕序 CCW 朝向 -Y，跨共享边与邻块底部岩根 0 接缝无缝焊接！）
  const topTriCount = topIndices.length;
  for (let t = 0; t < topTriCount; t += 3) {
    const i0 = topIndices[t];
    const i1 = topIndices[t + 1];
    const i2 = topIndices[t + 2];
    topIndices.push(botStartIdx + i0, botStartIdx + i2, botStartIdx + i1);
  }

  // 3) 仅在未接壤的外部悬崖轮廓处，用垂直陡崖壁将顶面悬崖缘与底面岩根缘水密缝合（内部共享边敞开与邻块无缝拼接！）
  for (const [a, b] of edgeCount.values()) {
    const ax = center.x + topPositions[a * 3];
    const az = center.z + topPositions[a * 3 + 2];
    const bx = center.x + topPositions[b * 3];
    const bz = center.z + topPositions[b * 3 + 2];
    const midSdf = worldField.sampleOrganicSdf((ax + bx) * 0.5, (az + bz) * 0.5);
    if (midSdf > -0.06) {
      const ba = botStartIdx + a;
      const bb = botStartIdx + b;
      // 垂直悬崖外侧面（CCW 朝外）
      topIndices.push(a, ba, bb, a, bb, b);
      outerRimEdges.push([a, b]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(topPositions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(topNormals, 3));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(topHeights, 1));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(topUvs, 2));
  geo.setIndex(topIndices);
  geo.computeBoundingSphere();
  return geo;
}

// =========================================================================
// 原点 (0,0) 主山「余脉融合裙边（Origin Foothill Saddle Skirt）」
// 当任意 Ring-1 相邻方向解锁时，在原典孤山山腰 (r≈1.35) 与相邻六边形共享边 (r≈2.21) 之间
// 织出 100% 顶边对齐的过渡余脉山梁网格，让主山和扩展群峰长成一脉相连的连绵山系！
// =========================================================================
export function buildOriginFoothillSkirtGeometry(worldField, { subdiv = 16 } = {}) {
  const originField = worldField.originField;
  const corners = [];
  for (let k = 0; k < 6; k++) {
    const ang = (k * Math.PI) / 3;
    corners.push({
      x: Math.cos(ang) * HEX_RADIUS,
      z: Math.sin(ang) * HEX_RADIUS
    });
  }
  const SECTOR_TO_DIR = [0, 5, 4, 3, 2, 1];

  const positions = [];
  const normals = [];
  const heights = [];
  const uvs = [];
  const indices = [];
  const vertMap = new Map();

  // 计算原点扇区混合高度：外边 t=1 处 100% 严格等于 worldField.sampleHeight（与 Ring-1 块 0 接缝），
  // 向内 t->0 时平滑埋入原点孤山山体内部，杜绝任何悬空缝隙！
  const sampleSkirtY = (wx, wz, radialT) => {
    const rangeY = worldField.sampleHeight(wx, wz);
    const originY = originField?.sampleSurfaceY ? originField.sampleSurfaceY(wx, wz, 3) : 0.45;
    // radialT ∈ [0, 1]：0 为内缘（贴入主山山腰），1 为外缘（与邻块六边形边重合）
    const blend = smoothstep(0.18, 0.88, radialT);
    const tuckedOriginY = Math.max(-0.08, originY - 0.08);
    return tuckedOriginY * (1.0 - blend) + rangeY * blend;
  };

  const sampleSkirtNormal = (wx, wz, radialT) => {
    if (radialT >= 0.96) return worldField.sampleNormal(wx, wz);
    const eps = 0.08;
    const hL = sampleSkirtY(wx - eps, wz, radialT);
    const hR = sampleSkirtY(wx + eps, wz, radialT);
    const hD = sampleSkirtY(wx, wz - eps, radialT);
    const hU = sampleSkirtY(wx, wz + eps, radialT);
    const nx = hL - hR;
    const ny = 2.0 * eps;
    const nz = hD - hU;
    const inv = 1.0 / (Math.hypot(nx, ny, nz) || 1);
    return { x: nx * inv, y: ny * inv, z: nz * inv };
  };

  const addVert = (wx, wz, radialT) => {
    const k = `${Math.round(wx * 10000)},${Math.round(wz * 10000)}`;
    const ex = vertMap.get(k);
    if (ex !== undefined) return ex;
    const wy = sampleSkirtY(wx, wz, radialT);
    const n = sampleSkirtNormal(wx, wz, radialT);
    const idx = positions.length / 3;
    positions.push(wx, wy, wz);
    normals.push(n.x, n.y, n.z);
    heights.push(wy);
    uvs.push(wx * 0.22, wz * 0.22);
    vertMap.set(k, idx);
    return idx;
  };

  let activeSectors = 0;
  const innerFrac = 0.48; // 从主山 48% 半径处长出余脉一直无缝拼到 100% 共享边

  for (let s = 0; s < 6; s++) {
    const dirIdx = SECTOR_TO_DIR[s];
    const nq = HEX_DIRS[dirIdx][0];
    const nr = HEX_DIRS[dirIdx][1];
    if (!worldField.unlockedSet.has(hexKey(nq, nr))) continue;
    activeSectors++;

    const cA = corners[s];
    const cB = corners[(s + 1) % 6];
    const rings = Math.max(8, Math.round(subdiv * 0.65));

    // 构建梯形网格：径向 rStep ∈ [0..rings]，切向沿着共享边与相邻块 1:1 顶点数对齐 (subdiv+1 点)
    const rows = [];
    for (let ri = 0; ri <= rings; ri++) {
      const radialT = ri / rings;
      const scale = innerFrac + (1.0 - innerFrac) * radialT;
      const row = [];
      for (let ti = 0; ti <= subdiv; ti++) {
        const f = ti / subdiv;
        const wx = (cA.x * (1 - f) + cB.x * f) * scale;
        const wz = (cA.z * (1 - f) + cB.z * f) * scale;
        const sdf = worldField.sampleOrganicSdf(wx, wz);
        row.push({ wx, wz, radialT, sdf, idx: -1 });
      }
      rows.push(row);
    }

    for (let ri = 0; ri < rings; ri++) {
      for (let ti = 0; ti < subdiv; ti++) {
        const a = rows[ri][ti];
        const b = rows[ri][ti + 1];
        const c = rows[ri + 1][ti];
        const d = rows[ri + 1][ti + 1];
        if ((a.sdf + b.sdf + c.sdf + d.sdf) * 0.25 > 0.14) continue;

        for (const p of [a, b, c, d]) {
          if (p.idx < 0) p.idx = addVert(p.wx, p.wz, p.radialT);
        }
        // 逆时针向上正面
        indices.push(a.idx, b.idx, d.idx, a.idx, d.idx, c.idx);
      }
    }
  }

  if (!activeSectors || !indices.length) return null;

  // 为原点余脉裙边同步构建水密底面岩根（与 Ring-1 块底面在共享边 100% 对齐，底部仰视绝不穿帮露空！）
  const skirtTopVertCount = positions.length / 3;
  const skirtBotStart = skirtTopVertCount;
  for (let vi = 0; vi < skirtTopVertCount; vi++) {
    const wx = positions[vi * 3];
    const wz = positions[vi * 3 + 2];
    const by = worldField.sampleUndersideY(wx, wz);
    const bn = worldField.sampleUndersideNormal(wx, wz);
    positions.push(wx, by, wz);
    normals.push(bn.x, bn.y, bn.z);
    heights.push(by);
    uvs.push(wx * 0.22, wz * 0.22);
  }

  // 收集顶面边界边，用外侧陡崖壁闭合未接壤的两侧翼缘
  const skirtEdgeCount = new Map();
  const skirtTopTriCount = indices.length;
  for (let t = 0; t < skirtTopTriCount; t += 3) {
    const i0 = indices[t];
    const i1 = indices[t + 1];
    const i2 = indices[t + 2];
    // 镜像底面三角形（CCW 朝下）
    indices.push(skirtBotStart + i0, skirtBotStart + i2, skirtBotStart + i1);
    const tri = [i0, i1, i2];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const rev = `${b}_${a}`;
      if (skirtEdgeCount.has(rev)) skirtEdgeCount.delete(rev);
      else skirtEdgeCount.set(`${a}_${b}`, [a, b]);
    }
  }
  for (const [a, b] of skirtEdgeCount.values()) {
    const ax = positions[a * 3], az = positions[a * 3 + 2];
    const bx = positions[b * 3], bz = positions[b * 3 + 2];
    const mx = (ax + bx) * 0.5, mz = (az + bz) * 0.5;
    // 外缘翼边且不在原点主山腹内时用垂壁闭合
    if (Math.hypot(mx, mz) > 1.35 && worldField.sampleOrganicSdf(mx, mz) > -0.10) {
      const ba = skirtBotStart + a;
      const bb = skirtBotStart + b;
      indices.push(a, ba, bb, a, bb, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

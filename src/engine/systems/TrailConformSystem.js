import * as THREE from 'three';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// =========================================================================
// TrailConformSystem：山道与山体深度贴合系统
// 1) 地形微削坡内切（Carved Ledge）+ 外侧岩基护坡（防止陡坡石板/栈道一侧半悬空）
// 2) 4 点采坡半埋青石阶（采样前后左右 4 点真实坡面与法线，底部深埋山体 30%~45%）
// 3) 路缘石缝 Crevice AO 与细碎护坡石粒生成
// =========================================================================

/**
 * 沿山道中心线对山体高度场执行微削坡内切（Carved Ledge）与外侧路肩护坡支撑
 * 供 mountainGeometry.js 建山与 LivingMountainField 动态雕刻重算共用
 */
export function applyCarvedTrailLedge({ x, z, y, trail }) {
  if (!trail || typeof trail.sampleNearestGround !== 'function') {
    return { y, trailWeight: 0, cutShadow: 0 };
  }
  const hit = trail.sampleNearestGround(x, z);
  if (!hit) return { y, trailWeight: 0, cutShadow: 0 };

  // 收窄约 22% 路床宽度，做到远看隐入山势、近看方见古道石阶
  const halfBed = hit.isBranch ? 0.066 : 0.088;
  const cutOuter = hit.isBranch ? 0.165 : 0.205;
  if (hit.dist >= cutOuter) return { y, trailWeight: 0, cutShadow: 0 };

  // 1) 路床核心平整内切（略低于原坡面 0.030 形成真实开凿踏道台肩）
  const roadFlat = smoothstep(cutOuter, halfBed, hit.dist);
  const carveRecess = roadFlat * 0.030;
  const targetBedY = hit.pathY - carveRecess;

  // 2) 外侧路肩自然岩基托撑（当该侧原坡面明显低于路床时，微微垫起护坡岩基，消除石板悬空）
  const dropBelowRoad = Math.max(0, (hit.pathY - 0.038) - y);
  const embankmentBand = smoothstep(cutOuter, halfBed * 0.92, hit.dist) * (1.0 - smoothstep(halfBed * 0.72, 0.0, hit.dist));
  const embankmentLift = Math.min(0.095, dropBelowRoad * 0.72) * embankmentBand;

  const conformedY = y * (1.0 - roadFlat * 0.92) + targetBedY * (roadFlat * 0.92) + embankmentLift;
  const trailWeight = smoothstep(cutOuter * 0.92, halfBed * 0.62, hit.dist);
  const cutShadow = smoothstep(cutOuter, halfBed * 1.05, hit.dist) * (1.0 - smoothstep(halfBed * 1.05, halfBed * 0.45, hit.dist));

  return { y: conformedY, trailWeight, cutShadow };
}

/**
 * 4 点采坡半埋青石阶姿态求解器：
 * 采样每块石板的前/后/左/右 4 个真实地表高度，求取精确俯仰角、横滚角与深埋高度（底部嵌入山体 30%~45%）
 */
export function sampleFourPointConformPose({
  field,
  x,
  z,
  tx,
  tz,
  halfWidth = 0.055,
  halfLength = 0.036,
  slabThickness = 0.056,
  embedRatio = 0.38
}) {
  const safeEmbed = Math.max(0.30, Math.min(0.45, Number(embedRatio) || 0.38));
  const tLen = Math.hypot(tx, tz) || 1;
  const fx = tx / tLen;
  const fz = tz / tLen;
  const rx = -fz;
  const rz = fx;

  const sampleY = (wx, wz) => (field?.sampleSurfaceY ? field.sampleSurfaceY(wx, wz, 4) : 0.4);

  const yCenter = sampleY(x, z);
  const yFront = sampleY(x + fx * halfLength, z + fz * halfLength);
  const yBack = sampleY(x - fx * halfLength, z - fz * halfLength);
  const yRight = sampleY(x + rx * halfWidth, z + rz * halfWidth);
  const yLeft = sampleY(x - rx * halfWidth, z - rz * halfWidth);

  const dyForward = yFront - yBack;
  const dySide = yRight - yLeft;
  const spanForward = Math.max(0.01, halfLength * 2);
  const spanSide = Math.max(0.01, halfWidth * 2);

  const localSlope = Math.abs(dyForward / spanForward);
  const crossSlope = dySide / spanSide;

  // 陡坡时兼顾踏面台阶感与崖壁贴合，防止极陡崖壁石板向外探出
  const rawPitch = -Math.atan2(dyForward, spanForward);
  const pitchFactor = localSlope > 0.52 ? 0.78 : (localSlope > 0.24 ? 0.64 : 0.88);
  const pitch = rawPitch * pitchFactor;
  const roll = Math.max(-0.48, Math.min(0.48, Math.atan2(dySide, spanSide) * 0.88));
  const yaw = Math.atan2(fx, fz);

  // 关键防悬空保障：以 4 点最低地表角高与中心高加权下沉，陡坡额外深埋使石板紧咬崖面
  const minEdgeY = Math.min(yFront, yBack, yLeft, yRight);
  const avg4Y = (yFront + yBack + yLeft + yRight) * 0.25;
  const exposedTop = slabThickness * (1.0 - safeEmbed);
  const steepSink = Math.min(0.022, Math.max(0, localSlope - 0.36) * 0.030);
  const anchoredTopY = Math.min(yCenter, avg4Y * 0.70 + minEdgeY * 0.30) + exposedTop * 0.22 - steepSink;

  // 石板在局部几何中顶面位于 y ≈ +0.008，底裙深达 -0.048（总厚 ~0.056）
  const embedY = anchoredTopY - 0.008 - Math.max(0, Math.abs(crossSlope) * halfWidth * 0.28);

  return {
    x,
    y: embedY,
    z,
    yaw,
    pitch,
    roll,
    localSlope,
    crossSlope,
    groundY: yCenter,
    minEdgeY,
    embedRatio: safeEmbed,
    creviceAo: Math.max(0.25, Math.min(1.0, 0.55 + localSlope * 0.45))
  };
}

/**
 * 构建 3A 深埋裙座青石板几何体（总厚 0.058，顶部微凸倒角 + 底部深埋裙壁 -0.048，自带路缘青苔与石缝 AO 权重）
 */
export function createDeepBuriedFlagstoneGeometry() {
  const n = 10;
  const contour = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const sq = 1.0 / Math.pow(Math.pow(Math.abs(ca), 3.4) + Math.pow(Math.abs(sa), 3.4), 1 / 3.4);
    const jitter = 0.90 + 0.13 * Math.sin(i * 2.7 + 0.6) + 0.06 * Math.cos(i * 4.3);
    contour.push([ca * sq * jitter, sa * sq * jitter]);
  }

  const pos = [];
  const uvs = [];
  const moss = [];
  const idx = [];

  // Center top (0)
  pos.push(0, 0.0095, 0);
  uvs.push(0.5, 0.5);
  moss.push(0.0);

  // Ring 1: 踏面内缘
  for (let i = 0; i < n; i++) {
    const [cx, cz] = contour[i];
    const microH = 0.0075 + 0.0018 * Math.sin(i * 1.9);
    pos.push(cx * 0.84, microH, cz * 0.84);
    uvs.push(0.5 + cx * 0.38, 0.5 + cz * 0.38);
    moss.push(0.14);
  }

  // Ring 2: 倒角肩缘（路缘石缝生苔与 Crevice AO 高发带）
  for (let i = 0; i < n; i++) {
    const [cx, cz] = contour[i];
    pos.push(cx * 1.01, 0.001, cz * 1.01);
    uvs.push(0.5 + cx * 0.46, 0.5 + cz * 0.46);
    moss.push(0.68);
  }

  // Ring 3: 内收深埋护坡岩座（向下深入 -0.048 且略微内收 0.94，极陡悬崖不向外翻边、绝不悬空露底）
  for (let i = 0; i < n; i++) {
    const [cx, cz] = contour[i];
    pos.push(cx * 0.94, -0.048, cz * 0.94);
    uvs.push(0.5 + cx * 0.44, 0.5 + cz * 0.44);
    moss.push(0.85);
  }

  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const r1a = 1 + i;
    const r1b = 1 + next;
    const r2a = 1 + n + i;
    const r2b = 1 + n + next;
    const r3a = 1 + 2 * n + i;
    const r3b = 1 + 2 * n + next;

    idx.push(0, r1b, r1a);
    idx.push(r1a, r1b, r2b, r1a, r2b, r2a);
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

/**
 * 构建细碎路缘石粒几何体（压入石阶缝隙与路肩，消除贴片感）
 */
export function createTrailGritPebbleGeometry() {
  const geo = new THREE.DodecahedronGeometry(0.014, 0);
  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  const moss = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * 1.25;
    const y = pos.getY(i) * 0.58;
    const z = pos.getZ(i) * 0.92;
    pos.setXYZ(i, x, y, z);
    uvs[i * 2] = 0.5 + x * 14.0;
    uvs[i * 2 + 1] = 0.5 + z * 14.0;
    moss[i] = Math.max(0.25, Math.min(1.0, (0.008 - y) / 0.016));
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aSlabMoss', new THREE.BufferAttribute(moss, 1));
  geo.computeVertexNormals();
  return geo;
}

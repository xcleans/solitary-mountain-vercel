import * as THREE from 'three';
import { inferRelicKind } from './relics.js';
import { mulberry32 } from './seasons.js';

const KIND_PALETTE = {
  amber_bottle: 0xf6b95c,
  chrono_watch: 0x7be3f6,
  wind_chime: 0xaef6ff,
  snow_seal: 0xdbeeff,
  stone_lantern: 0xffc978,
  arch: 0xb83b2e,
  monolith: 0xc4b5fd,
  bonsai: 0x4ade80,
  paper_boat: 0xfff8e6,
  hourglass: 0xfbbf24,
  crescent: 0xfde68a,
  bell: 0xf4a8c4,
  autumn_leaf: 0xf97316
};

const AIRBORNE_KINDS = new Set(['wind_chime', 'paper_boat', 'hourglass', 'crescent', 'bell', 'autumn_leaf', 'chrono_watch']);

function pickGroundedSpot(field, angle, prefRadius, rand) {
  let best = null;
  for (let attempt = 0; attempt < 18; attempt++) {
    const a = angle + (attempt === 0 ? 0 : (rand() - 0.5) * 1.1);
    const r = Math.max(0.45, Math.min(1.48, prefRadius + (attempt === 0 ? 0 : (rand() - 0.5) * 0.45)));
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (!field) return { x, y: 0.9, z };
    const { lz } = field.toLocal(x, z);
    if (field.distanceToStream(x, z) < field.streamHalfWidth(lz) + 0.18) continue;
    const px = field.pavilionSpot?.x ?? 99;
    const pz = field.pavilionSpot?.z ?? 99;
    if (Math.hypot(x - px, z - pz) < 0.34) continue;
    if (field.trail && field.trail.distanceToTrail(x, z) < 0.22) continue;
    const y = field.sampleSurfaceY(x, z, 4);
    if (y < 0.14 || y > 1.38) continue;
    const eps = 0.06;
    const slope = Math.hypot(
      (field.sampleSurfaceY(x + eps, z, 4) - y) / eps,
      (field.sampleSurfaceY(x, z + eps, 4) - y) / eps
    );
    if (slope < 0.95) return { x, y, z };
    if (!best || slope < best.slope) best = { x, y, z, slope };
  }
  if (best) return { x: best.x, y: best.y, z: best.z };
  const fx = Math.cos(angle) * prefRadius;
  const fz = Math.sin(angle) * prefRadius;
  return { x: fx, y: field ? field.sampleSurfaceY(fx, fz, 4) : 0.9, z: fz };
}

export function buildPlacedRelicItem(relic, idx, totalCount, particleTex, field = null) {
  const kind = inferRelicKind(relic);
  const colorHex = KIND_PALETTE[kind] || 0xf6d58e;
  const isAirborne = AIRBORNE_KINDS.has(kind);

  let hash = 0;
  const keyStr = String(relic.id || relic.name || kind || idx);
  for (let i = 0; i < keyStr.length; i++) hash = (hash * 31 + keyStr.charCodeAt(i)) | 0;
  const rand = mulberry32(Math.abs(hash) + 409 + idx * 17);

  const group = new THREE.Group();
  let animTick = null;

  const glowMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.72,
    roughness: 0.28,
    metalness: 0.18
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.32,
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.76
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0xd4af68,
    roughness: 0.34,
    metalness: 0.68
  });
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x6b7a8c,
    roughness: 0.86,
    metalness: 0.05
  });
  const darkStoneMat = new THREE.MeshStandardMaterial({
    color: 0x3b4858,
    roughness: 0.9
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x5c3a28,
    roughness: 0.82
  });

  // 地面道具统一附带深嵌山坡的小青石台基，杜绝陡坡悬空
  if (!isAirborne) {
    const mound = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.115, 0.085, 8), darkStoneMat);
    mound.position.y = -0.036;
    group.add(mound);
  }

  if (kind === 'amber_bottle') {
    // 琥珀星露瓶：车旋玻璃瓶身 + 瓶内悬浮发光金萤核 + 软木塞 + 麻绳金环
    const bottlePts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.062, 0.004),
      new THREE.Vector2(0.072, 0.048),
      new THREE.Vector2(0.064, 0.102),
      new THREE.Vector2(0.032, 0.135),
      new THREE.Vector2(0.028, 0.168),
      new THREE.Vector2(0.035, 0.178),
      new THREE.Vector2(0.025, 0.180)
    ];
    const bottle = new THREE.Mesh(new THREE.LatheGeometry(bottlePts, 16), glassMat);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.028, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff3b0 })
    );
    core.position.y = 0.065;
    const cork = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.020, 0.032, 10), woodMat);
    cork.position.y = 0.192;
    const neckRing = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.0045, 8, 18), bronzeMat);
    neckRing.rotation.x = Math.PI / 2;
    neckRing.position.y = 0.145;
    group.add(bottle, core, cork, neckRing);
    animTick = (t) => {
      core.position.y = 0.068 + Math.sin(t * 2.8 + idx) * 0.014;
      core.scale.setScalar(0.92 + Math.sin(t * 4.2 + idx) * 0.12);
    };
  } else if (kind === 'chrono_watch') {
    // 逆时浑天星轨仪：三层交错鎏金星环 + 发光星核
    const outer = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.011, 10, 32), bronzeMat);
    const mid = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.009, 10, 28), glowMat);
    mid.rotation.x = Math.PI / 3;
    const inner = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.007, 8, 24), bronzeMat);
    inner.rotation.y = Math.PI / 2;
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.028, 1), new THREE.MeshBasicMaterial({ color: 0xe6fbff }));
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.028, 8), bronzeMat);
    crown.position.y = 0.132;
    group.add(outer, mid, inner, core, crown);
    animTick = (t) => {
      mid.rotation.y = t * 0.85;
      inner.rotation.x = t * 1.25;
    };
  } else if (kind === 'wind_chime') {
    // 青瓷琉璃风铃：铜顶 + 半透琉璃铃罩 + 3 根发光风管 + 摇曳短册诗笺
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.056, 0.026, 12), bronzeMat);
    cap.position.y = 0.11;
    const domePts = [
      new THREE.Vector2(0.022, 0.10),
      new THREE.Vector2(0.052, 0.085),
      new THREE.Vector2(0.064, 0.042),
      new THREE.Vector2(0.058, 0.012)
    ];
    const dome = new THREE.Mesh(new THREE.LatheGeometry(domePts, 16), glassMat);
    const pipes = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.085 + i * 0.015, 6), bronzeMat);
      pipe.position.set(Math.cos(a) * 0.032, -0.025 - i * 0.007, Math.sin(a) * 0.032);
      pipes.add(pipe);
    }
    const slipPivot = new THREE.Group();
    slipPivot.position.y = 0.01;
    const slip = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.095, 0.004),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xf6d58e, emissiveIntensity: 0.45, roughness: 0.55 })
    );
    slip.position.y = -0.068;
    slipPivot.add(slip);
    group.add(cap, dome, pipes, slipPivot);
    animTick = (t) => {
      slipPivot.rotation.z = Math.sin(t * 2.4 + idx) * 0.18;
      slipPivot.rotation.x = Math.cos(t * 1.9 + idx) * 0.10;
    };
  } else if (kind === 'snow_seal') {
    // 初雪晶簇古印：青石印台 + 多棱斜生透亮冰晶簇
    const sealBase = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.042, 0.11), stoneMat);
    sealBase.position.y = 0.021;
    group.add(sealBase);
    const crystals = [
      { x: 0, y: 0.095, z: 0, r: 0.034, h: 0.135, rx: 0.05, rz: -0.06 },
      { x: 0.038, y: 0.072, z: 0.024, r: 0.022, h: 0.092, rx: 0.25, rz: -0.32 },
      { x: -0.034, y: 0.068, z: 0.018, r: 0.020, h: 0.082, rx: 0.18, rz: 0.34 },
      { x: 0.008, y: 0.064, z: -0.036, r: 0.018, h: 0.075, rx: -0.35, rz: 0.10 }
    ];
    for (const c of crystals) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.004, c.r, c.h, 6), glassMat);
      m.position.set(c.x, c.y, c.z);
      m.rotation.set(c.rx, 0.3, c.rz);
      group.add(m);
    }
  } else if (kind === 'stone_lantern') {
    // 东方雪见石灯笼：六角底座 + 石柱 + 镂空四柱火袋（内置跳动暖金灯芯）+ 弧形宽檐石笠 + 宝珠
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.082, 0.028, 6), stoneMat);
    foot.position.y = 0.014;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.034, 0.072, 6), stoneMat);
    shaft.position.y = 0.064;
    const tray = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.044, 0.022, 6), stoneMat);
    tray.position.y = 0.108;

    const flame = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.026, 1),
      new THREE.MeshBasicMaterial({ color: 0xffdf88 })
    );
    flame.position.y = 0.148;
    group.add(foot, shaft, tray, flame);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.056, 5), darkStoneMat);
      pillar.position.set(Math.cos(a) * 0.044, 0.146, Math.sin(a) * 0.044);
      group.add(pillar);
    }

    const roofPts = [
      new THREE.Vector2(0.105, 0.0),
      new THREE.Vector2(0.082, 0.014),
      new THREE.Vector2(0.046, 0.034),
      new THREE.Vector2(0.014, 0.052),
      new THREE.Vector2(0.0, 0.058)
    ];
    const roof = new THREE.Mesh(new THREE.LatheGeometry(roofPts, 6), stoneMat);
    roof.position.y = 0.172;
    const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), bronzeMat);
    jewel.position.y = 0.236;
    group.add(roof, jewel);

    animTick = (t) => {
      flame.scale.setScalar(0.9 + Math.sin(t * 7.5 + idx) * 0.14);
    };
  } else if (kind === 'arch') {
    // 山间朱红鸟居牌坊：石柱础 + 双朱漆柱 + 贯木 + 翘角笠木顶梁 + 发光额匾
    const vermilion = new THREE.MeshStandardMaterial({ color: 0xa62f26, roughness: 0.54, metalness: 0.08 });
    for (const sx of [-0.072, 0.072]) {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.032, 8), darkStoneMat);
      base.position.set(sx, 0.016, 0);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.195, 8), vermilion);
      pillar.position.set(sx, 0.115, 0);
      group.add(base, pillar);
    }
    const lowerBeam = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.016, 0.022), vermilion);
    lowerBeam.position.y = 0.172;
    const curveBeam = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.135, 0.228, 0),
      new THREE.Vector3(-0.06, 0.214, 0),
      new THREE.Vector3(0.0, 0.210, 0),
      new THREE.Vector3(0.06, 0.214, 0),
      new THREE.Vector3(0.135, 0.228, 0)
    ]);
    const topLintel = new THREE.Mesh(new THREE.TubeGeometry(curveBeam, 14, 0.014, 6, false), darkStoneMat);
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.040, 0.016), bronzeMat);
    plaque.position.y = 0.192;
    const rune = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.024, 0.019), new THREE.MeshBasicMaterial({ color: 0xffe49e }));
    rune.position.y = 0.192;
    group.add(lowerBeam, topLintel, plaque, rune);
  } else if (kind === 'monolith') {
    // 浮空星纹石碑：削面黑曜石古碑 + 发光星纹纵槽 + 倾斜双层星环
    const slab = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.23, 0.038), darkStoneMat);
    slab.position.y = 0.125;
    slab.rotation.z = -0.1;
    const runeLine = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.15, 0.042), new THREE.MeshBasicMaterial({ color: 0xddd6fe }));
    runeLine.position.y = 0.128;
    runeLine.rotation.z = -0.1;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.008, 8, 28), glowMat);
    ring.position.y = 0.13;
    ring.rotation.x = Math.PI / 3;
    group.add(slab, runeLine, ring);
    animTick = (t) => {
      ring.rotation.z = t * 0.65;
    };
  } else if (kind === 'bonsai') {
    // 青瓷盘灵松盆景：青瓷浅盆 + 苔藓土丘 + 蜿蜒虬枝 + 三团蓬松翠冠 + 发光灵芽
    const potMat = new THREE.MeshStandardMaterial({ color: 0x3b6e75, roughness: 0.32, metalness: 0.16 });
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.068, 0.042, 12), potMat);
    pot.position.y = 0.021;
    const moss = new THREE.Mesh(new THREE.SphereGeometry(0.076, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), new THREE.MeshStandardMaterial({ color: 0x2d6a4f, roughness: 0.9 }));
    moss.scale.set(1, 0.32, 1);
    moss.position.y = 0.04;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.015, 0.04, 0),
      new THREE.Vector3(-0.032, 0.10, 0.01),
      new THREE.Vector3(0.015, 0.155, -0.01),
      new THREE.Vector3(0.055, 0.19, 0.008)
    ]);
    const trunk = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.012, 6, false), woodMat);
    const crownMat = new THREE.MeshStandardMaterial({ color: 0x34a86e, roughness: 0.72 });
    const p1 = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), crownMat);
    p1.scale.set(1.3, 0.55, 1.1); p1.position.set(0.056, 0.20, 0.008);
    const p2 = new THREE.Mesh(new THREE.SphereGeometry(0.040, 10, 8), crownMat);
    p2.scale.set(1.25, 0.52, 1.05); p2.position.set(-0.036, 0.14, 0.016);
    const bud = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), new THREE.MeshBasicMaterial({ color: 0xa7f3d0 }));
    bud.position.set(0.072, 0.222, 0.015);
    group.add(pot, moss, trunk, p1, p2, bud);
  } else if (kind === 'paper_boat') {
    // 折纸星舟：修长折纸船体 + 中央三角风帆 + 船中暖金微光灯
    const paperMat = new THREE.MeshStandardMaterial({ color: 0xfff9ec, emissive: 0x5c4720, emissiveIntensity: 0.22, roughness: 0.65, side: THREE.DoubleSide });
    const hullShape = new THREE.Shape();
    hullShape.moveTo(-0.14, 0.02);
    hullShape.lineTo(-0.08, -0.035);
    hullShape.lineTo(0.08, -0.035);
    hullShape.lineTo(0.14, 0.02);
    hullShape.lineTo(0.0, 0.002);
    hullShape.closePath();
    const hullLeft = new THREE.Mesh(new THREE.ShapeGeometry(hullShape), paperMat);
    hullLeft.position.z = 0.028;
    hullLeft.rotation.x = 0.24;
    const hullRight = new THREE.Mesh(new THREE.ShapeGeometry(hullShape), paperMat);
    hullRight.position.z = -0.028;
    hullRight.rotation.x = -0.24;
    const sailShape = new THREE.Shape();
    sailShape.moveTo(-0.052, -0.01);
    sailShape.lineTo(0.0, 0.095);
    sailShape.lineTo(0.052, -0.01);
    sailShape.closePath();
    const sail = new THREE.Mesh(new THREE.ShapeGeometry(sailShape), paperMat);
    const boatLight = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffe49e }));
    boatLight.position.set(0.045, 0.012, 0);
    group.add(hullLeft, hullRight, sail, boatLight);
  } else if (kind === 'hourglass') {
    // 鎏金流沙漏：上下雕花铜盖 + 三细柱框 + 车旋透明双球玻璃胆 + 发光金沙核
    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 0.016, 12), bronzeMat);
    topCap.position.y = 0.115;
    const botCap = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.064, 0.016, 12), bronzeMat);
    botCap.position.y = -0.115;
    group.add(topCap, botCap);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.22, 6), bronzeMat);
      rod.position.set(Math.cos(a) * 0.056, 0, Math.sin(a) * 0.056);
      group.add(rod);
    }

    const bulbPts = [
      new THREE.Vector2(0.044, -0.105),
      new THREE.Vector2(0.048, -0.068),
      new THREE.Vector2(0.028, -0.025),
      new THREE.Vector2(0.008, 0.0),
      new THREE.Vector2(0.028, 0.025),
      new THREE.Vector2(0.048, 0.068),
      new THREE.Vector2(0.044, 0.105)
    ];
    const glassBulb = new THREE.Mesh(new THREE.LatheGeometry(bulbPts, 16), glassMat);
    const sandMat = new THREE.MeshBasicMaterial({ color: 0xffe082 });
    const botSand = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.052, 12), sandMat);
    botSand.position.y = -0.078;
    const sandStream = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.09, 5), sandMat);
    sandStream.position.y = -0.025;
    group.add(glassBulb, botSand, sandStream);
  } else if (kind === 'crescent') {
    // 鎏金弯月灯：精致双弧月牙实体 + 月尖悬垂发光星辰
    const moonShape = new THREE.Shape();
    moonShape.absarc(0, 0, 0.108, -Math.PI * 0.58, Math.PI * 0.62, false);
    moonShape.absarc(0.042, 0.012, 0.086, Math.PI * 0.52, -Math.PI * 0.50, true);
    moonShape.closePath();
    const moonGeo = new THREE.ExtrudeGeometry(moonShape, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 2 });
    moonGeo.center();
    const moon = new THREE.Mesh(moonGeo, glowMat);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.018, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    star.position.set(0.028, -0.032, 0);
    group.add(moon, star);
    animTick = (t) => {
      star.rotation.y = t * 1.8;
      star.position.y = -0.032 + Math.sin(t * 2.5) * 0.012;
    };
  } else if (kind === 'autumn_leaf') {
    // 浮空秋枫叶：真实 5 裂掌状枫叶轮廓 + 叶柄
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, -0.06);
    leafShape.lineTo(-0.055, -0.045);
    leafShape.lineTo(-0.098, -0.01);
    leafShape.lineTo(-0.045, 0.01);
    leafShape.lineTo(-0.085, 0.078);
    leafShape.lineTo(-0.026, 0.052);
    leafShape.lineTo(0, 0.125);
    leafShape.lineTo(0.026, 0.052);
    leafShape.lineTo(0.085, 0.078);
    leafShape.lineTo(0.045, 0.01);
    leafShape.lineTo(0.098, -0.01);
    leafShape.lineTo(0.055, -0.045);
    leafShape.closePath();
    const leafGeo = new THREE.ShapeGeometry(leafShape);
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xb8380b,
      emissiveIntensity: 0.45,
      roughness: 0.48,
      side: THREE.DoubleSide
    });
    const blade = new THREE.Mesh(leafGeo, leafMat);
    blade.rotation.x = 0.45;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.065, 5), woodMat);
    stem.position.set(0, -0.082, 0.038);
    stem.rotation.x = 0.45;
    group.add(blade, stem);
  } else {
    // 古刹风铃铛：车旋古铜钟身 + 双层弦纹 + 摇摆铃舌丝穗
    const bellPts = [
      new THREE.Vector2(0.0, 0.095),
      new THREE.Vector2(0.024, 0.092),
      new THREE.Vector2(0.046, 0.062),
      new THREE.Vector2(0.054, 0.008),
      new THREE.Vector2(0.074, -0.048),
      new THREE.Vector2(0.068, -0.052)
    ];
    const bellBody = new THREE.Mesh(new THREE.LatheGeometry(bellPts, 16), bronzeMat);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.0045, 6, 20), glowMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.006;
    const clapperPivot = new THREE.Group();
    clapperPivot.position.y = 0.02;
    const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), glowMat);
    clapper.position.y = -0.088;
    const tassel = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.038, 6), new THREE.MeshStandardMaterial({ color: 0xe15b78, roughness: 0.7 }));
    tassel.position.y = -0.118;
    clapperPivot.add(clapper, tassel);
    group.add(bellBody, band, clapperPivot);
    animTick = (t) => {
      clapperPivot.rotation.z = Math.sin(t * 2.6 + idx) * 0.22;
    };
  }

  const aura = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: particleTex,
      color: colorHex,
      transparent: true,
      opacity: isAirborne ? 0.52 : 0.36,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  );
  aura.scale.setScalar(isAirborne ? 0.52 : 0.42);
  aura.position.y = isAirborne ? 0 : 0.11;
  group.add(aura);

  const angle = (idx / Math.max(1, Math.min(12, totalCount))) * Math.PI * 2 + rand() * 0.5;
  let posX;
  let baseY;
  let posZ;
  if (isAirborne) {
    const radius = 1.15 + (idx % 3) * 0.34;
    posX = Math.cos(angle) * radius;
    posZ = Math.sin(angle) * radius;
    const groundRef = field ? Math.max(0.65, field.sampleSurfaceY(posX * 0.75, posZ * 0.75, 3)) : 0.9;
    baseY = groundRef + 0.52 + (idx % 3) * 0.22 + (rand() - 0.5) * 0.12;
  } else {
    const spot = pickGroundedSpot(field, angle, 0.68 + (idx % 3) * 0.24, rand);
    posX = spot.x;
    baseY = spot.y;
    posZ = spot.z;
    group.rotation.y = Math.atan2(-posX, -posZ) + (rand() - 0.5) * 0.6;
  }
  group.position.set(posX, baseY, posZ);

  return {
    group,
    aura,
    baseY,
    isAirborne,
    animTick,
    lag: 0.2 + (idx % 5) * 0.18,
    rotSpeed: isAirborne ? (0.008 + rand() * 0.01) : 0
  };
}

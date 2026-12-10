import * as THREE from 'three';
import { mulberry32 } from './seasons.js';

// 6 大深空双层星云（大幅拓宽宇宙间距，浮山星云居于原点，半径 115 容纳疏朗星海）
export const NEBULA_DEFS = [
  { name: '浮山星云 · Fushan', cx: 0, cy: 0, cz: 0, radius: 115, count: 1150, c1: 0x38bdf8, c2: 0xf6d58e, spin: 0.015 },
  { name: '玫瑰尘埃云 · Rosette', cx: 245, cy: 36, cz: -175, radius: 98, count: 680, c1: 0xf472b6, c2: 0xc084fc, spin: -0.013 },
  { name: '琥珀旋臂 · Amber Arm', cx: -260, cy: -30, cz: -150, radius: 105, count: 700, c1: 0xf59e0b, c2: 0xfde68a, spin: 0.012 },
  { name: '幽蓝深渊 · Indigo Rift', cx: 210, cy: -42, cz: 225, radius: 102, count: 640, c1: 0x3b82f6, c2: 0x67e8f9, spin: -0.014 },
  { name: '翡翠星幕 · Jade Veil', cx: -215, cy: 40, cz: 230, radius: 95, count: 620, c1: 0x34d399, c2: 0x7be3f6, spin: 0.015 },
  { name: '银灰古星团 · Relic Halo', cx: 25, cy: 62, cz: -310, radius: 92, count: 580, c1: 0x94a3b8, c2: 0xe2e8f0, spin: -0.011 }
];

// 第 6 层级：双层混合星云（底层大尺寸柔光云气 Sprite + 上层高密度旋臂星尘粒子 + 银河斜贯尘带）
export function buildDynamicNebulae({ nebulaGroup, cloudTex, particleTex }) {
  const milkyWaySprites = [];
  const nebulaClouds = [];

  const mwRand = mulberry32(88421);
  for (let i = 0; i < 14; i++) {
    const t = (i / 13) - 0.5;
    const mat = new THREE.SpriteMaterial({
      map: cloudTex,
      color: i % 2 === 0 ? 0x1e3a5f : 0x312e81,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(t * 720, (mwRand() - 0.5) * 90 + t * 140, -120 + (mwRand() - 0.5) * 260);
    sp.scale.setScalar(180 + mwRand() * 140);
    nebulaGroup.add(sp);
    milkyWaySprites.push({ sp, mat, baseOp: 0.14 + mwRand() * 0.08 });
  }

  for (const def of NEBULA_DEFS) {
    const rand = mulberry32(Math.abs(def.cx * 31 + def.cz * 17 + def.count) + 99);
    const group = new THREE.Group();
    group.position.set(def.cx, def.cy, def.cz);

    const colA = new THREE.Color(def.c1);
    const colB = new THREE.Color(def.c2);
    const tmp = new THREE.Color();

    const puffSprites = [];
    for (let i = 0; i < 14; i++) {
      const arm = i % 3;
      const radial = i < 2 ? rand() * def.radius * 0.18 : (0.18 + rand() * 0.72) * def.radius;
      const twist = (radial / def.radius) * 2.8 + (arm * Math.PI * 2) / 3 + (rand() - 0.5) * 0.5;
      const mixT = Math.min(1, radial / def.radius);
      tmp.copy(colA).lerp(colB, mixT * 0.85);

      const sMat = new THREE.SpriteMaterial({
        map: cloudTex,
        color: tmp.clone(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const sp = new THREE.Sprite(sMat);
      sp.position.set(
        Math.cos(twist) * radial,
        (rand() - 0.5) * def.radius * 0.22,
        Math.sin(twist) * radial
      );
      const baseScale = (i < 2 ? 1.15 : 0.65 + rand() * 0.68) * def.radius;
      sp.scale.setScalar(baseScale);
      group.add(sp);
      puffSprites.push({ sp, mat: sMat, baseScale, baseOp: i < 2 ? 0.24 : 0.13 + rand() * 0.1 });
    }

    const pos = new Float32Array(def.count * 3);
    const cols = new Float32Array(def.count * 3);
    for (let i = 0; i < def.count; i++) {
      const arm = i % 3;
      const radial = Math.pow(rand(), 0.72) * def.radius;
      const twist = (radial / def.radius) * 3.2 + (arm * Math.PI * 2) / 3;
      const spread = (rand() - 0.5) * (def.radius * 0.34);
      pos[i * 3] = Math.cos(twist) * radial + spread;
      pos[i * 3 + 1] = (rand() - 0.5) * (def.radius * 0.24) * (1 - (radial / def.radius) * 0.5);
      pos[i * 3 + 2] = Math.sin(twist) * radial + (rand() - 0.5) * (def.radius * 0.34);

      const mixT = Math.min(1, radial / def.radius + (rand() - 0.5) * 0.25);
      tmp.copy(colA).lerp(colB, Math.max(0, mixT));
      const dim = 0.6 + rand() * 0.4;
      cols[i * 3] = tmp.r * dim;
      cols[i * 3 + 1] = tmp.g * dim;
      cols[i * 3 + 2] = tmp.b * dim;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

    const dustMat = new THREE.PointsMaterial({
      size: def.cx === 0 ? 5.8 : 7.2,
      map: particleTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    const points = new THREE.Points(geo, dustMat);
    group.add(points);

    nebulaGroup.add(group);
    nebulaClouds.push({ def, group, points, dustMat, puffSprites });
  }

  return { milkyWaySprites, nebulaClouds };
}

// 第 7 层级：超星系团（14 座环绕本星云群的远方螺旋/椭圆星系团 + 微光引力桥）
export function buildSuperClusters({ superClusterGroup, cloudTex, particleTex }) {
  const clusterNames = [
    '天琴超团 · Lyra',
    '玉衡星河 · Alioth',
    '沧溟星团 · Abyss',
    '扶摇星域 · Zephyr',
    '太微星垣 · Taiwei',
    '紫微星冠 · Ziwei',
    '玄冥星渊 · Xuanming',
    '青冥旋系 · Qingming',
    '流光星桥 · Lumina',
    '南箕星环 · Nanji',
    '归墟星幕 · Guixu',
    '星渚古团 · Aster',
    '瑶光星云团 · Alkaid',
    '昆仑星脉 · Kunlun'
  ];
  const palette = [0x60a5fa, 0xf6d58e, 0xc084fc, 0x34d399, 0xf472b6, 0x38bdf8];
  const rand = mulberry32(202607);
  const bridgePts = [];
  const superClusters = [];

  for (let i = 0; i < clusterNames.length; i++) {
    const a = (i / clusterNames.length) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const dist = 760 + Math.pow(rand(), 0.72) * 1450;
    const cx = Math.cos(a) * dist;
    const cz = Math.sin(a) * dist;
    const cy = (rand() - 0.5) * 580;
    const colorHex = palette[i % palette.length];

    const grp = new THREE.Group();
    grp.position.set(cx, cy, cz);

    const haloMat = new THREE.SpriteMaterial({
      map: cloudTex,
      color: colorHex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const halo = new THREE.Sprite(haloMat);
    const baseScale = 240 + rand() * 190;
    halo.scale.setScalar(baseScale);
    grp.add(halo);

    const coreMat = new THREE.SpriteMaterial({
      map: particleTex,
      color: 0xfff8dc,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const core = new THREE.Sprite(coreMat);
    core.scale.setScalar(baseScale * 0.28);
    grp.add(core);

    const pCount = 110;
    const pos = new Float32Array(pCount * 3);
    for (let k = 0; k < pCount; k++) {
      const arm = k % 2;
      const r = Math.pow(rand(), 0.75) * (baseScale * 0.45);
      const tw = (r / (baseScale * 0.45)) * 3.4 + arm * Math.PI + (rand() - 0.5) * 0.45;
      pos[k * 3] = Math.cos(tw) * r;
      pos[k * 3 + 1] = (rand() - 0.5) * 26;
      pos[k * 3 + 2] = Math.sin(tw) * r;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pMat = new THREE.PointsMaterial({
      size: 16,
      map: particleTex,
      color: colorHex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const disc = new THREE.Points(pGeo, pMat);
    disc.rotation.set((rand() - 0.5) * 1.1, rand() * Math.PI, (rand() - 0.5) * 1.1);
    grp.add(disc);

    superClusterGroup.add(grp);
    superClusters.push({
      name: clusterNames[i],
      x: cx, y: cy, z: cz,
      grp, halo, haloMat, coreMat, disc, pMat,
      baseScale,
      spin: (0.008 + rand() * 0.01) * (i % 2 ? 1 : -1)
    });

    if (i % 2 === 0) {
      bridgePts.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(cx, cy, cz));
    }
  }

  const bridgeGeo = new THREE.BufferGeometry().setFromPoints(bridgePts);
  const superBridgeMat = new THREE.LineBasicMaterial({
    color: 0x7be3f6,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending
  });
  superClusterGroup.add(new THREE.LineSegments(bridgeGeo, superBridgeMat));

  return { superClusters, superBridgeMat };
}

// 第 8 层级：宇宙大尺度纤维丝网（鸿蒙尺度，本超星系团化作原点微光节点）
export function buildCosmicWeb({ cosmicWebGroup, cloudTex, particleTex }) {
  const rand = mulberry32(202608);
  const nodeCount = 86;
  const pts = [{ x: 0, y: 0, z: 0, isOrigin: true }];

  for (let i = 1; i < nodeCount; i++) {
    const r = 1100 + Math.pow(rand(), 0.72) * 4100;
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    pts.push({
      x: r * Math.sin(phi) * Math.cos(theta),
      y: r * Math.cos(phi) * 0.68,
      z: r * Math.sin(phi) * Math.sin(theta),
      isOrigin: false
    });
  }

  const pos = new Float32Array(pts.length * 3);
  const cols = new Float32Array(pts.length * 3);
  const cOrigin = new THREE.Color(0xf6d58e);
  const cCyan = new THREE.Color(0x67e8f9);
  const cViolet = new THREE.Color(0xc084fc);

  for (let i = 0; i < pts.length; i++) {
    pos[i * 3] = pts[i].x;
    pos[i * 3 + 1] = pts[i].y;
    pos[i * 3 + 2] = pts[i].z;
    const c = pts[i].isOrigin ? cOrigin : (i % 3 === 0 ? cViolet : cCyan);
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }

  const nodeGeo = new THREE.BufferGeometry();
  nodeGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  nodeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const cosmicNodeMat = new THREE.PointsMaterial({
    size: 120,
    map: particleTex,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  cosmicWebGroup.add(new THREE.Points(nodeGeo, cosmicNodeMat));

  const linePts = [];
  for (let i = 0; i < pts.length; i++) {
    const dists = [];
    for (let j = i + 1; j < pts.length; j++) {
      const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y, pts[i].z - pts[j].z);
      if (d < 1650) dists.push({ j, d });
    }
    dists.sort((a, b) => a.d - b.d);
    for (const nb of dists.slice(0, 3)) {
      linePts.push(
        new THREE.Vector3(pts[i].x, pts[i].y, pts[i].z),
        new THREE.Vector3(pts[nb.j].x, pts[nb.j].y, pts[nb.j].z)
      );
    }
  }

  const webGeo = new THREE.BufferGeometry().setFromPoints(linePts);
  const cosmicWebLineMat = new THREE.LineBasicMaterial({
    color: 0x818cf8,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending
  });
  cosmicWebGroup.add(new THREE.LineSegments(webGeo, cosmicWebLineMat));

  const cosmicOriginHaloMat = new THREE.SpriteMaterial({
    map: cloudTex,
    color: 0xf6d58e,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const cosmicOriginHalo = new THREE.Sprite(cosmicOriginHaloMat);
  cosmicOriginHalo.scale.setScalar(680);
  cosmicWebGroup.add(cosmicOriginHalo);

  return { cosmicNodeMat, cosmicWebLineMat, cosmicOriginHalo, cosmicOriginHaloMat };
}

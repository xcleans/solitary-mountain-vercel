import * as THREE from 'three';
import { mulberry32 } from './seasons.js';

export const COMPANION_LIST = [
  { id: 'traveler', unlockMins: 0, collectorOnly: false },
  { id: 'cat', unlockMins: 0, collectorOnly: false },
  { id: 'dog', unlockMins: 15, collectorOnly: false },
  { id: 'panda', unlockMins: 30, collectorOnly: false },
  { id: 'deer', unlockMins: 999, collectorOnly: true }
];

// 3D 微型世界箱庭（5 位可切换山中伴侣 + 搬星尘蚁队 + 雨后夜光蘑菇 + 呼吸露珠 + 星尘蝶 + 雪夜篝火）
export function createMicroWorld({ rootGroup, particleTex, initialCompanion = 'traveler' }) {
  const group = new THREE.Group();
  rootGroup.add(group);

  const interactTargets = [];
  const rand = mulberry32(202612);

  let customSurfaceSampler = null;
  function slopeY(r, angle) {
    if (customSurfaceSampler) return customSurfaceSampler(r, angle);
    const base = 1.48 - r * 0.62 + Math.sin(angle * 3 + 0.5) * 0.08;
    return Math.max(0.28, base);
  }

  // 1) 伴侣主容器 + 5 套低多边形微光瓷偶造型
  const companionGroup = new THREE.Group();
  const companionModels = {};
  const ceramicMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.52, metalness: 0.06, flatShading: true });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, flatShading: true });
  const warmMat = new THREE.MeshStandardMaterial({ color: 0xf6c177, roughness: 0.58, flatShading: true });
  const goldBasic = new THREE.MeshBasicMaterial({ color: 0xf6d58e });

  // 1a) 🧥 斗篷小旅人
  const mTraveler = new THREE.Group();
  const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.17, 7), ceramicMat);
  cloak.position.y = 0.085;
  const tHead = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 10), darkMat);
  tHead.position.y = 0.19;
  const tEye = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6), goldBasic);
  tEye.position.set(0.028, 0.195, 0.01);
  const lanternCore = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), new THREE.MeshBasicMaterial({ color: 0xfff5cc }));
  lanternCore.position.set(0.072, 0.11, 0.02);
  const lanternAuraMat = new THREE.SpriteMaterial({
    map: particleTex, color: 0xffd88a, transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const lanternAura = new THREE.Sprite(lanternAuraMat);
  lanternAura.scale.setScalar(0.26);
  lanternAura.position.copy(lanternCore.position);

  const umbrellaGroup = new THREE.Group();
  const umbStem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.16, 5), goldBasic);
  umbStem.position.set(0.01, 0.21, 0);
  const umbCanopy = new THREE.Mesh(
    new THREE.ConeGeometry(0.115, 0.045, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xf6d58e, transparent: true, opacity: 0.42, side: THREE.DoubleSide })
  );
  umbCanopy.position.set(0.01, 0.295, 0);
  umbrellaGroup.add(umbStem, umbCanopy);
  umbrellaGroup.visible = false;

  const scarfNodes = [];
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.014 - i * 0.0018, 6, 6), goldBasic);
    s.position.set(-0.025 - i * 0.024, 0.155, 0);
    mTraveler.add(s);
    scarfNodes.push(s);
  }
  mTraveler.add(cloak, tHead, tEye, lanternCore, lanternAura, umbrellaGroup);
  companionModels.traveler = mTraveler;

  // 1b) 🐱 浮山云猫
  const mCat = new THREE.Group();
  const catBody = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), ceramicMat);
  catBody.scale.set(1.25, 0.85, 0.85);
  catBody.position.y = 0.055;
  const catHead = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), ceramicMat);
  catHead.position.set(0.058, 0.11, 0);
  const earGeo = new THREE.ConeGeometry(0.016, 0.032, 4);
  const earL = new THREE.Mesh(earGeo, ceramicMat);
  earL.position.set(0.052, 0.152, 0.022);
  const earR = new THREE.Mesh(earGeo, ceramicMat);
  earR.position.set(0.052, 0.152, -0.022);
  const catBell = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), goldBasic);
  catBell.position.set(0.088, 0.082, 0);
  const catTail = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.09, 6), ceramicMat);
  catTail.position.set(-0.075, 0.09, 0);
  catTail.rotation.z = 0.55;
  mCat.add(catBody, catHead, earL, earR, catBell, catTail);
  companionModels.cat = mCat;

  // 1c) 🐶 暖星小狗
  const mDog = new THREE.Group();
  const dogBody = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.075, 0.075), warmMat);
  dogBody.position.y = 0.065;
  const dogHead = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), warmMat);
  dogHead.position.set(0.075, 0.12, 0);
  const dogNose = new THREE.Mesh(new THREE.SphereGeometry(0.011, 6, 6), darkMat);
  dogNose.position.set(0.118, 0.116, 0);
  const dEarL = new THREE.Mesh(earGeo, warmMat);
  dEarL.position.set(0.068, 0.165, 0.026);
  const dEarR = new THREE.Mesh(earGeo, warmMat);
  dEarR.position.set(0.068, 0.165, -0.026);
  const dogTail = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.07, 5), ceramicMat);
  dogTail.position.set(-0.078, 0.105, 0);
  dogTail.rotation.z = 0.65;
  mDog.add(dogBody, dogHead, dogNose, dEarL, dEarR, dogTail);
  companionModels.dog = mDog;

  // 1d) 🐼 竹影熊猫
  const mPanda = new THREE.Group();
  const pBody = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), ceramicMat);
  pBody.position.y = 0.07;
  const pChest = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.066, 0.036, 10), darkMat);
  pChest.position.y = 0.11;
  const pHead = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), ceramicMat);
  pHead.position.set(0.02, 0.155, 0);
  const pEarGeo = new THREE.SphereGeometry(0.018, 7, 7);
  const pEarL = new THREE.Mesh(pEarGeo, darkMat);
  pEarL.position.set(0.015, 0.198, 0.036);
  const pEarR = new THREE.Mesh(pEarGeo, darkMat);
  pEarR.position.set(0.015, 0.198, -0.036);
  const bamboo = new THREE.Mesh(
    new THREE.CylinderGeometry(0.007, 0.008, 0.12, 5),
    new THREE.MeshBasicMaterial({ color: 0x6ee7b7 })
  );
  bamboo.position.set(0.075, 0.11, 0.025);
  bamboo.rotation.z = -0.35;
  mPanda.add(pBody, pChest, pHead, pEarL, pEarR, bamboo);
  companionModels.panda = mPanda;

  // 1e) 🦌 雾灵白鹿
  const mDeer = new THREE.Group();
  const deerBody = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.048, 0.15, 7), ceramicMat);
  deerBody.rotation.z = Math.PI / 2;
  deerBody.position.y = 0.11;
  const deerNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.026, 0.11, 6), ceramicMat);
  deerNeck.position.set(0.068, 0.165, 0);
  deerNeck.rotation.z = -0.22;
  const deerHead = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.065, 6), ceramicMat);
  deerHead.rotation.z = -Math.PI / 2;
  deerHead.position.set(0.095, 0.215, 0);
  const antlerMat = new THREE.MeshBasicMaterial({ color: 0x7be3f6 });
  const antL = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.008, 0.085, 5), antlerMat);
  antL.position.set(0.078, 0.265, 0.022);
  antL.rotation.x = 0.35;
  const antR = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.008, 0.085, 5), antlerMat);
  antR.position.set(0.078, 0.265, -0.022);
  antR.rotation.x = -0.35;
  mDeer.add(deerBody, deerNeck, deerHead, antL, antR);
  companionModels.deer = mDeer;

  Object.values(companionModels).forEach((m) => companionGroup.add(m));

  // 专注呼吸同频光环
  const breathRingMat = new THREE.MeshBasicMaterial({
    color: 0xf6d58e, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
  });
  const breathRing = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.165, 32), breathRingMat);
  breathRing.rotation.x = -Math.PI / 2;
  breathRing.position.y = 0.02;

  const companionHit = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 8, 8),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  companionHit.position.y = 0.12;
  companionHit.userData = { microType: 'companion' };
  interactTargets.push(companionHit);

  companionGroup.add(breathRing, companionHit);
  group.add(companionGroup);

  let activeCompanion = COMPANION_LIST.some((c) => c.id === initialCompanion) ? initialCompanion : 'traveler';
  function setCompanion(id) {
    activeCompanion = COMPANION_LIST.some((c) => c.id === id) ? id : 'traveler';
    for (const [key, model] of Object.entries(companionModels)) {
      model.visible = key === activeCompanion;
    }
  }
  setCompanion(activeCompanion);

  const companionState = { angle: 0.65, radius: 0.92, waveTimer: 0, glowBoost: 0 };

  // 2) 搬星尘的微光蚁队（14 只沿山腰环形小径行进，点击绕行）
  const ants = [];
  const antTrailR = 1.18;
  const antBodyMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  const dustNuggetMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
  const antHitRing = new THREE.Mesh(
    new THREE.TorusGeometry(antTrailR, 0.14, 6, 24),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  antHitRing.rotation.x = Math.PI / 2;
  antHitRing.position.y = 0.72;
  antHitRing.userData = { microType: 'ants' };
  group.add(antHitRing);
  interactTargets.push(antHitRing);

  for (let i = 0; i < 14; i++) {
    const ag = new THREE.Group();
    const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.011, 5, 5), antBodyMat);
    const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.009, 5, 5), antBodyMat);
    b2.position.x = 0.016;
    const b3 = new THREE.Mesh(new THREE.SphereGeometry(0.012, 5, 5), antBodyMat);
    b3.position.x = -0.016;
    ag.add(b1, b2, b3);
    if (i % 2 === 0) {
      const nugget = new THREE.Mesh(new THREE.OctahedronGeometry(0.013, 0), dustNuggetMat);
      nugget.position.set(0.003, 0.018, 0);
      ag.add(nugget);
    }
    group.add(ag);
    ants.push({
      mesh: ag,
      angle: (i / 14) * Math.PI * 2,
      speed: 0.09 + (i % 3) * 0.012,
      radialOffset: (i % 3 - 1) * 0.03,
      scatter: 0
    });
  }
  let antScatterAngle = null;
  let antScatterTtl = 0;

  // 3) 随风摇曳的微草丛（24 簇）
  const grassMeshes = [];
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.85, flatShading: true });
  for (let i = 0; i < 24; i++) {
    const a = rand() * Math.PI * 2;
    const r = 0.55 + rand() * 0.82;
    const h = 0.06 + rand() * 0.06;
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.014, h, 4), grassMat);
    blade.position.set(Math.cos(a) * r, slopeY(r, a) + h * 0.4, Math.sin(a) * r);
    group.add(blade);
    grassMeshes.push({ mesh: blade, r, a, h, phase: rand() * Math.PI * 2 });
  }

  // 4) 雨后夜光小蘑菇（6 朵）
  const mushrooms = [];
  const mushCapMat = new THREE.MeshBasicMaterial({ color: 0xaef6ff, transparent: true, opacity: 0.88 });
  const mushStemMat = new THREE.MeshBasicMaterial({ color: 0xe2eefc, transparent: true, opacity: 0.72 });
  for (let i = 0; i < 6; i++) {
    const a = 0.4 + i * 1.02;
    const r = 0.78 + (i % 2) * 0.26;
    const mg = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.01, 0.055, 5), mushStemMat);
    stem.position.y = 0.025;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58), mushCapMat);
    cap.position.y = 0.048;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: particleTex, color: 0x7be3f6, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    glow.scale.setScalar(0.16);
    glow.position.y = 0.06;
    mg.add(stem, cap, glow);
    mg.position.set(Math.cos(a) * r, slopeY(r, a), Math.sin(a) * r);
    group.add(mg);
    mushrooms.push({ group: mg, glow, r, a, baseScale: 0.75 + (i % 3) * 0.22 });
  }
  let mushroomGrowth = 0.35;

  // 5) 呼吸露珠（4 颗可点击微光露珠）
  const dewdrops = [];
  const dewMat = new THREE.MeshBasicMaterial({ color: 0xe0f7ff, transparent: true, opacity: 0.92 });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.55 + 0.3;
    const r = 0.7 + (i % 2) * 0.32;
    const dg = new THREE.Group();
    const drop = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 10), dewMat);
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({
      map: particleTex, color: 0x7be3f6, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    aura.scale.setScalar(0.16);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData = { microType: 'dewdrop', dewIndex: i };
    interactTargets.push(hit);
    dg.add(drop, aura, hit);
    const baseY = slopeY(r, a) + 0.12;
    dg.position.set(Math.cos(a) * r, baseY, Math.sin(a) * r);
    group.add(dg);
    dewdrops.push({ group: dg, r, a, baseY, phase: i * 1.3 });
  }

  // 6) 星尘蝶（3 只晴昼振翅飞舞）
  const butterflies = [];
  for (let i = 0; i < 3; i++) {
    const bg = new THREE.Group();
    const wMat = new THREE.MeshBasicMaterial({
      color: i % 2 ? 0x7be3f6 : 0xf6d58e, transparent: true, opacity: 0.78, side: THREE.DoubleSide
    });
    const wGeo = new THREE.PlaneGeometry(0.042, 0.028);
    const leftW = new THREE.Mesh(wGeo, wMat);
    leftW.position.x = -0.021;
    const rightW = new THREE.Mesh(wGeo, wMat);
    rightW.position.x = 0.021;
    bg.add(leftW, rightW);
    group.add(bg);
    butterflies.push({ group: bg, leftW, rightW, angle: i * 2.1, r: 0.65 + i * 0.25, y: 1.45 + i * 0.16, phase: i * 1.7 });
  }

  function triggerCompanionGreet() {
    companionState.waveTimer = 2.6;
    companionState.glowBoost = 1.0;
  }

  function scatterAntsAt(worldPoint) {
    if (worldPoint) {
      antScatterAngle = Math.atan2(worldPoint.z, worldPoint.x);
      antScatterTtl = 3.0;
    } else {
      antScatterTtl = 2.2;
    }
    for (const a of ants) a.scatter = 0.12 + Math.random() * 0.08;
  }

  function update({ time, dir, mountainVis, effectiveWeather, soundscapePreset, seasonHex, focusActive, breathMain, isHome }) {
    const vis = isHome ? mountainVis : 0;
    group.visible = vis > 0.04;
    if (!group.visible) return;

    const isRain = effectiveWeather === 'rain' || soundscapePreset === 'temple_rain';
    const isHearth = soundscapePreset === 'hearth';
    const isSitting = Boolean(focusActive) || isHearth || (activeCompanion === 'panda' && Math.sin(time * 0.25) > 0.2);

    const walkSpeed = activeCompanion === 'dog' ? 0.0042 : (activeCompanion === 'cat' ? 0.0016 : 0.0022);
    if (!isSitting) companionState.angle += walkSpeed * dir;
    if (companionState.waveTimer > 0) companionState.waveTimer = Math.max(0, companionState.waveTimer - 0.016);
    companionState.glowBoost *= 0.94;

    const ta = companionState.angle;
    const tr = companionState.radius;
    const greetHop = companionState.waveTimer > 0 ? Math.abs(Math.sin(time * 16)) * 0.035 : 0;
    const walkBob = isSitting ? (breathMain - 0.5) * 0.02 : Math.abs(Math.sin(time * 5.2)) * 0.018 + greetHop;
    companionGroup.position.set(Math.cos(ta) * tr, slopeY(tr, ta) + walkBob, Math.sin(ta) * tr);
    companionGroup.rotation.y = -ta + (dir > 0 ? 0 : Math.PI) + (activeCompanion === 'dog' ? companionState.waveTimer * 2.4 : 0);

    // 各伴侣专属小动作
    if (activeCompanion === 'traveler') {
      umbrellaGroup.visible = isRain;
      lanternAura.scale.setScalar((0.26 + companionState.glowBoost * 0.24 + breathMain * 0.05) * vis);
      lanternAuraMat.opacity = (0.72 + companionState.glowBoost * 0.25) * vis;
      for (let i = 0; i < scarfNodes.length; i++) {
        scarfNodes[i].position.y = 0.155 + Math.sin(time * 4.5 - i * 0.8) * 0.012;
        scarfNodes[i].position.z = Math.cos(time * 3.8 - i * 0.7) * 0.012 * (i + 1) * 0.35;
      }
    } else if (activeCompanion === 'cat') {
      catTail.rotation.z = 0.45 + Math.sin(time * 3.2) * 0.28 + companionState.glowBoost * 0.4;
    } else if (activeCompanion === 'dog') {
      dogTail.rotation.x = Math.sin(time * (12 + companionState.glowBoost * 16)) * 0.45;
    } else if (activeCompanion === 'panda') {
      mPanda.rotation.z = focusActive ? Math.PI * 0.35 : Math.sin(time * 1.4) * 0.06;
    } else if (activeCompanion === 'deer' && seasonHex) {
      antlerMat.color.setHex(seasonHex);
    }

    if (focusActive) {
      breathRing.scale.setScalar(0.85 + breathMain * 1.1);
      breathRingMat.opacity = (0.2 + breathMain * 0.4) * vis;
    } else {
      breathRingMat.opacity = 0;
    }

    if (antScatterTtl > 0) antScatterTtl = Math.max(0, antScatterTtl - 0.016);
    for (const a of ants) {
      a.angle += a.speed * 0.016 * dir;
      a.scatter *= 0.94;
      let avoidR = a.radialOffset + a.scatter;
      if (antScatterTtl > 0 && antScatterAngle !== null) {
        const diff = Math.abs(Math.atan2(Math.sin(a.angle - antScatterAngle), Math.cos(a.angle - antScatterAngle)));
        if (diff < 0.45) avoidR += (0.45 - diff) * 0.32;
      }
      const r = antTrailR + avoidR;
      a.mesh.position.set(Math.cos(a.angle) * r, slopeY(r, a.angle) + 0.02, Math.sin(a.angle) * r);
      a.mesh.rotation.y = -a.angle + Math.PI / 2;
    }

    const windAmp = isRain ? 0.24 : 0.11;
    for (const g of grassMeshes) g.mesh.rotation.z = Math.sin(time * 2.2 + g.phase) * windAmp;

    const targetMush = isRain ? 1.15 : 0.42;
    mushroomGrowth += (targetMush - mushroomGrowth) * 0.035;
    for (const m of mushrooms) {
      m.group.scale.setScalar(m.baseScale * mushroomGrowth);
      m.glow.material.opacity = (isRain ? 0.65 : 0.24) * vis;
    }

    for (const d of dewdrops) {
      d.group.position.y = d.baseY + Math.sin(time * 2.0 + d.phase) * 0.018;
    }

    const showButterflies = !isRain && !isHearth;
    for (const bf of butterflies) {
      bf.group.visible = showButterflies;
      if (!showButterflies) continue;
      bf.angle += 0.008 * dir;
      bf.group.position.set(Math.cos(bf.angle) * bf.r, bf.y + Math.sin(time * 2.2 + bf.phase) * 0.08, Math.sin(bf.angle) * bf.r);
      bf.group.rotation.y = -bf.angle;
      const flap = Math.sin(time * 14 + bf.phase) * 0.72;
      bf.leftW.rotation.y = flap;
      bf.rightW.rotation.y = -flap;
    }
  }

  function setSurfaceSampler(fn) {
    customSurfaceSampler = typeof fn === 'function' ? fn : null;
    for (const g of grassMeshes) {
      g.mesh.position.y = slopeY(g.r, g.a) + g.h * 0.4;
    }
    for (const m of mushrooms) {
      m.group.position.y = slopeY(m.r, m.a);
    }
    for (const d of dewdrops) {
      d.baseY = slopeY(d.r, d.a) + 0.12;
      d.group.position.y = d.baseY;
    }
  }

  return {
    group,
    interactTargets,
    setCompanion,
    setSurfaceSampler,
    getCompanion: () => activeCompanion,
    triggerCompanionGreet,
    scatterAntsAt,
    update
  };
}

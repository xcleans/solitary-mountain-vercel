import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mulberry32 } from './seasons.js';

export const COMPANION_LIST = [
  { id: 'traveler', unlockMins: 0, collectorOnly: false },
  { id: 'cat', unlockMins: 0, collectorOnly: false },
  { id: 'dog', unlockMins: 15, collectorOnly: false },
  { id: 'panda', unlockMins: 30, collectorOnly: false },
  { id: 'deer', unlockMins: 999, collectorOnly: true }
];

// 陪伴物 R2 3A 骨骼手办级热替换插槽映射（全部 5 只均含真实骨骼 + idle/walk 双循环动画）
export const COMPANION_3A_ASSET_REFS = Object.freeze({
  traveler: 'companion.traveler_3a_v1',
  cat: 'companion.cat_3a_v1',
  dog: 'companion.dog_3a_v1',
  panda: 'companion.panda_3a_v1',
  deer: 'companion.deer_3a_v1'
});

// 3D 精工微型世界箱庭（5 位高精陶瓷感山中伴侣 + 搬星尘蚁队 + 夜光双生蘑菇 + 泪滴露珠 + 凤尾星尘蝶 + 柔光野花芽）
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

  // 共享精工材质（顺滑温润白瓷 / 绒毛 / 朱砂丝带 / 鎏金 / 亮眸）
  const ceramicMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.38, metalness: 0.05 });
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xfff3df, roughness: 0.48, metalness: 0.03 });
  const cloakMat = new THREE.MeshStandardMaterial({ color: 0xe6edf5, roughness: 0.52, metalness: 0.06, side: THREE.DoubleSide });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.08 });
  const eyeGlossMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.2 });
  const whiteSparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const amberEyeMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.45, roughness: 0.18 });
  const blushMat = new THREE.MeshStandardMaterial({ color: 0xf9a8b8, roughness: 0.62 });
  const shibaMat = new THREE.MeshStandardMaterial({ color: 0xe39e54, roughness: 0.58, metalness: 0.02 });
  const vermilionMat = new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.46 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c3a28, roughness: 0.82 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xf0c975, roughness: 0.32, metalness: 0.65, emissive: 0x5c3d08, emissiveIntensity: 0.25 });
  const goldBasic = new THREE.MeshBasicMaterial({ color: 0xf6d58e });
  const bambooMat = new THREE.MeshStandardMaterial({ color: 0x4ade80, roughness: 0.52 });
  const antlerMat = new THREE.MeshStandardMaterial({
    color: 0x7be3f6,
    emissive: 0x7be3f6,
    emissiveIntensity: 0.72,
    roughness: 0.22,
    metalness: 0.25
  });

  function addExpressiveEyes(parent, x, y, zSpread, radius = 0.0075, mat = eyeGlossMat) {
    for (const sgn of [1, -1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 10), mat);
      eye.position.set(x, y, sgn * zSpread);
      const spark = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.36, 6, 6), whiteSparkMat);
      spark.position.set(x + radius * 0.72, y + radius * 0.32, sgn * (zSpread + radius * 0.18));
      parent.add(eye, spark);
    }
  }

  function makeLegPivot(x, y, z, rTop, rBot, len, mat, footMat = null) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, 8), mat);
    leg.position.y = -len * 0.5;
    pivot.add(leg);
    if (footMat) {
      const paw = new THREE.Mesh(new THREE.SphereGeometry(rBot * 1.18, 8, 6), footMat);
      paw.scale.set(1.25, 0.72, 1.0);
      paw.position.set(rBot * 0.25, -len + rBot * 0.3, 0);
      pivot.add(paw);
    }
    return pivot;
  }

  // 1) 伴侣主容器 + 5 套高精微光瓷偶造型（全部带关节四肢 / 灵动双眸 / 柔光接地影）
  const companionGroup = new THREE.Group();
  const companionModels = {};
  const companionRigs = {};

  // 柔和接触阴影圆盘（贴合坡面消除悬空感）
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 64;
  shadowCanvas.height = 64;
  const sCtx = shadowCanvas.getContext('2d');
  const sGrad = sCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  sGrad.addColorStop(0, 'rgba(6, 12, 24, 0.45)');
  sGrad.addColorStop(0.65, 'rgba(6, 12, 24, 0.18)');
  sGrad.addColorStop(1, 'rgba(6, 12, 24, 0)');
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 64, 64);
  const contactShadowTex = new THREE.CanvasTexture(shadowCanvas);
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.24, 0.24),
    new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, depthWrite: false })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.008;
  companionGroup.add(contactShadow);

  // ── 1a) 🧥 斗篷小旅人（垂坠斗篷 + 尖顶兜帽 + 弯木灯杖 + 飘逸金绸围巾 + 油纸伞）──
  const mTraveler = new THREE.Group();
  const cloakPts = [
    new THREE.Vector2(0.072, 0.024),
    new THREE.Vector2(0.064, 0.068),
    new THREE.Vector2(0.052, 0.125),
    new THREE.Vector2(0.036, 0.168),
    new THREE.Vector2(0.022, 0.182)
  ];
  const cloak = new THREE.Mesh(new THREE.LatheGeometry(cloakPts, 16), cloakMat);
  const cloakHem = new THREE.Mesh(new THREE.TorusGeometry(0.071, 0.0055, 8, 20), goldMat);
  cloakHem.rotation.x = Math.PI / 2;
  cloakHem.position.y = 0.026;

  // 兜帽 + 圆脸 + 暖金双眸
  const hoodBack = new THREE.Mesh(new THREE.SphereGeometry(0.044, 14, 12), cloakMat);
  hoodBack.position.set(-0.005, 0.205, 0);
  const hoodTip = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.056, 10), cloakMat);
  hoodTip.position.set(-0.034, 0.228, 0);
  hoodTip.rotation.z = 0.72;
  const faceInner = new THREE.Mesh(new THREE.SphereGeometry(0.033, 12, 10), darkMat);
  faceInner.position.set(0.012, 0.202, 0);
  const glowEyeMat = new THREE.MeshBasicMaterial({ color: 0xffe49e });
  addExpressiveEyes(mTraveler, 0.041, 0.205, 0.012, 0.0052, glowEyeMat);

  // 迈步小短靴
  const tLegL = makeLegPivot(0.004, 0.038, 0.022, 0.011, 0.010, 0.036, darkMat, woodMat);
  const tLegR = makeLegPivot(0.004, 0.038, -0.022, 0.011, 0.010, 0.036, darkMat, woodMat);

  // 弯曲古木提灯手杖 + 垂吊摇摆小灯笼
  const staffCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.045, 0.015, 0.052),
    new THREE.Vector3(0.052, 0.125, 0.058),
    new THREE.Vector3(0.068, 0.215, 0.055),
    new THREE.Vector3(0.095, 0.222, 0.045)
  ]);
  const staff = new THREE.Mesh(new THREE.TubeGeometry(staffCurve, 12, 0.0048, 6, false), woodMat);
  const lanternSwing = new THREE.Group();
  lanternSwing.position.set(0.095, 0.218, 0.045);
  const lCord = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 0.032, 4), goldMat);
  lCord.position.y = -0.016;
  const lCap = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.012, 6), woodMat);
  lCap.position.y = -0.034;
  const lanternCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.013, 0.011, 0.028, 6),
    new THREE.MeshBasicMaterial({ color: 0xfff1b8 })
  );
  lanternCore.position.y = -0.052;
  const lanternAuraMat = new THREE.SpriteMaterial({
    map: particleTex, color: 0xffd27a, transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const lanternAura = new THREE.Sprite(lanternAuraMat);
  lanternAura.scale.setScalar(0.24);
  lanternAura.position.y = -0.052;
  lanternSwing.add(lCord, lCap, lanternCore, lanternAura);

  // 精致油纸伞（雨天自动撑起）
  const umbrellaGroup = new THREE.Group();
  const umbStem = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.22, 6), woodMat);
  umbStem.position.set(-0.006, 0.215, -0.038);
  const umbCanopy = new THREE.Mesh(
    new THREE.ConeGeometry(0.125, 0.046, 16, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xf6d58e, emissive: 0x6b4a14, emissiveIntensity: 0.35, transparent: true, opacity: 0.78, roughness: 0.5, side: THREE.DoubleSide })
  );
  umbCanopy.position.set(-0.006, 0.322, -0.038);
  const umbTop = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6), vermilionMat);
  umbTop.position.set(-0.006, 0.348, -0.038);
  umbrellaGroup.add(umbStem, umbCanopy, umbTop);
  umbrellaGroup.visible = false;

  // 飘逸金绸围巾（7 节扁平丝带）
  const scarfCollar = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.009, 8, 16), vermilionMat);
  scarfCollar.rotation.x = Math.PI / 2;
  scarfCollar.position.set(0.002, 0.172, 0);
  const scarfNodes = [];
  for (let i = 0; i < 7; i++) {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.007, 0.018 - i * 0.0014), i % 2 === 0 ? vermilionMat : goldMat);
    seg.position.set(-0.024 - i * 0.019, 0.168, 0);
    mTraveler.add(seg);
    scarfNodes.push(seg);
  }

  mTraveler.add(cloak, cloakHem, hoodBack, hoodTip, faceInner, tLegL, tLegR, staff, lanternSwing, umbrellaGroup, scarfCollar);
  companionModels.traveler = mTraveler;
  companionRigs.traveler = { legs: [tLegL, tLegR], lanternSwing };

  // ── 1b) 🐱 浮山云猫（四肢肉垫 + 琥珀亮眸 + 粉内耳胡须 + 朱砂金铃 + 优雅 S 尾）──
  const mCat = new THREE.Group();
  const catBody = new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 12), ceramicMat);
  catBody.scale.set(1.32, 0.88, 0.86);
  catBody.position.set(0, 0.072, 0);
  const catChest = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 10), creamMat);
  catChest.position.set(0.046, 0.076, 0);

  const catHeadGrp = new THREE.Group();
  catHeadGrp.position.set(0.068, 0.125, 0);
  const catHead = new THREE.Mesh(new THREE.SphereGeometry(0.046, 16, 14), ceramicMat);
  catHead.scale.set(0.96, 0.92, 1.06);
  const catNose = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 8), blushMat);
  catNose.position.set(0.045, -0.006, 0);
  addExpressiveEyes(catHeadGrp, 0.036, 0.007, 0.019, 0.0082, amberEyeMat);

  // 双层尖耳（外白内粉）+ 胡须
  for (const sgn of [1, -1]) {
    const outerEar = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.036, 4), ceramicMat);
    outerEar.position.set(-0.004, 0.044, sgn * 0.025);
    outerEar.rotation.x = sgn * 0.22;
    outerEar.rotation.z = 0.08;
    const innerEar = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.024, 4), blushMat);
    innerEar.position.set(0.003, 0.042, sgn * 0.025);
    innerEar.rotation.x = sgn * 0.22;
    catHeadGrp.add(outerEar, innerEar);

    for (const wy of [-0.004, -0.011]) {
      const whisker = new THREE.Mesh(new THREE.CylinderGeometry(0.001, 0.001, 0.028, 4), darkMat);
      whisker.rotation.x = Math.PI / 2;
      whisker.position.set(0.036, wy, sgn * 0.032);
      whisker.rotation.y = sgn * -0.18;
      catHeadGrp.add(whisker);
    }
  }
  catHeadGrp.add(catHead, catNose);

  // 朱砂项圈 + 鎏金铃铛
  const catCollar = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0055, 8, 16), vermilionMat);
  catCollar.rotation.y = Math.PI / 2;
  catCollar.rotation.x = 0.45;
  catCollar.position.set(0.056, 0.098, 0);
  const catBell = new THREE.Mesh(new THREE.SphereGeometry(0.010, 10, 10), goldMat);
  catBell.position.set(0.088, 0.084, 0);

  // 4 条灵巧猫腿
  const catLegs = [
    makeLegPivot(0.042, 0.048, 0.026, 0.011, 0.009, 0.046, ceramicMat, blushMat),
    makeLegPivot(0.042, 0.048, -0.026, 0.011, 0.009, 0.046, ceramicMat, blushMat),
    makeLegPivot(-0.044, 0.048, 0.026, 0.012, 0.009, 0.046, ceramicMat, blushMat),
    makeLegPivot(-0.044, 0.048, -0.026, 0.012, 0.009, 0.046, ceramicMat, blushMat)
  ];

  // 优雅 S 形毛绒猫尾
  const catTailPivot = new THREE.Group();
  catTailPivot.position.set(-0.068, 0.078, 0);
  const catTailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-0.038, 0.035, 0),
    new THREE.Vector3(-0.052, 0.088, 0),
    new THREE.Vector3(-0.028, 0.125, 0)
  ]);
  const catTail = new THREE.Mesh(new THREE.TubeGeometry(catTailCurve, 12, 0.010, 8, false), ceramicMat);
  const catTailTip = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), ceramicMat);
  catTailTip.position.set(-0.028, 0.125, 0);
  catTailPivot.add(catTail, catTailTip);

  mCat.add(catBody, catChest, catHeadGrp, catCollar, catBell, ...catLegs, catTailPivot);
  companionModels.cat = mCat;
  companionRigs.cat = { legs: catLegs, head: catHeadGrp, tail: catTailPivot };

  // ── 1c) 🐶 暖星小狗（柴犬治愈圆润躯干 + 白毛胸围 + 4 短腿 + 豆眉亮眸 + 卷曲柴尾）──
  const mDog = new THREE.Group();
  const dogBody = new THREE.Mesh(new THREE.SphereGeometry(0.058, 16, 12), shibaMat);
  dogBody.scale.set(1.36, 0.92, 0.90);
  dogBody.position.set(0, 0.074, 0);
  const dogBelly = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 10), creamMat);
  dogBelly.scale.set(1.22, 0.72, 0.82);
  dogBelly.position.set(0.008, 0.060, 0);
  const dogChest = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 10), creamMat);
  dogChest.position.set(0.052, 0.082, 0);

  const dogHeadGrp = new THREE.Group();
  dogHeadGrp.position.set(0.078, 0.132, 0);
  const dogHead = new THREE.Mesh(new THREE.SphereGeometry(0.048, 16, 14), shibaMat);
  dogHead.scale.set(1.02, 0.96, 1.05);
  const dogMuzzle = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), creamMat);
  dogMuzzle.scale.set(1.18, 0.84, 1.04);
  dogMuzzle.position.set(0.036, -0.011, 0);
  const dogNose = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 8, 8), eyeGlossMat);
  dogNose.position.set(0.062, -0.006, 0);
  addExpressiveEyes(dogHeadGrp, 0.037, 0.008, 0.020, 0.0075, eyeGlossMat);

  // 柴犬标志性白豆眉 + 双色竖耳
  for (const sgn of [1, -1]) {
    const brow = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 6, 6), creamMat);
    brow.position.set(0.036, 0.022, sgn * 0.016);
    const earO = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.038, 5), shibaMat);
    earO.position.set(-0.005, 0.046, sgn * 0.028);
    earO.rotation.x = sgn * 0.25;
    earO.rotation.z = -0.14;
    const earI = new THREE.Mesh(new THREE.ConeGeometry(0.010, 0.024, 5), creamMat);
    earI.position.set(0.002, 0.044, sgn * 0.028);
    earI.rotation.x = sgn * 0.25;
    dogHeadGrp.add(brow, earO, earI);
  }
  dogHeadGrp.add(dogHead, dogMuzzle, dogNose);

  const dogCollar = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.0065, 8, 16), vermilionMat);
  dogCollar.rotation.y = Math.PI / 2;
  dogCollar.rotation.x = 0.42;
  dogCollar.position.set(0.062, 0.102, 0);
  const dogTag = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.004, 10), goldMat);
  dogTag.rotation.z = Math.PI / 2;
  dogTag.position.set(0.095, 0.088, 0);

  const dogLegs = [
    makeLegPivot(0.044, 0.048, 0.028, 0.013, 0.011, 0.046, shibaMat, creamMat),
    makeLegPivot(0.044, 0.048, -0.028, 0.013, 0.011, 0.046, shibaMat, creamMat),
    makeLegPivot(-0.046, 0.048, 0.028, 0.014, 0.011, 0.046, shibaMat, creamMat),
    makeLegPivot(-0.046, 0.048, -0.028, 0.014, 0.011, 0.046, shibaMat, creamMat)
  ];

  // 卷曲蓬松柴犬尾巴
  const dogTailPivot = new THREE.Group();
  dogTailPivot.position.set(-0.072, 0.088, 0);
  const dogTailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-0.028, 0.036, 0),
    new THREE.Vector3(-0.008, 0.068, 0),
    new THREE.Vector3(0.016, 0.054, 0)
  ]);
  const dogTail = new THREE.Mesh(new THREE.TubeGeometry(dogTailCurve, 12, 0.013, 8, false), shibaMat);
  const dogTailFluff = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), creamMat);
  dogTailFluff.position.set(0.016, 0.054, 0);
  dogTailPivot.add(dogTail, dogTailFluff);

  mDog.add(dogBody, dogBelly, dogChest, dogHeadGrp, dogCollar, dogTag, ...dogLegs, dogTailPivot);
  companionModels.dog = mDog;
  companionRigs.dog = { legs: dogLegs, head: dogHeadGrp, tail: dogTailPivot };

  // ── 1d) 🐼 竹影熊猫（圆滚黑白体态 + 经典黑眼圈星眸 + 4 粗短黑爪 + 带叶青竹枝）──
  const mPanda = new THREE.Group();
  const pBody = new THREE.Mesh(new THREE.SphereGeometry(0.074, 16, 14), ceramicMat);
  pBody.scale.set(0.95, 1.04, 0.96);
  pBody.position.set(0, 0.088, 0);
  const pBand = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.020, 10, 20), darkMat);
  pBand.rotation.x = Math.PI / 2;
  pBand.position.set(0, 0.125, 0);

  const pHeadGrp = new THREE.Group();
  pHeadGrp.position.set(0.012, 0.184, 0);
  const pHead = new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 14), ceramicMat);
  pHead.scale.set(0.95, 0.92, 1.08);
  const pNose = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 8), eyeGlossMat);
  pNose.scale.set(0.8, 0.7, 1.3);
  pNose.position.set(0.053, -0.008, 0);

  for (const sgn of [1, -1]) {
    const pEar = new THREE.Mesh(new THREE.SphereGeometry(0.019, 10, 10), darkMat);
    pEar.position.set(-0.006, 0.044, sgn * 0.042);
    // 标志性斜椭圆黑眼圈
    const patch = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 10), darkMat);
    patch.scale.set(0.55, 0.85, 1.15);
    patch.position.set(0.044, 0.006, sgn * 0.024);
    patch.rotation.x = sgn * -0.25;
    pHeadGrp.add(pEar, patch);
  }
  addExpressiveEyes(pHeadGrp, 0.052, 0.007, 0.024, 0.0062, eyeGlossMat);
  pHeadGrp.add(pHead, pNose);

  // 熊猫四足（严格 4 条粗短呆萌黑腿随步伐交替摆动，无多余双臂；青竹优雅衔于嘴侧）
  const pLegs = [
    makeLegPivot(0.032, 0.048, 0.036, 0.019, 0.017, 0.048, darkMat, darkMat),
    makeLegPivot(0.032, 0.048, -0.036, 0.019, 0.017, 0.048, darkMat, darkMat),
    makeLegPivot(-0.032, 0.048, 0.036, 0.020, 0.017, 0.048, darkMat, darkMat),
    makeLegPivot(-0.032, 0.048, -0.036, 0.020, 0.017, 0.048, darkMat, darkMat)
  ];
  const pTail = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), darkMat);
  pTail.position.set(-0.072, 0.074, 0);

  // 嘴角衔着一根嫩绿带叶青竹枝（挂在头部组，随头部轻晃）
  const bambooGrp = new THREE.Group();
  bambooGrp.position.set(0.056, -0.012, 0.018);
  bambooGrp.rotation.set(0.18, 0.25, -1.24);
  const bStem = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0055, 0.11, 6), bambooMat);
  bambooGrp.add(bStem);
  for (let i = 0; i < 2; i++) {
    const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.030, 4), bambooMat);
    leaf.scale.set(0.35, 1, 1);
    leaf.position.set(0.010 * (i % 2 ? 1 : -1), 0.028 + i * 0.020, 0.006);
    leaf.rotation.z = i % 2 ? -0.85 : 0.85;
    bambooGrp.add(leaf);
  }
  pHeadGrp.add(bambooGrp);

  mPanda.add(pBody, pBand, pHeadGrp, ...pLegs, pTail);
  companionModels.panda = mPanda;
  companionRigs.panda = { legs: pLegs, head: pHeadGrp, bamboo: bambooGrp };

  // ── 1e) 🦌 雾灵白鹿（修长灵躯 + 4 纤细长腿暗金蹄 + 优美鹅颈 + 分叉琉璃仙鹿角）──
  const mDeer = new THREE.Group();
  const deerBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.095, 8, 14), ceramicMat);
  deerBody.rotation.z = Math.PI / 2;
  deerBody.position.set(0, 0.135, 0);
  const deerChest = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 10), creamMat);
  deerChest.position.set(0.056, 0.145, 0);

  const deerNeckCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.056, 0.148, 0),
    new THREE.Vector3(0.072, 0.198, 0),
    new THREE.Vector3(0.084, 0.242, 0)
  ]);
  const deerNeck = new THREE.Mesh(new THREE.TubeGeometry(deerNeckCurve, 10, 0.018, 10, false), ceramicMat);

  const deerHeadGrp = new THREE.Group();
  deerHeadGrp.position.set(0.088, 0.252, 0);
  const deerSkull = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), ceramicMat);
  const deerSnout = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.020, 0.048, 10), ceramicMat);
  deerSnout.rotation.z = -Math.PI / 2;
  deerSnout.position.set(0.028, -0.006, 0);
  const deerNose = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 8), darkMat);
  deerNose.position.set(0.053, -0.006, 0);
  addExpressiveEyes(deerHeadGrp, 0.016, 0.006, 0.018, 0.0056, eyeGlossMat);

  // 灵动鹿耳 + 双分支晶莹琉璃仙鹿角
  for (const sgn of [1, -1]) {
    const dEar = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.038, 6), ceramicMat);
    dEar.position.set(-0.012, 0.022, sgn * 0.024);
    dEar.rotation.x = sgn * 0.52;
    dEar.rotation.z = 0.28;
    deerHeadGrp.add(dEar);

    const beamCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 0.022, sgn * 0.012),
      new THREE.Vector3(-0.010, 0.064, sgn * 0.032),
      new THREE.Vector3(-0.024, 0.106, sgn * 0.048)
    ]);
    const beam = new THREE.Mesh(new THREE.TubeGeometry(beamCurve, 8, 0.0042, 6, false), antlerMat);
    const tine1 = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0036, 0.038, 5), antlerMat);
    tine1.position.set(0.004, 0.068, sgn * 0.032);
    tine1.rotation.set(sgn * 0.22, 0, -0.58);
    const tine2 = new THREE.Mesh(new THREE.CylinderGeometry(0.0020, 0.0032, 0.034, 5), antlerMat);
    tine2.position.set(-0.010, 0.098, sgn * 0.054);
    tine2.rotation.set(sgn * 0.35, 0, -0.35);
    const tipStar = new THREE.Mesh(new THREE.OctahedronGeometry(0.008, 0), goldBasic);
    tipStar.position.set(-0.024, 0.112, sgn * 0.050);
    deerHeadGrp.add(beam, tine1, tine2, tipStar);
  }
  deerHeadGrp.add(deerSkull, deerSnout, deerNose);

  // 4 条优雅细长鹿腿 + 暗金小蹄
  const deerLegs = [
    makeLegPivot(0.050, 0.112, 0.024, 0.011, 0.0068, 0.110, ceramicMat, goldMat),
    makeLegPivot(0.050, 0.112, -0.024, 0.011, 0.0068, 0.110, ceramicMat, goldMat),
    makeLegPivot(-0.052, 0.112, 0.024, 0.012, 0.0068, 0.110, ceramicMat, goldMat),
    makeLegPivot(-0.052, 0.112, -0.024, 0.012, 0.0068, 0.110, ceramicMat, goldMat)
  ];
  const deerTail = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.036, 8), ceramicMat);
  deerTail.position.set(-0.088, 0.148, 0);
  deerTail.rotation.z = 0.65;

  mDeer.add(deerBody, deerChest, deerNeck, deerHeadGrp, ...deerLegs, deerTail);
  companionModels.deer = mDeer;
  companionRigs.deer = { legs: deerLegs, head: deerHeadGrp };

  Object.values(companionModels).forEach((m) => {
    m.scale.setScalar(1.16);
    companionGroup.add(m);
  });

  // 专注呼吸同频光环
  const breathRingMat = new THREE.MeshBasicMaterial({
    color: 0xf6d58e, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
  });
  const breathRing = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.178, 36), breathRingMat);
  breathRing.rotation.x = -Math.PI / 2;
  breathRing.position.y = 0.018;

  const companionHit = new THREE.Mesh(
    new THREE.SphereGeometry(0.36, 10, 10),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  companionHit.position.y = 0.16;
  companionHit.userData = { microType: 'companion' };
  interactTargets.push(companionHit);

  // 星绸微缩滑翔翼（悬崖跳落滑翔时自动展开，着陆收回）
  const gliderGroup = new THREE.Group();
  const gliderMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.48,
    roughness: 0.35,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide
  });
  const gliderLeft = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.24, 3), gliderMat);
  gliderLeft.rotation.set(Math.PI / 2, 0, Math.PI / 2 - 0.18);
  gliderLeft.scale.set(0.28, 1.0, 1.0);
  gliderLeft.position.set(-0.02, 0.31, 0.11);
  const gliderRight = gliderLeft.clone();
  gliderRight.rotation.z = -(Math.PI / 2 - 0.18);
  gliderRight.position.z = -0.11;
  const gliderBar = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.24, 5), goldMat);
  gliderBar.rotation.x = Math.PI / 2;
  gliderBar.position.set(0, 0.28, 0);
  gliderGroup.add(gliderLeft, gliderRight, gliderBar);
  gliderGroup.visible = false;

  companionGroup.add(breathRing, companionHit, gliderGroup);
  group.add(companionGroup);

  let activeCompanion = COMPANION_LIST.some((c) => c.id === initialCompanion) ? initialCompanion : 'traveler';
  const companion3ASlots = {};
  let boundAssetVault = null;
  let boundPlanetId = '';
  const inFlight3ALoads = new Set();

  function _syncCompanionVisibility() {
    for (const [key, model] of Object.entries(companionModels)) {
      const has3A = Boolean(companion3ASlots[key]);
      model.visible = key === activeCompanion && !has3A;
    }
    for (const [key, slot] of Object.entries(companion3ASlots)) {
      if (slot?.holder) slot.holder.visible = key === activeCompanion;
    }
  }

  function mountCompanion3AModel(id, gltfOrScene) {
    const srcScene = gltfOrScene?.scene || gltfOrScene;
    const animations = Array.isArray(gltfOrScene?.animations) ? gltfOrScene.animations : [];
    if (!id || !srcScene || !companionModels[id]) return false;
    if (companion3ASlots[id]) {
      companion3ASlots[id].mixer?.stopAllAction?.();
      if (companion3ASlots[id].holder) companionGroup.remove(companion3ASlots[id].holder);
    }
    const holder = new THREE.Group();
    holder.name = `Companion3A_${id}`;
    // 必须使用 SkeletonUtils.clone 才能正确重绑 SkinnedMesh 骨骼层级
    const clone = cloneSkinned(srcScene);
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const targetH = id === 'deer' ? 0.27 : (id === 'traveler' ? 0.26 : (id === 'panda' ? 0.23 : 0.21));
    const sc = targetH / Math.max(0.01, size.y);
    clone.scale.multiplyScalar(sc);
    clone.position.set(-center.x * sc, -box.min.y * sc, -center.z * sc);

    let hasSkeleton = false;
    clone.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        if (o.isSkinnedMesh) {
          o.frustumCulled = false;
          hasSkeleton = true;
        }
      }
    });
    holder.add(clone);

    // 绑定 THREE.AnimationMixer 驱动真实骨骼 idle / walk 循环动画
    let mixer = null;
    const actions = {};
    let activeClip = null;
    if (animations.length > 0) {
      mixer = new THREE.AnimationMixer(clone);
      const walkClip = animations.find((c) => /walk/i.test(c.name)) || animations[0];
      const idleClip = animations.find((c) => /idle/i.test(c.name)) || animations[0];
      if (idleClip) {
        actions.idle = mixer.clipAction(idleClip);
        actions.idle.setLoop(THREE.LoopRepeat, Infinity);
      }
      if (walkClip) {
        actions.walk = mixer.clipAction(walkClip);
        actions.walk.setLoop(THREE.LoopRepeat, Infinity);
      }
      const startKey = actions.walk ? 'walk' : 'idle';
      if (actions[startKey]) {
        actions[startKey].reset().play();
        activeClip = startKey;
      }
    }

    // 旅人 3A 模型附加随身提灯暖光点光源 + 柔和光晕，保留夜间山径诗意照明
    let lanternAura3A = null;
    if (id === 'traveler') {
      const warmLight = new THREE.PointLight(0xffd27a, 0.55, 1.35, 2.0);
      warmLight.position.set(0.08, 0.14, 0.05);
      lanternAura3A = new THREE.Sprite(new THREE.SpriteMaterial({
        map: particleTex,
        color: 0xffd27a,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      }));
      lanternAura3A.scale.setScalar(0.18);
      lanternAura3A.position.set(0.08, 0.14, 0.05);
      holder.add(warmLight, lanternAura3A);
    }
    companionGroup.add(holder);
    companion3ASlots[id] = {
      holder,
      clone,
      mixer,
      actions,
      activeClip,
      hasSkeleton,
      lanternAura3A,
      clipNames: animations.map((c) => c.name)
    };
    _syncCompanionVisibility();
    return true;
  }

  function _tryLoadActive3ACompanion(id) {
    const ref = COMPANION_3A_ASSET_REFS[id];
    if (!ref || !boundAssetVault || companion3ASlots[id] || inFlight3ALoads.has(ref)) return;
    const cached = boundAssetVault.getCached?.(ref);
    if (cached?.scene) {
      mountCompanion3AModel(id, cached);
      return;
    }
    inFlight3ALoads.add(ref);
    boundAssetVault.load(ref, { planetId: boundPlanetId, parse: true }).then((gltf) => {
      if (gltf?.scene) mountCompanion3AModel(id, gltf);
    }).catch(() => {}).finally(() => {
      inFlight3ALoads.delete(ref);
    });
  }

  function setAssetVault(assetVault, planetId = '') {
    boundAssetVault = assetVault || null;
    boundPlanetId = planetId || '';
    _tryLoadActive3ACompanion(activeCompanion);
  }

  function setCompanion(id) {
    activeCompanion = COMPANION_LIST.some((c) => c.id === id) ? id : 'traveler';
    _syncCompanionVisibility();
    _tryLoadActive3ACompanion(activeCompanion);
  }
  setCompanion(activeCompanion);

  const companionState = {
    angle: 0.65,
    radius: 0.92,
    edgeId: null,
    u: 0.14,
    walkDir: 1,
    yaw: 0,
    pauseTimer: 0,
    pauseKind: null,
    pausedMidBridge: false,
    waveTimer: 0,
    glowBoost: 0
  };
  let activeTrail = null;
  let antScatterPos = null;

  // 2) 搬星尘的微光蚁队（14 只沿山腰环形小径行进，点击绕行）
  const ants = [];
  const antTrailR = 1.18;
  const antBodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45 });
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
    const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.010, 6, 6), antBodyMat);
    const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 6, 6), antBodyMat);
    b2.position.x = 0.014;
    const b3 = new THREE.Mesh(new THREE.SphereGeometry(0.0115, 6, 6), antBodyMat);
    b3.position.x = -0.014;
    ag.add(b1, b2, b3);
    if (i % 2 === 0) {
      const nugget = new THREE.Mesh(new THREE.OctahedronGeometry(0.012, 0), dustNuggetMat);
      nugget.position.set(0.003, 0.017, 0);
      ag.add(nugget);
    }
    group.add(ag);
    ants.push({
      mesh: ag,
      angle: (i / 14) * Math.PI * 2,
      edgeId: null,
      u: (i / 14) * 0.86 + 0.07,
      walkDir: i % 2 === 0 ? 1 : -1,
      speed: 0.09 + (i % 3) * 0.012,
      radialOffset: (i % 3 - 1) * 0.03,
      sideSign: i % 2 === 0 ? 1 : -1,
      scatter: 0
    });
  }
  let antScatterAngle = null;
  let antScatterTtl = 0;

  // 3) 精致微光野花与灵芽（替代旧版生硬绿色圆锥刺）
  const sproutMeshes = [];
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x2f7d57, roughness: 0.8 });
  const budMatA = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const budMatB = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
  for (let i = 0; i < 16; i++) {
    const a = rand() * Math.PI * 2;
    const r = 0.56 + rand() * 0.78;
    const h = 0.055 + rand() * 0.042;
    const sg = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.004, h, 5), stemMat);
    stem.position.y = h * 0.5;
    const bud = new THREE.Mesh(new THREE.SphereGeometry(0.009, 7, 7), i % 2 === 0 ? budMatA : budMatB);
    bud.position.y = h + 0.004;
    sg.add(stem, bud);
    sg.position.set(Math.cos(a) * r, slopeY(r, a), Math.sin(a) * r);
    group.add(sg);
    sproutMeshes.push({ mesh: sg, r, a, phase: rand() * Math.PI * 2 });
  }

  // 4) 雨后夜光双生蘑菇簇（6 簇，大小双菇 + 斑点伞盖 + 幽蓝微光）
  const mushrooms = [];
  const mushCapMat = new THREE.MeshStandardMaterial({
    color: 0x99f6e4,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.75,
    roughness: 0.35,
    transparent: true,
    opacity: 0.92
  });
  const mushStemMat = new THREE.MeshStandardMaterial({ color: 0xe2eefc, roughness: 0.65 });
  for (let i = 0; i < 6; i++) {
    const a = 0.4 + i * 1.02;
    const r = 0.78 + (i % 2) * 0.26;
    const mg = new THREE.Group();

    const mainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.006, 0.028, 0.003),
      new THREE.Vector3(0.002, 0.056, 0)
    ]);
    const stem = new THREE.Mesh(new THREE.TubeGeometry(mainCurve, 6, 0.0072, 6, false), mushStemMat);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.033, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), mushCapMat);
    cap.position.set(0.002, 0.052, 0);
    // 伴生小菇
    const babyStem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.005, 0.032, 5), mushStemMat);
    babyStem.position.set(0.024, 0.015, 0.012);
    babyStem.rotation.z = -0.25;
    const babyCap = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), mushCapMat);
    babyCap.position.set(0.028, 0.030, 0.012);

    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: particleTex, color: 0x7be3f6, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    glow.scale.setScalar(0.18);
    glow.position.y = 0.062;
    mg.add(stem, cap, babyStem, babyCap, glow);
    mg.position.set(Math.cos(a) * r, slopeY(r, a), Math.sin(a) * r);
    group.add(mg);
    mushrooms.push({ group: mg, glow, r, a, baseScale: 0.78 + (i % 3) * 0.2 });
  }
  let mushroomGrowth = 0.42;

  // 5) 呼吸泪滴露珠（4 颗 Lathe 晶莹水滴）
  const dewdrops = [];
  const dewPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.016, 0.006),
    new THREE.Vector2(0.022, 0.020),
    new THREE.Vector2(0.016, 0.036),
    new THREE.Vector2(0.006, 0.050),
    new THREE.Vector2(0.0, 0.058)
  ];
  const dewGeo = new THREE.LatheGeometry(dewPts, 12);
  dewGeo.center();
  const dewMat = new THREE.MeshStandardMaterial({
    color: 0xe0f7ff,
    emissive: 0x7be3f6,
    emissiveIntensity: 0.48,
    roughness: 0.08,
    metalness: 0.15,
    transparent: true,
    opacity: 0.88
  });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.55 + 0.3;
    const r = 0.7 + (i % 2) * 0.32;
    const dg = new THREE.Group();
    const drop = new THREE.Mesh(dewGeo, dewMat);
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({
      map: particleTex, color: 0x7be3f6, transparent: true, opacity: 0.52, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    aura.scale.setScalar(0.17);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData = { microType: 'dewdrop', dewIndex: i };
    interactTargets.push(hit);
    dg.add(drop, aura, hit);
    const baseY = slopeY(r, a) + 0.12;
    dg.position.set(Math.cos(a) * r, baseY, Math.sin(a) * r);
    group.add(dg);
    dewdrops.push({ group: dg, r, a, baseY, phase: i * 1.3 });
  }

  // 6) 凤尾星尘蝶（3 只弧形蝶翼剪影）
  const butterflies = [];
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.bezierCurveTo(0.018, 0.028, 0.048, 0.026, 0.044, 0.004);
  wingShape.bezierCurveTo(0.040, -0.006, 0.022, -0.006, 0.032, -0.022);
  wingShape.bezierCurveTo(0.020, -0.032, 0.006, -0.018, 0, -0.008);
  wingShape.closePath();
  const rightWingGeo = new THREE.ShapeGeometry(wingShape);
  const leftWingGeo = rightWingGeo.clone();
  leftWingGeo.scale(-1, 1, 1);

  for (let i = 0; i < 3; i++) {
    const bg = new THREE.Group();
    const wMat = new THREE.MeshBasicMaterial({
      color: i % 2 ? 0x7be3f6 : 0xf6d58e, transparent: true, opacity: 0.85, side: THREE.DoubleSide
    });
    const leftW = new THREE.Mesh(leftWingGeo, wMat);
    const rightW = new THREE.Mesh(rightWingGeo, wMat);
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
      antScatterPos = { x: worldPoint.x, z: worldPoint.z };
      antScatterTtl = 3.0;
    } else {
      antScatterTtl = 2.2;
    }
    for (const a of ants) a.scatter = 0.08 + Math.random() * 0.06;
  }

  function lerpAngle(a, b, t) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  function pickNextEdgeAtNode(nodeId, prevEdgeId, forAnt = false) {
    const node = activeTrail?.nodes?.[nodeId];
    if (!node || !node.edges?.length) return null;
    let cands = node.edges.filter((c) => !forAnt || activeTrail.edgesById[c.edgeId]?.kind !== 'sky_bridge');
    if (!cands.length) cands = node.edges;
    const nonBack = cands.filter((c) => c.edgeId !== prevEdgeId);
    const pool = nonBack.length > 0 ? nonBack : cands;

    if (forAnt) {
      return pool[Math.floor(Math.random() * pool.length)];
    }

    // 5 位伴侣各自性格权重，岔路口随机选择不同路线
    const weights = pool.map((c) => {
      const e = activeTrail.edgesById[c.edgeId];
      let w = 1.0;
      if (!e) return w;
      const isSkyPath = e.kind === 'sky_bridge' || c.edgeId === 'e_climb_A' || c.edgeId === 'e_climb_B';
      const isGrove = c.edgeId === 'e_grove_spur';
      if (activeCompanion === 'traveler' || activeCompanion === 'deer') {
        if (isSkyPath) w *= 2.3;
        if (e.kind === 'brook_arch') w *= 1.3;
      } else if (activeCompanion === 'cat') {
        if (isGrove || c.otherId === 'pavilion') w *= 2.1;
        if (isSkyPath) w *= 0.8;
      } else if (activeCompanion === 'panda') {
        if (isGrove || e.kind === 'brook_arch' || c.otherId === 'pavilion') w *= 1.9;
        if (isSkyPath) w *= 0.55;
      } else if (activeCompanion === 'dog') {
        if (isSkyPath || e.kind === 'brook_arch') w *= 1.7;
      }
      return w;
    });
    const sumW = weights.reduce((acc, v) => acc + v, 0);
    let r = Math.random() * sumW;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  let lastUpdateTime = null;
  function update({ time, dir, mountainVis, effectiveWeather, soundscapePreset, seasonHex, focusActive, breathMain, isHome, externalPose = null }) {
    const vis = isHome ? mountainVis : 0;
    group.visible = vis > 0.04;
    if (!group.visible) return;

    const dt = lastUpdateTime === null ? 0.016 : Math.min(0.05, Math.max(0.001, time - lastUpdateTime));
    lastUpdateTime = time;

    const isRain = effectiveWeather === 'rain' || soundscapePreset === 'temple_rain';
    const isHearth = soundscapePreset === 'hearth';

    if (companionState.waveTimer > 0) companionState.waveTimer = Math.max(0, companionState.waveTimer - 0.016);
    companionState.glowBoost *= 0.94;
    if (companionState.pauseTimer > 0) {
      companionState.pauseTimer = Math.max(0, companionState.pauseTimer - 0.016);
      if (companionState.pauseTimer === 0) companionState.pauseKind = null;
    }

    const useExternal = Boolean(externalPose?.active);
    const isPausedOnTrail = !useExternal && companionState.pauseTimer > 0;
    const isGliding = useExternal && Boolean(externalPose.isGliding);
    const isSitting = useExternal
      ? Boolean(externalPose.isSitting)
      : (Boolean(focusActive) || isHearth || (isPausedOnTrail && (companionState.pauseKind === 'pavilion' || companionState.pauseKind === 'grove' || activeCompanion === 'panda')));
    const isMoving = useExternal ? Boolean(externalPose.isMoving) : (!isSitting && !isPausedOnTrail);

    const greetHop = companionState.waveTimer > 0 ? Math.abs(Math.sin(time * 15)) * 0.036 : 0;
    const walkBob = isGliding
      ? Math.sin(time * 4.2) * 0.014
      : (!isMoving ? (breathMain - 0.5) * 0.010 : Math.abs(Math.sin(time * 6.0)) * 0.013 + greetHop);

    gliderGroup.visible = isGliding;
    if (isGliding) {
      gliderGroup.rotation.z = Math.sin(time * 5.2) * 0.08;
      gliderGroup.rotation.x = Math.cos(time * 3.8) * 0.06;
    }

    if (useExternal) {
      companionGroup.position.set(externalPose.x, externalPose.y + walkBob, externalPose.z);
      companionGroup.rotation.y = externalPose.yaw + (activeCompanion === 'dog' ? companionState.waveTimer * 2.2 : 0);
      companionGroup.rotation.z = isGliding ? -0.14 : 0;
    } else if (activeTrail?.isGraph && companionState.edgeId && activeTrail.edgesById[companionState.edgeId]) {
      companionGroup.rotation.z = 0;
      // 立体路网图自由漫游 AI：在每个岔路口按性格权重随机选路（360° 环山 / 双峰凌空浮桥 / 幽林支线）
      let edge = activeTrail.edgesById[companionState.edgeId];
      const baseUnitsPerSec = activeCompanion === 'dog' ? 0.16 : (activeCompanion === 'cat' ? 0.088 : 0.112);
      const duPerFrame = (baseUnitsPerSec / Math.max(0.28, edge.totalLen)) * 0.016;
      const effDir = companionState.walkDir * (dir >= 0 ? 1 : -1);

      if (isMoving) {
        const prevU = companionState.u;
        companionState.u += duPerFrame * effDir;

        // 走至木拱桥或双峰悬索浮桥正中央时，驻足片刻俯瞰溪谷/云海
        if ((edge.kind === 'brook_arch' || edge.kind === 'sky_bridge') && !companionState.pausedMidBridge) {
          if ((prevU - 0.5) * (companionState.u - 0.5) <= 0) {
            companionState.u = 0.5;
            companionState.pausedMidBridge = true;
            companionState.pauseKind = edge.kind;
            companionState.pauseTimer = edge.kind === 'sky_bridge' ? (3.6 + Math.random() * 2.4) : (2.8 + Math.random() * 2.0);
          }
        }

        // 抵达路段端点节点 → 触发地标小憩并在岔路口随机切换下一条路！
        if (companionState.u >= 1 || companionState.u <= 0) {
          const arrivedNodeId = companionState.u >= 1 ? edge.toId : edge.fromId;
          const arrivedNode = activeTrail.nodes[arrivedNodeId];
          const prevEdgeId = edge.id;
          const nextChoice = pickNextEdgeAtNode(arrivedNodeId, prevEdgeId, false);
          if (nextChoice) {
            companionState.edgeId = nextChoice.edgeId;
            companionState.walkDir = nextChoice.dir;
            companionState.u = nextChoice.dir > 0 ? 0.01 : 0.99;
            companionState.pausedMidBridge = false;
            edge = activeTrail.edgesById[companionState.edgeId];
          } else {
            companionState.u = Math.max(0.01, Math.min(0.99, companionState.u));
            companionState.walkDir *= -1;
          }
          const pauseMul = (activeCompanion === 'cat' || activeCompanion === 'panda') ? 1.25 : (activeCompanion === 'dog' ? 0.72 : 1.0);
          if (arrivedNode?.pause && arrivedNode.pause[1] > 0) {
            companionState.pauseKind = arrivedNode.kind;
            companionState.pauseTimer = (arrivedNode.pause[0] + Math.random() * (arrivedNode.pause[1] - arrivedNode.pause[0])) * pauseMul;
          }
        }
      }

      const pt = edge.sampleAt(companionState.u);
      const skySway = edge.kind === 'sky_bridge' ? Math.sin(time * 2.6) * 0.006 : 0;
      companionGroup.position.set(pt.x, pt.y + walkBob + skySway, pt.z);

      let targetYaw;
      if (isPausedOnTrail && (companionState.pauseKind === 'brook_arch' || companionState.pauseKind === 'sky_bridge')) {
        targetYaw = Math.atan2(pt.tx, pt.tz);
      } else if (isPausedOnTrail && (companionState.pauseKind === 'overlook' || companionState.pauseKind === 'backpass' || companionState.pauseKind === 'grove')) {
        targetYaw = Math.atan2(-pt.z, pt.x);
      } else {
        const fwdDir = companionState.walkDir * (dir >= 0 ? 1 : -1);
        targetYaw = Math.atan2(-(pt.tz * fwdDir), pt.tx * fwdDir);
      }
      companionState.yaw = lerpAngle(companionState.yaw, targetYaw, 0.09);
      companionGroup.rotation.y = companionState.yaw + (activeCompanion === 'dog' ? companionState.waveTimer * 2.2 : 0);
    } else {
      const walkSpeed = activeCompanion === 'dog' ? 0.0040 : (activeCompanion === 'cat' ? 0.0017 : 0.0022);
      if (isMoving) companionState.angle += walkSpeed * dir;
      const ta = companionState.angle;
      const tr = companionState.radius;
      companionGroup.position.set(Math.cos(ta) * tr, slopeY(tr, ta) + walkBob, Math.sin(ta) * tr);
      companionGroup.rotation.y = -ta + (dir > 0 ? 0 : Math.PI) + (activeCompanion === 'dog' ? companionState.waveTimer * 2.2 : 0);
    }

    // 四肢步态与神态微动
    const rig = companionRigs[activeCompanion];
    if (rig?.legs) {
      const strideAmp = !isMoving ? 0.03 : (activeCompanion === 'deer' ? 0.34 : 0.42);
      const strideFreq = activeCompanion === 'dog' ? 9.5 : 6.0;
      rig.legs.forEach((leg, li) => {
        const phase = li % 2 === 0 ? 0 : Math.PI;
        const diag = li >= 2 ? Math.PI : 0;
        leg.rotation.z = !isMoving ? (isSitting ? (li < 2 ? 0.24 : -0.24) : 0) : Math.sin(time * strideFreq + phase + diag) * strideAmp;
      });
    }
    if (rig?.head) {
      const lookAround = isPausedOnTrail ? Math.sin(time * 1.15) * 0.34 : Math.sin(time * 0.85) * 0.14;
      rig.head.rotation.z = Math.sin(time * 1.4) * 0.05 + (companionState.waveTimer > 0 ? Math.sin(time * 10) * 0.14 : 0);
      rig.head.rotation.y = lookAround;
    }

    // 各伴侣专属灵动细节
    if (activeCompanion === 'traveler') {
      umbrellaGroup.visible = isRain;
      lanternAura.scale.setScalar((0.24 + companionState.glowBoost * 0.22 + breathMain * 0.05) * vis);
      lanternAuraMat.opacity = (0.72 + companionState.glowBoost * 0.25) * vis;
      if (rig?.lanternSwing) {
        rig.lanternSwing.rotation.z = Math.sin(time * 3.4) * 0.12 + (isMoving ? 0.08 : 0);
        rig.lanternSwing.rotation.x = Math.cos(time * 2.6) * 0.08;
      }
      for (let i = 0; i < scarfNodes.length; i++) {
        scarfNodes[i].position.y = 0.168 + Math.sin(time * 4.5 - i * 0.72) * 0.011;
        scarfNodes[i].position.z = Math.cos(time * 3.8 - i * 0.65) * 0.010 * (i + 1) * 0.32;
      }
    } else if (activeCompanion === 'cat') {
      rig.tail.rotation.x = Math.sin(time * 2.8) * 0.28 + companionState.glowBoost * 0.35;
      rig.tail.rotation.z = Math.cos(time * 2.1) * 0.12;
    } else if (activeCompanion === 'dog') {
      rig.tail.rotation.x = Math.sin(time * (11 + companionState.glowBoost * 16)) * 0.42;
    } else if (activeCompanion === 'panda') {
      mPanda.rotation.x = !isMoving ? 0 : Math.sin(time * 4.2) * 0.08;
      if (rig?.bamboo) {
        rig.bamboo.rotation.z = -1.24 + Math.sin(time * 3.6) * 0.08;
      }
    } else if (activeCompanion === 'deer' && seasonHex) {
      antlerMat.color.setHex(seasonHex);
      antlerMat.emissive.setHex(seasonHex);
    }

    if (focusActive) {
      breathRing.scale.setScalar(0.85 + breathMain * 1.1);
      breathRingMat.opacity = (0.2 + breathMain * 0.4) * vis;
    } else {
      breathRingMat.opacity = 0;
    }

    // 驱动 R2 3A 骨骼手办模型的真实 AnimationMixer（walk / idle 平滑交叉淡入淡出 + 速度联动脉动）
    const active3A = companion3ASlots[activeCompanion];
    if (active3A?.holder) {
      const movingNow = !isGliding && isMoving;
      if (active3A.mixer) {
        const desiredClip = movingNow ? 'walk' : 'idle';
        const nextAct = active3A.actions[desiredClip] || active3A.actions.idle || active3A.actions.walk;
        if (nextAct && active3A.activeClip !== desiredClip) {
          const prevAct = active3A.actions[active3A.activeClip];
          nextAct.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
          if (prevAct && prevAct !== nextAct) {
            prevAct.crossFadeTo(nextAct, 0.35, false);
          }
          active3A.activeClip = desiredClip;
        }
        // 行走动画倍速随物种步频与互动律动动态调节
        if (active3A.actions.walk) {
          const baseCadence = activeCompanion === 'dog' ? 1.55 : (activeCompanion === 'cat' ? 1.32 : (activeCompanion === 'deer' ? 1.08 : 1.20));
          const hopBoost = companionState.waveTimer > 0 ? 1.35 : 1.0;
          active3A.actions.walk.timeScale = baseCadence * hopBoost;
        }
        active3A.mixer.update(dt);
      }

      // 叠加滑翔压坡 / 观星抬头 / 点击轻跃等情境姿态，不干扰骨骼自身步伐
      active3A.holder.position.y = greetHop;
      active3A.holder.rotation.z = gliderGroup.visible ? Math.sin(time * 2.2) * 0.14 : 0;
      active3A.holder.rotation.x = companionState.pauseKind === 'stargaze' ? -0.14 : (gliderGroup.visible ? 0.18 : 0);
      if (active3A.lanternAura3A) {
        active3A.lanternAura3A.scale.setScalar((0.18 + companionState.glowBoost * 0.14 + breathMain * 0.04) * vis);
        active3A.lanternAura3A.material.opacity = (0.58 + companionState.glowBoost * 0.25) * vis;
      }
    }

    if (antScatterTtl > 0) antScatterTtl = Math.max(0, antScatterTtl - 0.016);
    for (const a of ants) {
      a.scatter *= 0.94;
      if (activeTrail?.isGraph && a.edgeId && activeTrail.edgesById[a.edgeId]) {
        // 蚁队分散在多条石阶主道与岔路边沿自主巡游搬运星尘
        let ae = activeTrail.edgesById[a.edgeId];
        const antDu = (a.speed * 0.28 / Math.max(0.28, ae.totalLen)) * 0.016 * a.walkDir * (dir >= 0 ? 1 : -1);
        a.u += antDu;
        if (a.u >= 1 || a.u <= 0) {
          const nid = a.u >= 1 ? ae.toId : ae.fromId;
          const nxt = pickNextEdgeAtNode(nid, ae.id, true);
          if (nxt) {
            a.edgeId = nxt.edgeId;
            a.walkDir = nxt.dir;
            a.u = nxt.dir > 0 ? 0.02 : 0.98;
            ae = activeTrail.edgesById[a.edgeId];
          } else {
            a.u = Math.max(0.02, Math.min(0.98, a.u));
            a.walkDir *= -1;
          }
        }
        const pt = ae.sampleAt(a.u);
        const perpX = -pt.tz;
        const perpZ = pt.tx;
        const onBridge = ae.kind === 'brook_arch' || ae.kind === 'sky_bridge';
        let lat = a.sideSign * (onBridge ? 0.056 : 0.072) + a.scatter * a.sideSign;
        if (antScatterTtl > 0 && antScatterPos) {
          const dClick = Math.hypot(pt.x - antScatterPos.x, pt.z - antScatterPos.z);
          if (dClick < 0.36) lat += a.sideSign * (0.36 - dClick) * 0.26;
        }
        const ax = pt.x + perpX * lat;
        const az = pt.z + perpZ * lat;
        const ay = onBridge ? pt.y + 0.008 : (customSurfaceSampler ? customSurfaceSampler(Math.hypot(ax, az), Math.atan2(az, ax)) + 0.016 : pt.y);
        a.mesh.position.set(ax, ay, az);
        const fDir = a.walkDir * (dir >= 0 ? 1 : -1);
        a.mesh.rotation.y = Math.atan2(-(pt.tz * fDir), pt.tx * fDir);
      } else {
        a.angle += a.speed * 0.016 * dir;
        let avoidR = a.radialOffset + a.scatter;
        if (antScatterTtl > 0 && antScatterAngle !== null) {
          const diff = Math.abs(Math.atan2(Math.sin(a.angle - antScatterAngle), Math.cos(a.angle - antScatterAngle)));
          if (diff < 0.45) avoidR += (0.45 - diff) * 0.32;
        }
        const r = antTrailR + avoidR;
        a.mesh.position.set(Math.cos(a.angle) * r, slopeY(r, a.angle) + 0.016, Math.sin(a.angle) * r);
        a.mesh.rotation.y = -a.angle + Math.PI / 2;
      }
    }

    const windAmp = isRain ? 0.22 : 0.11;
    for (const s of sproutMeshes) s.mesh.rotation.z = Math.sin(time * 2.2 + s.phase) * windAmp;

    const targetMush = isRain ? 1.15 : 0.52;
    mushroomGrowth += (targetMush - mushroomGrowth) * 0.035;
    for (const m of mushrooms) {
      m.group.scale.setScalar(m.baseScale * mushroomGrowth);
      m.glow.material.opacity = (isRain ? 0.65 : 0.28) * vis;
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
    for (const s of sproutMeshes) {
      s.mesh.position.y = slopeY(s.r, s.a);
    }
    for (const m of mushrooms) {
      m.group.position.y = slopeY(m.r, m.a);
    }
    for (const d of dewdrops) {
      d.baseY = slopeY(d.r, d.a) + 0.12;
      d.group.position.y = d.baseY;
    }
  }

  function setTrail(trail) {
    activeTrail = trail || null;
    if (!activeTrail?.isGraph) return;
    const stoneEdges = activeTrail.edges.filter((e) => e.kind === 'stone_steps');
    const groundEdges = activeTrail.edges.filter((e) => e.kind !== 'sky_bridge');

    // 将微光野花芽、双生夜光蘑菇与呼吸露珠优雅分布于整座山的多条石阶小路两旁
    const placeAlongRoadside = (idx, total, latDist) => {
      const edge = stoneEdges[idx % stoneEdges.length] || activeTrail.edges[0];
      const u = 0.16 + (((idx * 37) % 100) / 100) * 0.68;
      const pt = edge.sampleAt(u);
      const sgn = idx % 2 === 0 ? 1 : -1;
      const x = pt.x + (-pt.tz) * sgn * latDist;
      const z = pt.z + pt.tx * sgn * latDist;
      const y = customSurfaceSampler ? customSurfaceSampler(Math.hypot(x, z), Math.atan2(z, x)) : pt.y;
      return { x, y, z };
    };
    sproutMeshes.forEach((s, idx) => {
      const p = placeAlongRoadside(idx, sproutMeshes.length, 0.14 + (idx % 3) * 0.045);
      s.mesh.position.set(p.x, p.y, p.z);
    });
    mushrooms.forEach((m, idx) => {
      const p = placeAlongRoadside(idx, mushrooms.length, 0.16 + (idx % 2) * 0.055);
      m.group.position.set(p.x, p.y, p.z);
    });
    dewdrops.forEach((d, idx) => {
      const p = placeAlongRoadside(idx, dewdrops.length, 0.15 + (idx % 2) * 0.05);
      d.baseY = p.y + 0.11;
      d.group.position.set(p.x, d.baseY, p.z);
    });

    // 伴侣从古亭口石阶出发，沿多路线山径随机探索（优先体验主环与双峰凌空浮桥）
    const startEdge = activeTrail.edgesById.e_pav_bA || activeTrail.edges[0];
    companionState.edgeId = startEdge.id;
    companionState.u = 0.08;
    companionState.walkDir = 1;
    companionState.pauseTimer = 0;
    companionState.pauseKind = null;
    companionState.pausedMidBridge = false;

    // 蚁队分散部署到各条地面青石道与木拱桥
    ants.forEach((a, idx) => {
      const ae = groundEdges[idx % groundEdges.length] || activeTrail.edges[0];
      a.edgeId = ae.id;
      a.u = 0.12 + ((idx * 19) % 76) / 100;
      a.walkDir = idx % 2 === 0 ? 1 : -1;
    });
  }

  return {
    group,
    interactTargets,
    setCompanion,
    setAssetVault,
    mountCompanion3AModel,
    setSurfaceSampler,
    setTrail,
    getCompanion: () => activeCompanion,
    getCompanionPosition: () => companionGroup.position.clone(),
    getCompanionAnimState: () => {
      const s = companion3ASlots[activeCompanion];
      return {
        activeCompanion,
        has3A: Boolean(s),
        hasSkeleton: Boolean(s?.hasSkeleton),
        activeClip: s?.activeClip || null,
        clipNames: s?.clipNames || []
      };
    },
    triggerCompanionGreet,
    scatterAntsAt,
    update
  };
}

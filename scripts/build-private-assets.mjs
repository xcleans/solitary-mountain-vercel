import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

// 纯 Node.js 标准 GLB 2.0 打包器（零浏览器 FileReader 依赖，将 Three.js PBR Group 精准导出为合法 binary glTF 2.0）
function exportGroupToGlb(root) {
  root.updateMatrixWorld(true);
  const accessors = [];
  const bufferViews = [];
  const meshes = [];
  const nodes = [];
  const materials = [];
  const matIndexMap = new Map();
  const chunks = [];
  let byteOffset = 0;

  function align4(n) {
    return (n + 3) & ~3;
  }

  function pushBufferView(typedArray, target) {
    const pad = align4(byteOffset) - byteOffset;
    if (pad > 0) {
      chunks.push(Buffer.alloc(pad));
      byteOffset += pad;
    }
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const viewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.byteLength,
      ...(target ? { target } : {})
    });
    chunks.push(raw);
    byteOffset += raw.byteLength;
    return viewIdx;
  }

  function getMaterialIndex(mat) {
    if (matIndexMap.has(mat)) return matIndexMap.get(mat);
    const col = mat?.color ? [mat.color.r, mat.color.g, mat.color.b] : [0.85, 0.85, 0.85];
    const opacity = mat?.transparent ? Math.max(0, Math.min(1, Number(mat.opacity ?? 1))) : 1;
    const emissive = mat?.emissive ? [
      mat.emissive.r * (mat.emissiveIntensity ?? 1),
      mat.emissive.g * (mat.emissiveIntensity ?? 1),
      mat.emissive.b * (mat.emissiveIntensity ?? 1)
    ] : null;
    const gltfMat = {
      name: mat?.name || `mat_${materials.length}`,
      pbrMetallicRoughness: {
        baseColorFactor: [...col, opacity],
        metallicFactor: Number(mat?.metalness ?? 0.08),
        roughnessFactor: Number(mat?.roughness ?? 0.65)
      },
      doubleSided: mat?.side === THREE.DoubleSide
    };
    if (opacity < 0.999) gltfMat.alphaMode = 'BLEND';
    if (emissive && (emissive[0] > 0 || emissive[1] > 0 || emissive[2] > 0)) {
      gltfMat.emissiveFactor = emissive.map((v) => Math.min(1, v));
    }
    const idx = materials.length;
    materials.push(gltfMat);
    matIndexMap.set(mat, idx);
    return idx;
  }

  const rootChildren = [];
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const srcGeo = obj.geometry;
    const geo = srcGeo.index ? srcGeo.clone() : srcGeo.clone();
    geo.applyMatrix4(obj.matrixWorld);
    if (!geo.attributes.normal) geo.computeVertexNormals();

    const posAttr = geo.attributes.position;
    const posArr = new Float32Array(posAttr.array);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < posArr.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (posArr[i + k] < min[k]) min[k] = posArr[i + k];
        if (posArr[i + k] > max[k]) max[k] = posArr[i + k];
      }
    }
    const posView = pushBufferView(posArr, 34962);
    const posAcc = accessors.length;
    accessors.push({ bufferView: posView, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min, max });

    const normAttr = geo.attributes.normal;
    const normArr = new Float32Array(normAttr.array);
    const normView = pushBufferView(normArr, 34962);
    const normAcc = accessors.length;
    accessors.push({ bufferView: normView, componentType: 5126, count: normArr.length / 3, type: 'VEC3' });

    const prim = {
      attributes: { POSITION: posAcc, NORMAL: normAcc },
      material: getMaterialIndex(Array.isArray(obj.material) ? obj.material[0] : obj.material),
      mode: 4
    };

    if (geo.index) {
      const idxArr = geo.index.array.length > 65535
        ? new Uint32Array(geo.index.array)
        : new Uint16Array(geo.index.array);
      const idxView = pushBufferView(idxArr, 34963);
      const idxAcc = accessors.length;
      accessors.push({
        bufferView: idxView,
        componentType: idxArr instanceof Uint32Array ? 5125 : 5123,
        count: idxArr.length,
        type: 'SCALAR'
      });
      prim.indices = idxAcc;
    }

    const meshIdx = meshes.length;
    meshes.push({ name: obj.name || `mesh_${meshIdx}`, primitives: [prim] });
    const nodeIdx = nodes.length;
    nodes.push({ name: obj.name || `node_${nodeIdx}`, mesh: meshIdx });
    rootChildren.push(nodeIdx);
    geo.dispose();
  });

  const binPad = align4(byteOffset) - byteOffset;
  if (binPad > 0) {
    chunks.push(Buffer.alloc(binPad));
    byteOffset += binPad;
  }
  const binBuf = Buffer.concat(chunks);

  const gltf = {
    asset: { version: '2.0', generator: 'FuShan Private Asset Vault Builder v1' },
    scene: 0,
    scenes: [{ name: root.name || 'AssetRoot', nodes: rootChildren }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.byteLength }]
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = align4(jsonBuf.byteLength) - jsonBuf.byteLength;
  if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.byteLength + 8 + binBuf.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.byteLength, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]);
}

function buildPavilionZen() {
  const g = new THREE.Group();
  g.name = 'struct_pavilion_zen_v1';
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8a939e, roughness: 0.85, metalness: 0.05 });
  const lacquerMat = new THREE.MeshStandardMaterial({ color: 0x8c2d23, roughness: 0.42, metalness: 0.1 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x243447, roughness: 0.55, metalness: 0.18 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xf6d58e, roughness: 0.25, metalness: 0.82, emissive: 0xb47b2b, emissiveIntensity: 0.35 });
  const lanternMat = new THREE.MeshStandardMaterial({ color: 0xffedd5, roughness: 0.2, emissive: 0xfbbf24, emissiveIntensity: 0.95 });

  // 六角双层石台基
  const base1 = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.06, 6), stoneMat);
  base1.position.y = 0.03;
  const base2 = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.26, 0.05, 6), stoneMat);
  base2.position.y = 0.085;
  g.add(base1, base2);

  // 六根朱漆廊柱
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.017, 0.28, 8), lacquerMat);
    col.position.set(Math.cos(a) * 0.18, 0.24, Math.sin(a) * 0.18);
    g.add(col);
  }

  // 重檐黛瓦攒尖顶 + 鎏金宝顶
  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.13, 6), roofMat);
  lowerRoof.position.y = 0.42;
  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.14, 6), roofMat);
  upperRoof.position.y = 0.54;
  const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.038, 1), goldMat);
  finial.position.y = 0.63;
  const coreLantern = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), lanternMat);
  coreLantern.position.y = 0.32;
  g.add(lowerRoof, upperRoof, finial, coreLantern);
  return g;
}

function buildLanternStone() {
  const g = new THREE.Group();
  g.name = 'struct_lantern_stone_v1';
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7c8792, roughness: 0.88, metalness: 0.04 });
  const glowMat = new THREE.MeshStandardMaterial({ color: 0xfff3c4, roughness: 0.18, emissive: 0xf6c453, emissiveIntensity: 1.0 });

  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, 0.04, 6), stoneMat);
  foot.position.y = 0.02;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 0.14, 6), stoneMat);
  shaft.position.y = 0.11;
  const tray = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.045, 0.03, 6), stoneMat);
  tray.position.y = 0.19;
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.075, 6), glowMat);
  core.position.y = 0.24;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.065, 6), stoneMat);
  cap.position.y = 0.305;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), stoneMat);
  knob.position.y = 0.345;
  g.add(foot, shaft, tray, core, cap, knob);
  return g;
}

function buildTravelerCloak() {
  const g = new THREE.Group();
  g.name = 'comp_traveler_cloak_v1';
  const cloakMat = new THREE.MeshStandardMaterial({ color: 0xdce7f5, roughness: 0.55, metalness: 0.05 });
  const scarfMat = new THREE.MeshStandardMaterial({ color: 0xe6a15c, roughness: 0.5, emissive: 0x7c3f12, emissiveIntensity: 0.22 });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0x3b4d63, roughness: 0.62, metalness: 0.12 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 });

  const body = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.19, 12), cloakMat);
  body.position.y = 0.095;
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.014, 8, 16), scarfMat);
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 0.175;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.044, 14, 14), skinMat);
  head.position.y = 0.22;
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.042, 16), hatMat);
  hat.position.y = 0.258;
  g.add(body, scarf, head, hat);
  return g;
}

function buildRelicLanternJade() {
  const g = new THREE.Group();
  g.name = 'relic_lantern_jade_v1';
  const jadeMat = new THREE.MeshStandardMaterial({ color: 0x34d399, roughness: 0.22, metalness: 0.15, emissive: 0x059669, emissiveIntensity: 0.65 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xf6d58e, roughness: 0.25, metalness: 0.85 });
  const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 1), jadeMat);
  body.scale.set(0.85, 1.25, 0.85);
  body.position.y = 0.14;
  const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, 0.03, 8), goldMat);
  topCap.position.y = 0.25;
  const botCap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.035, 0.03, 8), goldMat);
  botCap.position.y = 0.03;
  g.add(body, topCap, botCap);
  return g;
}

function buildRelicCompassStar() {
  const g = new THREE.Group();
  g.name = 'relic_compass_star_v1';
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xf6d58e, roughness: 0.22, metalness: 0.88 });
  const cyanMat = new THREE.MeshStandardMaterial({ color: 0x7be3f6, roughness: 0.15, metalness: 0.2, emissive: 0x22d3ee, emissiveIntensity: 0.85 });
  const outer = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.014, 10, 28), goldMat);
  outer.position.y = 0.14;
  const inner = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.01, 8, 24), goldMat);
  inner.rotation.y = Math.PI / 2;
  inner.position.y = 0.14;
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.038, 0), cyanMat);
  core.position.y = 0.14;
  g.add(outer, inner, core);
  return g;
}

function buildRelicBellWind() {
  const g = new THREE.Group();
  g.name = 'relic_bell_wind_v1';
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xbae6fd, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.82, emissive: 0x38bdf8, emissiveIntensity: 0.4 });
  const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.5, emissive: 0xbe185d, emissiveIntensity: 0.25 });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.65), glassMat);
  dome.position.y = 0.22;
  const tag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.008), ribbonMat);
  tag.position.y = 0.08;
  g.add(dome, tag);
  return g;
}

function buildRelicStoneMoon() {
  const g = new THREE.Group();
  g.name = 'relic_stone_moon_v1';
  const moonMat = new THREE.MeshStandardMaterial({ color: 0xe0e7ff, roughness: 0.28, metalness: 0.22, emissive: 0x818cf8, emissiveIntensity: 0.55 });
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xf6d58e, roughness: 0.25, metalness: 0.8 });
  const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.085, 0), moonMat);
  stone.position.y = 0.13;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.009, 8, 28), ringMat);
  halo.rotation.x = Math.PI * 0.38;
  halo.position.y = 0.13;
  g.add(stone, halo);
  return g;
}

function buildTeahouseWood() {
  const g = new THREE.Group();
  g.name = 'struct_teahouse_wood_v1';
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7b8590, roughness: 0.88, metalness: 0.04 });
  const cedarMat = new THREE.MeshStandardMaterial({ color: 0x8b5a36, roughness: 0.72, metalness: 0.05 });
  const darkBeamMat = new THREE.MeshStandardMaterial({ color: 0x4b2f1c, roughness: 0.65, metalness: 0.06 });
  const shojiMat = new THREE.MeshStandardMaterial({ color: 0xfff3d4, roughness: 0.25, emissive: 0xf5b95b, emissiveIntensity: 0.88 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2a3b4f, roughness: 0.52, metalness: 0.16 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xf4cf7e, roughness: 0.28, metalness: 0.78 });

  // 垫高石基 + 廊台木地板
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.055, 0.34), stoneMat);
  plinth.position.y = 0.027;
  const porch = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.022, 0.38), darkBeamMat);
  porch.position.y = 0.064;
  g.add(plinth, porch);

  // 主体木屋与障子暖窗
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.21, 0.25), cedarMat);
  body.position.set(0, 0.178, -0.015);
  const frontWin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.012), shojiMat);
  frontWin.position.set(0, 0.175, 0.112);
  const sideWinL = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.11, 0.13), shojiMat);
  sideWinL.position.set(-0.162, 0.175, -0.015);
  const sideWinR = sideWinL.clone();
  sideWinR.position.x = 0.162;
  g.add(body, frontWin, sideWinL, sideWinR);

  // 四角立柱
  for (const sx of [-0.18, 0.18]) {
    for (const sz of [-0.14, 0.15]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.22, 6), darkBeamMat);
      post.position.set(sx, 0.18, sz);
      g.add(post);
    }
  }

  // 双坡飞檐黛瓦屋顶 + 屋脊鎏金饰 + 小石烟囱
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.18, 4), roofMat);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.18, 1.0, 0.96);
  roof.position.set(0, 0.365, 0);
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.024, 0.032), goldMat);
  ridge.position.set(0, 0.452, 0);
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.12, 8), stoneMat);
  chimney.position.set(-0.11, 0.41, -0.08);
  g.add(roof, ridge, chimney);
  return g;
}

function buildLighthouseStar() {
  const g = new THREE.Group();
  g.name = 'struct_lighthouse_star_v1';
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6f7c8a, roughness: 0.88, metalness: 0.05 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.56, metalness: 0.04 });
  const crimsonMat = new THREE.MeshStandardMaterial({ color: 0xb83b36, roughness: 0.48, metalness: 0.1 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x263242, roughness: 0.42, metalness: 0.55 });
  const coreMat = new THREE.MeshStandardMaterial({ color: 0xfff6cc, roughness: 0.12, emissive: 0xffc857, emissiveIntensity: 1.0 });
  const copperMat = new THREE.MeshStandardMaterial({ color: 0x3b8c80, roughness: 0.34, metalness: 0.52 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.21, 0.08, 12), rockMat);
  base.position.y = 0.04;
  const t1 = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.145, 0.22, 12), whiteMat);
  t1.position.y = 0.19;
  const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.104, 0.115, 0.10, 12), crimsonMat);
  band1.position.y = 0.35;
  const t2 = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.104, 0.18, 12), whiteMat);
  t2.position.y = 0.49;
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.11, 0.032, 14), ironMat);
  gallery.position.y = 0.595;
  const rail = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.008, 6, 18), ironMat);
  rail.rotation.x = Math.PI / 2;
  rail.position.y = 0.63;
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.11, 12), coreMat);
  lantern.position.y = 0.665;
  const cupola = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.09, 12), copperMat);
  cupola.position.y = 0.765;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.009, 0.07, 6), ironMat);
  spire.position.y = 0.835;
  g.add(base, t1, band1, t2, gallery, rail, lantern, cupola, spire);
  return g;
}

function buildWindmillMini() {
  const g = new THREE.Group();
  g.name = 'struct_windmill_mini_v1';
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8d8f8b, roughness: 0.86, metalness: 0.04 });
  const plasterMat = new THREE.MeshStandardMaterial({ color: 0xebe3d5, roughness: 0.72, metalness: 0.03 });
  const timberMat = new THREE.MeshStandardMaterial({ color: 0x6e472b, roughness: 0.7, metalness: 0.06 });
  const sailMat = new THREE.MeshStandardMaterial({ color: 0xfcf6e8, roughness: 0.62, side: THREE.DoubleSide });
  const winMat = new THREE.MeshStandardMaterial({ color: 0xffe9b5, roughness: 0.25, emissive: 0xf4b942, emissiveIntensity: 0.75 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.17, 0.11, 10), stoneMat);
  base.position.y = 0.055;
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.132, 0.32, 10), plasterMat);
  tower.position.y = 0.27;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.125, 0.11, 10), timberMat);
  cap.position.y = 0.48;
  const doorWin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.075, 0.015), winMat);
  doorWin.position.set(0, 0.21, 0.118);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.05, 8), timberMat);
  hub.rotation.x = Math.PI / 2;
  hub.position.set(0, 0.42, 0.115);

  // 四叶木框帆翼
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.24, 0.012), timberMat);
    arm.position.set(Math.cos(a) * 0.12, 0.42 + Math.sin(a) * 0.12, 0.132);
    arm.rotation.z = a - Math.PI / 2;
    const sail = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.18, 0.006), sailMat);
    sail.position.set(Math.cos(a) * 0.135 - Math.sin(a) * 0.026, 0.42 + Math.sin(a) * 0.135 + Math.cos(a) * 0.026, 0.136);
    sail.rotation.z = a - Math.PI / 2;
    g.add(arm, sail);
  }
  g.add(base, tower, cap, doorWin, hub);
  return g;
}

function buildCampfireWarm() {
  const g = new THREE.Group();
  g.name = 'struct_campfire_warm_v1';
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x6c7480, roughness: 0.9, metalness: 0.05 });
  const logMat = new THREE.MeshStandardMaterial({ color: 0x5c371f, roughness: 0.85 });
  const emberMat = new THREE.MeshStandardMaterial({ color: 0xff8c42, roughness: 0.3, emissive: 0xff5a1f, emissiveIntensity: 1.0 });
  const flameMat = new THREE.MeshStandardMaterial({ color: 0xffe484, roughness: 0.15, emissive: 0xffaa2b, emissiveIntensity: 1.0 });

  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.036 + (i % 2) * 0.008, 0), stoneMat);
    st.scale.set(1.1, 0.68, 0.95);
    st.position.set(Math.cos(a) * 0.135, 0.022, Math.sin(a) * 0.135);
    g.add(st);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI;
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.21, 7), logMat);
    log.rotation.z = Math.PI / 2 - 0.38;
    log.rotation.y = a;
    log.position.set(Math.cos(a) * 0.02, 0.045, Math.sin(a) * 0.02);
    g.add(log);
  }
  const emberBed = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.11, 0.025, 10), emberMat);
  emberBed.position.y = 0.015;
  const flameMain = new THREE.Mesh(new THREE.ConeGeometry(0.058, 0.16, 7), flameMat);
  flameMain.position.y = 0.11;
  const flameSide = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.11, 6), emberMat);
  flameSide.position.set(0.03, 0.085, -0.02);
  flameSide.rotation.z = -0.22;
  g.add(emberBed, flameMain, flameSide);
  return g;
}

function buildDockBoat() {
  const g = new THREE.Group();
  g.name = 'struct_dock_boat_v1';
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x7a5436, roughness: 0.82, metalness: 0.04 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x4f3522, roughness: 0.86 });
  const boatMat = new THREE.MeshStandardMaterial({ color: 0x9a643d, roughness: 0.68, metalness: 0.06 });
  const lanternMat = new THREE.MeshStandardMaterial({ color: 0xfff2c6, roughness: 0.2, emissive: 0xfbbf24, emissiveIntensity: 0.95 });

  // 木栈码头 + 四根桥桩 + 提灯栓柱
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.026, 0.42), pierMat);
  deck.position.set(-0.08, 0.075, 0);
  g.add(deck);
  for (const sx of [-0.18, 0.02]) {
    for (const sz of [-0.17, 0.17]) {
      const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.16, 6), postMat);
      pile.position.set(sx, 0.045, sz);
      g.add(pile);
    }
  }
  const lampPost = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.25, 6), postMat);
  lampPost.position.set(0.02, 0.19, 0.17);
  const lampOrb = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 10), lanternMat);
  lampOrb.position.set(0.055, 0.29, 0.17);
  g.add(lampPost, lampOrb);

  // 停泊木舟
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.045, 0.34, 8), boatMat);
  hull.rotation.x = Math.PI / 2;
  hull.scale.set(1.0, 1.0, 0.58);
  hull.position.set(0.15, 0.04, 0.03);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, 0.04), postMat);
  seat.position.set(0.15, 0.068, 0.03);
  g.add(hull, seat);
  return g;
}

function buildWindchimeArch() {
  const g = new THREE.Group();
  g.name = 'struct_windchime_arch_v1';
  const vermilionMat = new THREE.MeshStandardMaterial({ color: 0xb9382e, roughness: 0.48, metalness: 0.08 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x3b2a22, roughness: 0.66 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xbfe9ff, roughness: 0.12, metalness: 0.12, transparent: true, opacity: 0.85, emissive: 0x38bdf8, emissiveIntensity: 0.6 });
  const slipMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.4, emissive: 0xf59e0b, emissiveIntensity: 0.45 });

  for (const sx of [-0.17, 0.17]) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.045, 8), darkWoodMat);
    foot.position.set(sx, 0.022, 0);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.42, 8), vermilionMat);
    col.position.set(sx, 0.23, 0);
    g.add(foot, col);
  }
  const topBeam = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.032, 0.046), vermilionMat);
  topBeam.position.y = 0.43;
  const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.018, 0.058), darkWoodMat);
  topCap.position.y = 0.452;
  const tieBeam = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.022, 0.03), vermilionMat);
  tieBeam.position.y = 0.36;
  const bell = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65), glassMat);
  bell.position.y = 0.31;
  const tanzaku = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.09, 0.006), slipMat);
  tanzaku.position.y = 0.21;
  g.add(topBeam, topCap, tieBeam, bell, tanzaku);
  return g;
}

const ASSETS = [
  { key: 'structures/pavilion_zen_v1.glb', build: buildPavilionZen },
  { key: 'structures/lantern_stone_v1.glb', build: buildLanternStone },
  { key: 'structures/teahouse_wood_v1.glb', build: buildTeahouseWood },
  { key: 'structures/lighthouse_star_v1.glb', build: buildLighthouseStar },
  { key: 'structures/windmill_mini_v1.glb', build: buildWindmillMini },
  { key: 'structures/campfire_warm_v1.glb', build: buildCampfireWarm },
  { key: 'structures/dock_boat_v1.glb', build: buildDockBoat },
  { key: 'structures/windchime_arch_v1.glb', build: buildWindchimeArch },
  { key: 'companions/traveler_cloak_v1.glb', build: buildTravelerCloak },
  { key: 'relics/lantern_jade_v1.glb', build: buildRelicLanternJade },
  { key: 'relics/compass_star_v1.glb', build: buildRelicCompassStar },
  { key: 'relics/bell_wind_v1.glb', build: buildRelicBellWind },
  { key: 'relics/stone_moon_v1.glb', build: buildRelicStoneMoon }
];

const outRoot = path.resolve(process.cwd(), '.assets-build');
fs.mkdirSync(outRoot, { recursive: true });

for (const item of ASSETS) {
  const group = item.build();
  const glb = exportGroupToGlb(group);
  const fullPath = path.join(outRoot, item.key);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, glb);
  console.log(`Built ${item.key} (${glb.byteLength} bytes, magic=${glb.subarray(0, 4).toString('ascii')})`);
}

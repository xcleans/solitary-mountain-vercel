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

const ASSETS = [
  { key: 'structures/pavilion_zen_v1.glb', build: buildPavilionZen },
  { key: 'structures/lantern_stone_v1.glb', build: buildLanternStone },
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

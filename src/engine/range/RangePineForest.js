import * as THREE from 'three';
import { mulberry32 } from '../seasons.js';
import { getSharedPbrMaps } from '../naturalAAA.js';
import { fbm2D, HEX_RADIUS, hexToWorld } from './RangeHeightField.js';

// 构建单一合并后的 3A 东方苍松树干几何体（轻微弯曲树干 + 主侧枝）
function createPineTrunkGeometry() {
  const geo = new THREE.CylinderGeometry(0.011, 0.028, 0.24, 6, 3);
  geo.translate(0, 0.11, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const bend = Math.sin(y * 9.0) * 0.014;
    pos.setX(i, pos.getX(i) + bend);
  }
  geo.computeVertexNormals();
  return geo;
}

// 构建 4 层错落松针蓬冠合并几何体（东方迎客松平展层叠剪影，2 DrawCall 渲染数百棵苍松）
function createPineCanopyGeometry() {
  const layers = [
    { y: 0.17, r: 0.115, h: 0.068, ox: 0.012, oz: -0.008 },
    { y: 0.23, r: 0.095, h: 0.064, ox: -0.01, oz: 0.01 },
    { y: 0.285, r: 0.072, h: 0.056, ox: 0.006, oz: 0.004 },
    { y: 0.33, r: 0.044, h: 0.046, ox: 0.0, oz: 0.0 }
  ];

  const posArr = [];
  const normArr = [];
  const colArr = [];
  const idxArr = [];
  let baseVert = 0;

  for (let li = 0; li < layers.length; li++) {
    const l = layers[li];
    const g = new THREE.ConeGeometry(l.r, l.h, 7, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      const ang = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      // 边缘有机波浪松针簇，打破规则圆锥感
      const puff = 1.0 + Math.sin(ang * 3.0 + li * 1.9) * 0.16 + Math.cos(ang * 5.0 - li) * 0.09;
      x = x * puff + l.ox;
      z = z * puff + l.oz;
      y = y - rad * 0.18 + l.y;
      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();

    const np = g.attributes.position;
    const nn = g.attributes.normal;
    // 下层沉稳深黛松影、顶层东方苍绿，压低卡通亮绿饱和度并与 3A 崖岩/活根藤桥统一电影感
    const shade = 0.48 + li * 0.14;
    for (let i = 0; i < np.count; i++) {
      posArr.push(np.getX(i), np.getY(i), np.getZ(i));
      normArr.push(nn.getX(i), nn.getY(i), nn.getZ(i));
      colArr.push(shade * 0.76, shade * 0.94, shade * 0.84);
    }
    const gi = g.index;
    for (let i = 0; i < gi.count; i++) {
      idxArr.push(baseVert + gi.getX(i));
    }
    baseVert += np.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  merged.setIndex(idxArr);
  return merged;
}

// 跨山生态苍松林带生成器：沿已解锁群峰的山梁背风坡、马鞍垭口与原点余脉自然蔓延（仅 2 个 InstancedMesh）
export function buildRangePineForest({
  worldField,
  unlockedChunks = [],
  floatingOffset = { x: 0, z: 0 },
  pavilionSpots = [],
  isMobile = false
}) {
  if (!worldField || unlockedChunks.length <= 1) return null;

  const maps = getSharedPbrMaps(isMobile);
  const rand = mulberry32((worldField.seed * 733 + 19) >>> 0);

  const placements = [];
  const perChunkSamples = isMobile ? 36 : 72;
  const maxTrees = isMobile ? 220 : 480;

  // 在每个扩展区块 + 原点 (0,0) 余脉交界环带上采样苍松落点
  const sampleChunks = unlockedChunks.filter((c) => !(c.q === 0 && c.r === 0));

  for (const chunk of sampleChunks) {
    const center = hexToWorld(chunk.q, chunk.r);
    for (let i = 0; i < perChunkSamples; i++) {
      if (placements.length >= maxTrees) break;
      const ang = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * (HEX_RADIUS * 0.94);
      const wx = center.x + Math.cos(ang) * rad;
      const wz = center.z + Math.sin(ang) * rad;

      // 避开原点主山核心区（保留主山原生树林，仅在 r > 1.75 余脉处接续生长）
      if (Math.hypot(wx, wz) < 1.82) continue;
      // 避开外悬崖边与深渊裂谷
      if (worldField.sampleOrganicSdf(wx, wz) > -0.22) continue;
      if (worldField.isInChasm(wx, wz)) continue;

      const wy = worldField.sampleHeight(wx, wz);
      // 苍松生长海拔带：山谷以上、高海拔裸岩雪顶以下
      if (wy < 0.16 || wy > 1.62) continue;

      const n = worldField.sampleNormal(wx, wz);
      // 仅在缓坡与中坡生长，陡峭悬崖留给裸石与峭壁岩块
      if (n.y < 0.64) continue;

      // 自然聚簇林带分布：让苍松沿山梁背风坡与山坳成片聚拢，留出开阔高山草甸与裸岩山脊
      const groveNoise = fbm2D(wx * 0.58 + 2.3, wz * 0.58 - 4.1, worldField.seed + 991, 3);
      if (groveNoise < 0.44 && rand() > 0.18) continue;

      // 避开崖亭 POI 周围 0.55 范围
      let nearPoi = false;
      for (const ps of pavilionSpots) {
        if (Math.hypot(wx - ps.x, wz - ps.z) < 0.58) {
          nearPoi = true;
          break;
        }
      }
      if (nearPoi) continue;

      // 高海拔苍松略矮更苍劲，山谷与山梁鞍部更茂密高大
      const altFactor = 1.0 - Math.max(0, (wy - 1.15) * 0.42);
      const sc = (0.72 + rand() * 0.62) * Math.max(0.55, altFactor);
      placements.push({
        x: wx - floatingOffset.x,
        y: wy - 0.03, // 树根略微嵌入土层防止任何坡面悬空
        z: wz - floatingOffset.z,
        yaw: rand() * Math.PI * 2,
        tiltX: (rand() - 0.5) * 0.14 + n.z * 0.12,
        tiltZ: (rand() - 0.5) * 0.14 - n.x * 0.12,
        scale: sc,
        isShrub: rand() < 0.24
      });
    }
  }

  // 在原点 (0,0) 已解锁方向的余脉山梁上额外补种过渡苍松，让绿意从主山一路丝滑蔓延至群峰
  for (const chunk of sampleChunks) {
    const wp = hexToWorld(chunk.q, chunk.r);
    const d0 = Math.hypot(wp.x, wp.z);
    if (d0 > 5.2) continue; // 仅 Ring-1
    for (let k = 0; k < (isMobile ? 6 : 12); k++) {
      if (placements.length >= maxTrees) break;
      const t = 0.36 + rand() * 0.22;
      const perp = (rand() - 0.5) * 1.6;
      const ux = wp.x / d0;
      const uz = wp.z / d0;
      const wx = wp.x * t - uz * perp;
      const wz = wp.z * t + ux * perp;
      if (Math.hypot(wx, wz) < 1.72) continue;
      if (worldField.sampleOrganicSdf(wx, wz) > -0.18 || worldField.isInChasm(wx, wz)) continue;
      const wy = worldField.sampleHeight(wx, wz);
      const n = worldField.sampleNormal(wx, wz);
      if (wy < 0.16 || wy > 1.55 || n.y < 0.60) continue;
      placements.push({
        x: wx - floatingOffset.x,
        y: wy - 0.03,
        z: wz - floatingOffset.z,
        yaw: rand() * Math.PI * 2,
        tiltX: (rand() - 0.5) * 0.12,
        tiltZ: (rand() - 0.5) * 0.12,
        scale: 0.78 + rand() * 0.52,
        isShrub: rand() < 0.28
      });
    }
  }

  if (!placements.length) return null;

  const trunkGeo = createPineTrunkGeometry();
  const canopyGeo = createPineCanopyGeometry();

  const trunkMat = new THREE.MeshStandardMaterial({
    map: maps.barkDiff,
    normalMap: maps.barkNor,
    color: 0x5d4736,
    roughness: 0.92,
    metalness: 0.02
  });

  const canopyUniforms = {
    uLeafTint: { value: new THREE.Color(0x2c5c3c) },
    uSnowColor: { value: new THREE.Color(0xf1f6fb) },
    uSnowAmount: { value: 0.14 },
    uSnowLine: { value: 1.28 }
  };

  const canopyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.02
  });
  canopyMat.userData.pineUniforms = canopyUniforms;
  canopyMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, canopyUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPineWPos;\nvarying vec3 vPineWNorm;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 pWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
         vPineWPos = pWp.xyz;
         vPineWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uLeafTint;
         uniform vec3 uSnowColor;
         uniform float uSnowAmount;
         uniform float uSnowLine;
         varying vec3 vPineWPos;
         varying vec3 vPineWNorm;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         vec3 pTint = uLeafTint * vec3(0.84, 0.96, 0.86);
         float pUp = clamp(normalize(vPineWNorm).y, 0.0, 1.0);
         float pSnow = smoothstep(uSnowLine, uSnowLine + 0.45, vPineWPos.y) * smoothstep(0.45, 0.85, pUp) * max(uSnowAmount, 0.15);
         diffuseColor.rgb *= pTint;
         diffuseColor.rgb = mix(diffuseColor.rgb, uSnowColor, pSnow * 0.82);`
      );
  };
  canopyMat.customProgramCacheKey = () => 'fushan-range-pine-canopy-v1';

  const count = placements.length;
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, count);
  if (!isMobile) {
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;
    canopyInst.castShadow = true;
    canopyInst.receiveShadow = true;
  }

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const p = placements[i];
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.tiltX, p.yaw, p.tiltZ);
    if (p.isShrub) {
      // 贴地高山灌木/矮松丛
      dummy.scale.set(p.scale * 1.08, p.scale * 0.46, p.scale * 1.08);
    } else {
      dummy.scale.set(p.scale, p.scale * (0.92 + (i % 5) * 0.06), p.scale);
    }
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    canopyInst.setMatrixAt(i, dummy.matrix);
    // 每棵苍松独立深浅苍翠色差（贴合原点主山的古松黛绿与新梢嫩绿）
    const shade = 0.72 + ((i * 37) % 100) / 260;
    cTmp.setRGB(shade * 0.86, shade * 1.04, shade * 0.88);
    canopyInst.setColorAt(i, cTmp);
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  canopyInst.instanceMatrix.needsUpdate = true;
  if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;

  const group = new THREE.Group();
  group.name = 'RangePineForest';
  group.add(trunkInst, canopyInst);
  return { group, canopyUniforms, count };
}

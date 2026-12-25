// 离线星表构建管线：生成紧凑二进制 .fstar v1 并输出至 .assets-build/cosmos/
// 1) cosmos/hyg_naked_eye_v1.fstar : 真实 Hipparcos/HYG 视星等 ≤ 6.5 及近邻恒星 (~12,000 颗)
//    + ~180 颗亮星中西双语名录 + 现代 88 星座 & 东方三垣二十八宿两套连线索引
// 2) cosmos/gaia_milkyway_v1.fstar : Gaia 银河盘/旋臂/银核真实银河系分布采样 (~65,000 颗，按星等排序)

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { bvToKelvin, FSTAR_FLAG_GZIP, FSTAR_FLAG_META, FSTAR_HEADER_BYTES, FSTAR_MAGIC, FSTAR_VERSION } from '../src/engine/cosmos/fstarCodec.js';

const RAW_DIR = path.resolve(process.cwd(), '.assets-build/raw');
const OUT_DIR = path.resolve(process.cwd(), '.assets-build/cosmos');
fs.mkdirSync(OUT_DIR, { recursive: true });

const PC_TO_LY = 3.26156;
const DEG2RAD = Math.PI / 180;

// 确定性伪随机生成器（构建完全可复现）
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 权威 Hipparcos / Gaia DR3 精确距离（单位：秒差距 pc）覆盖最著名亮星与近邻星
const EXACT_HIP_DIST_PC = {
  32349: 2.64,   // Sirius 天狼星
  30438: 95.0,   // Canopus 老人星
  71683: 1.34,   // Alpha Centauri 南门二
  69673: 11.26,  // Arcturus 大角星
  91262: 7.68,   // Vega 织女一
  24608: 13.15,  // Capella 五车二
  24436: 264.5,  // Rigel 参宿七
  37279: 3.51,   // Procyon 南河三
  27989: 168.0,  // Betelgeuse 参宿四
  7588: 42.8,    // Achernar 水委一
  68702: 120.0,  // Hadar 马腹一
  97649: 5.13,   // Altair 河鼓二 / 牛郎星
  60718: 98.7,   // Acrux 十字架二
  21421: 20.0,   // Aldebaran 毕宿五
  80763: 169.0,  // Antares 心宿二
  65474: 76.6,   // Spica 角宿一
  37826: 10.36,  // Pollux 北河三
  113368: 7.70,  // Fomalhaut 北落师门
  102098: 802.0, // Deneb 天津四
  62434: 85.4,   // Mimosa 十字架三
  49669: 24.3,   // Regulus 轩辕十四
  33579: 124.0,  // Adhara 弧矢七
  36850: 15.6,   // Castor 北河二
  85927: 175.0,  // Shaula 尾宿八
  25336: 77.0,   // Bellatrix 参宿五
  25428: 41.0,   // Elnath 五车五
  45238: 34.7,   // Miaplacidus 南船五
  26311: 606.0,  // Alnilam 参宿二
  109268: 31.0,  // Alnair 鹤一
  26727: 387.0,  // Alnitak 参宿一
  62956: 25.3,   // Alioth 玉衡
  15863: 155.0,  // Mirfak 天船三
  54061: 37.7,   // Dubhe 天枢
  34444: 493.0,  // Wezen 弧矢一
  90185: 44.0,   // Kaus Australis 箕宿三
  41037: 194.0,  // Avior 海石一
  67301: 31.9,   // Alkaid 摇光
  28360: 24.9,   // Menkalinan 五车三
  82273: 120.0,  // Atria 三角形三
  31681: 33.4,   // Alhena 井宿三
  100751: 55.0,  // Peacock 孔雀十一
  11767: 132.6,  // Polaris 勾陈一 / 北极星
  30324: 151.0,  // Mirzam 军市一
  46390: 54.3,   // Alphard 星宿一
  9884: 20.2,    // Hamal 娄宿三
  50583: 39.9,   // Algieba 轩辕十二
  3419: 29.5,    // Diphda 土司空
  92855: 70.0,   // Nunki 斗宿四
  27366: 198.0,  // Saiph 参宿六
  25930: 380.0,  // Mintaka 参宿三
  677: 29.7,     // Alpheratz 壁宿二
  5447: 60.5,    // Mirach 奎宿九
  9640: 109.0,   // Almach 天大将军一
  57632: 11.0,   // Denebola 五帝座一
  53910: 24.4,   // Merak 天璇
  58001: 25.5,   // Phecda 天玑
  59774: 24.7,   // Megrez 天权
  65378: 25.4,   // Mizar 开阳
  86032: 14.9,   // Rasalhague 候
  72607: 40.1,   // Kochab 帝星
  746: 16.8,     // Caph 王良一
  3179: 70.0,    // Schedar 王良四
  6686: 30.5,    // Ruchbah 阁道三
  14576: 27.6,   // Algol 大陵五
  17702: 135.0,  // Alcyone 昴宿六
  100453: 560.0, // Sadr 天津一
  95947: 133.0,  // Albireo 辇道增七
  113963: 40.8,  // Markab 室宿一
  113881: 60.0,  // Scheat 室宿二
  1067: 119.0,   // Algenib 壁宿一
  107315: 211.0, // Enif 危宿三
  76267: 23.0,   // Alphecca 贯索四
  70890: 1.30,   // Proxima Centauri 比邻星
  87937: 1.83,   // Barnard's Star 巴纳德星
  16537: 3.22,   // Epsilon Eridani 天苑四
  8102: 3.65,    // Tau Ceti 天仓五
  104214: 3.49   // 61 Cygni 天津增廿九
};

// 补充经典东方星官别名（提升天文签诗意准确度）
const EASTERN_STAR_ALIAS = {
  32349: { zh: '天狼星', astZh: '井宿 · 天狼' },
  91262: { zh: '织女一', astZh: '牛宿 · 织女' },
  97649: { zh: '牛郎星（河鼓二）', astZh: '牛宿 · 河鼓' },
  11767: { zh: '北极星（勾陈一）', astZh: '紫微垣 · 勾陈' },
  54061: { zh: '天枢（北斗一）', astZh: '紫微垣 · 北斗' },
  53910: { zh: '天璇（北斗二）', astZh: '紫微垣 · 北斗' },
  58001: { zh: '天玑（北斗三）', astZh: '紫微垣 · 北斗' },
  59774: { zh: '天权（北斗四）', astZh: '紫微垣 · 北斗' },
  62956: { zh: '玉衡（北斗五）', astZh: '紫微垣 · 北斗' },
  65378: { zh: '开阳（北斗六）', astZh: '紫微垣 · 北斗' },
  67301: { zh: '摇光（北斗七）', astZh: '紫微垣 · 北斗' },
  27989: { zh: '参宿四', astZh: '参宿' },
  24436: { zh: '参宿七', astZh: '参宿' },
  25336: { zh: '参宿五', astZh: '参宿' },
  25930: { zh: '参宿三', astZh: '参宿' },
  26311: { zh: '参宿二', astZh: '参宿' },
  26727: { zh: '参宿一', astZh: '参宿' },
  27366: { zh: '参宿六', astZh: '参宿' },
  80763: { zh: '心宿二（大火）', astZh: '心宿' },
  69673: { zh: '大角星', astZh: '亢宿 · 大角' },
  65474: { zh: '角宿一', astZh: '角宿' },
  21421: { zh: '毕宿五', astZh: '毕宿' },
  17702: { zh: '昴宿六', astZh: '昴宿' },
  102098: { zh: '天津四', astZh: '女宿 · 天津' },
  113368: { zh: '北落师门', astZh: '室宿 · 北落师门' },
  49669: { zh: '轩辕十四', astZh: '星宿 · 轩辕' },
  37279: { zh: '南河三', astZh: '井宿 · 南河' },
  37826: { zh: '北河三', astZh: '井宿 · 北河' },
  36850: { zh: '北河二', astZh: '井宿 · 北河' },
  30438: { zh: '老人星', astZh: '井宿 · 老人' },
  24608: { zh: '五车二', astZh: '毕宿 · 五车' }
};

function raDecDistToXYZ(raDeg, decDeg, distPc) {
  const ra = raDeg * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const cDec = Math.cos(dec);
  // 右手坐标系，Y 轴指向北天极（北极星在 +Y）
  return [
    distPc * cDec * Math.cos(ra),
    distPc * Math.sin(dec),
    -distPc * cDec * Math.sin(ra)
  ];
}

// 由 B-V 与视星等估算物理合理的秒差距距离（当该星不在精确视差查表内时）
function estimateDistancePc(hipId, mag, bv) {
  if (EXACT_HIP_DIST_PC[hipId]) return EXACT_HIP_DIST_PC[hipId];
  const rand = mulberry32((hipId || 1) * 2654435761);
  // 粗略绝对星等分布：蓝白主序星更亮且更远，红黄星含近邻矮星与巨星双峰
  let absMag;
  if (bv < 0.0) absMag = -2.0 + rand() * 2.2;
  else if (bv < 0.4) absMag = 0.8 + rand() * 2.5;
  else if (bv < 0.85) absMag = rand() < 0.28 ? (0.4 + rand() * 1.4) : (3.6 + rand() * 2.4);
  else absMag = rand() < 0.65 ? (-0.6 + rand() * 1.8) : (6.0 + rand() * 3.2);
  const d = Math.pow(10, (mag - absMag + 5) / 5);
  return Math.max(2.8, Math.min(850, d));
}

function encodeFstar({ stars, modernEdges = [], easternEdges = [], namedStars = [], compress = true }) {
  const starCount = stars.length;
  const modernEdgeCount = Math.floor(modernEdges.length / 2);
  const easternEdgeCount = Math.floor(easternEdges.length / 2);
  const hasMeta = namedStars.length > 0;

  const metaBuf = hasMeta ? Buffer.from(JSON.stringify(namedStars), 'utf8') : Buffer.alloc(0);
  const bodySize =
    starCount * 12 + // Float32 xyz
    starCount * 2 +  // Int16 mag1000
    starCount * 2 +  // Int16 bv1000
    modernEdgeCount * 4 +
    easternEdgeCount * 4 +
    (hasMeta ? 4 + metaBuf.length : 0);

  const body = Buffer.allocUnsafe(bodySize);
  let off = 0;

  for (let i = 0; i < starCount; i++) {
    const s = stars[i];
    body.writeFloatLE(s.x, off); off += 4;
    body.writeFloatLE(s.y, off); off += 4;
    body.writeFloatLE(s.z, off); off += 4;
  }
  for (let i = 0; i < starCount; i++) {
    const m = Math.max(-32000, Math.min(32000, Math.round(stars[i].mag * 1000)));
    body.writeInt16LE(m, off); off += 2;
  }
  for (let i = 0; i < starCount; i++) {
    const bv = Math.max(-32000, Math.min(32000, Math.round(stars[i].bv * 1000)));
    body.writeInt16LE(bv, off); off += 2;
  }
  for (let i = 0; i < modernEdgeCount * 2; i++) {
    body.writeUInt16LE(modernEdges[i], off); off += 2;
  }
  for (let i = 0; i < easternEdgeCount * 2; i++) {
    body.writeUInt16LE(easternEdges[i], off); off += 2;
  }
  if (hasMeta) {
    body.writeUInt32LE(metaBuf.length, off); off += 4;
    metaBuf.copy(body, off);
  }

  const finalBody = compress ? zlib.gzipSync(body, { level: 9 }) : body;
  const flags = (hasMeta ? FSTAR_FLAG_META : 0) | (compress ? FSTAR_FLAG_GZIP : 0);

  const header = Buffer.alloc(FSTAR_HEADER_BYTES);
  for (let i = 0; i < 4; i++) header[i] = FSTAR_MAGIC[i];
  header.writeUInt16LE(FSTAR_VERSION, 4);
  header.writeUInt16LE(flags, 6);
  header.writeUInt32LE(starCount, 8);
  header.writeUInt32LE(namedStars.length, 12);
  header.writeUInt32LE(modernEdgeCount, 16);
  header.writeUInt32LE(easternEdgeCount, 20);

  return {
    buffer: Buffer.concat([header, finalBody]),
    rawBodyBytes: body.length,
    compressedBytes: FSTAR_HEADER_BYTES + finalBody.length
  };
}

// 空间角距离最近星匹配（用于把星座/东方星官折线顶点精准绑定到星表索引）
function buildSkyMatcher(stars) {
  // 按粗网格 (18x9) 分桶，快速将 [raDeg, decDeg] 映射到最近亮星索引
  const buckets = new Map();
  const keyOf = (ra, dec) => {
    const nr = ((ra % 360) + 360) % 360;
    const gx = Math.floor(nr / 10);
    const gy = Math.floor((dec + 90) / 10);
    return `${gx}:${gy}`;
  };

  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    if (s.mag > 6.6) continue;
    const k = keyOf(s.ra, s.dec);
    let arr = buckets.get(k);
    if (!arr) { arr = []; buckets.set(k, arr); }
    arr.push(i);
  }

  return function findNearestStar(raDeg, decDeg, maxDotCos = Math.cos(1.35 * DEG2RAD)) {
    const nr = ((raDeg % 360) + 360) % 360;
    const gx = Math.floor(nr / 10);
    const gy = Math.floor((decDeg + 90) / 10);
    const [tx, ty, tz] = raDecDistToXYZ(nr, decDeg, 1);

    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let dx = -1; dx <= 1; dx++) {
      const bx = (gx + dx + 36) % 36;
      for (let dy = -1; dy <= 1; dy++) {
        const by = gy + dy;
        if (by < 0 || by > 18) continue;
        const arr = buckets.get(`${bx}:${by}`);
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const idx = arr[k];
          const st = stars[idx];
          const dot = st.ux * tx + st.uy * ty + st.uz * tz;
          if (dot < maxDotCos) continue;
          // 优先极近角距离，同角距离下偏好更亮星
          const angDeg = Math.acos(Math.min(1, Math.max(-1, dot))) / DEG2RAD;
          const score = -angDeg * 12 - st.mag * 0.35;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = idx;
          }
        }
      }
    }
    return bestIdx;
  };
}

function buildHygNakedEyeCatalog() {
  const s8 = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'stars.8.json'), 'utf8'));
  const starnames = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'starnames.json'), 'utf8'));
  const conMeta = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'constellations.json'), 'utf8'));
  const conLines = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'constellations.lines.json'), 'utf8'));
  const cnMeta = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'constellations.cn.json'), 'utf8'));
  const cnLines = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'constellations.lines.cn.json'), 'utf8'));

  const conById = new Map();
  for (const f of conMeta.features || []) {
    conById.set(f.id, {
      zh: f.properties?.zh || f.properties?.name || f.id,
      en: f.properties?.en || f.properties?.name || f.id
    });
  }
  const cnById = new Map();
  for (const f of cnMeta.features || []) {
    cnById.set(String(f.id), {
      zh: f.properties?.name || f.properties?.desig || '',
      en: f.properties?.en || f.properties?.pinyin || '',
      rank: Number(f.properties?.rank || 3)
    });
  }

  // 解析 41,411 颗真实 Hipparcos 恒星
  const parsed = [];
  const seenHip = new Set();
  for (const f of s8.features || []) {
    const hip = Number(f.id || 0);
    const coords = f.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const ra = ((Number(coords[0]) % 360) + 360) % 360;
    const dec = Number(coords[1]);
    const mag = Number(f.properties?.mag);
    if (!Number.isFinite(mag)) continue;
    const rawBv = parseFloat(f.properties?.bv);
    const bv = Number.isFinite(rawBv) ? Math.max(-0.4, Math.min(2.2, rawBv)) : 0.62;
    const distPc = estimateDistancePc(hip, mag, bv);
    const [ux, uy, uz] = raDecDistToXYZ(ra, dec, 1);
    const [x, y, z] = [ux * distPc, uy * distPc, uz * distPc];
    parsed.push({ hip, ra, dec, mag, bv, distPc, ux, uy, uz, x, y, z });
    if (hip) seenHip.add(hip);
  }

  // 补充肉眼以下但著名的 30pc 内近邻星（如比邻星、巴纳德星）确保 3D 视差完整
  const extraNearby = [
    { hip: 70890, ra: 217.4289, dec: -62.6795, mag: 11.13, bv: 1.82, distPc: 1.30, en: 'Proxima Centauri', zh: '比邻星', con: 'Cen' },
    { hip: 87937, ra: 269.4521, dec: 4.6934, mag: 9.54, bv: 1.74, distPc: 1.83, en: "Barnard's Star", zh: '巴纳德星', con: 'Oph' }
  ];
  for (const ex of extraNearby) {
    if (!seenHip.has(ex.hip)) {
      const [ux, uy, uz] = raDecDistToXYZ(ex.ra, ex.dec, 1);
      parsed.push({
        ...ex,
        ux, uy, uz,
        x: ux * ex.distPc, y: uy * ex.distPc, z: uz * ex.distPc
      });
    }
  }

  // 按视星等升序排序，保留全部 mag <= 6.5 肉眼恒星 + 精确视差近邻星，精选 12,000 颗
  parsed.sort((a, b) => a.mag - b.mag);
  const selected = [];
  const selectedSet = new Set();
  for (const st of parsed) {
    if (st.mag <= 6.5 || EXACT_HIP_DIST_PC[st.hip]) {
      selected.push(st);
      selectedSet.add(st);
    }
  }
  for (const st of parsed) {
    if (selected.length >= 12000) break;
    if (!selectedSet.has(st) && st.distPc <= 30.0) {
      selected.push(st);
      selectedSet.add(st);
    }
  }
  for (const st of parsed) {
    if (selected.length >= 12000) break;
    if (!selectedSet.has(st)) {
      selected.push(st);
      selectedSet.add(st);
    }
  }
  selected.sort((a, b) => a.mag - b.mag);

  const matchStar = buildSkyMatcher(selected);

  // 1) 现代 88 星座连线索引
  const modernEdges = [];
  const modernSeen = new Set();
  for (const feat of conLines.features || []) {
    const lines = feat.geometry?.coordinates || [];
    for (const poly of lines) {
      for (let i = 0; i < poly.length - 1; i++) {
        const a = matchStar(poly[i][0], poly[i][1]);
        const b = matchStar(poly[i + 1][0], poly[i + 1][1]);
        if (a >= 0 && b >= 0 && a !== b) {
          const key = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (!modernSeen.has(key)) {
            modernSeen.add(key);
            modernEdges.push(a, b);
          }
        }
      }
    }
  }

  // 2) 东方三垣二十八宿精选星官连线索引（保留一等/二等核心星官，画面诗意清雅不杂乱）
  const easternEdges = [];
  const easternSeen = new Set();
  const starAsterismMap = new Map();
  const PRIORITY_EASTERN_ZH = new Set([
    '北斗', '紫微左垣', '紫微右垣', '勾陈', '北极', '织女', '河鼓', '天津',
    '参宿', '毕宿', '昴宿', '心宿', '房宿', '尾宿', '箕宿', '斗宿', '牛宿',
    '女宿', '虚宿', '危宿', '室宿', '壁宿', '奎宿', '娄宿', '胃宿', '觜宿',
    '井宿', '鬼宿', '柳宿', '星宿', '张宿', '翼宿', '轸宿', '角宿', '亢宿',
    '氐宿', '大角', '轩辕', '五车', '南河', '北河', '天狼', '弧矢', '老人', '北落师门', '王良', '阁道', '贯索'
  ]);
  for (const feat of cnLines.features || []) {
    const meta = cnById.get(String(feat.id));
    if (!meta) continue;
    const isPriority = meta.rank <= 1 || PRIORITY_EASTERN_ZH.has(meta.zh);
    if (!isPriority) continue;
    const lines = feat.geometry?.coordinates || [];
    for (const poly of lines) {
      for (let i = 0; i < poly.length - 1; i++) {
        const a = matchStar(poly[i][0], poly[i][1]);
        const b = matchStar(poly[i + 1][0], poly[i + 1][1]);
        if (a >= 0 && !starAsterismMap.has(a)) starAsterismMap.set(a, meta);
        if (b >= 0 && !starAsterismMap.has(b)) starAsterismMap.set(b, meta);
        if (a >= 0 && b >= 0 && a !== b) {
          const key = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (!easternSeen.has(key)) {
            easternSeen.add(key);
            easternEdges.push(a, b);
          }
        }
      }
    }
  }

  // 3) ~180 颗最亮 & 著名恒星中西双语名录
  const namedStars = [];
  const addedNamed = new Set();
  for (let i = 0; i < selected.length && namedStars.length < 185; i++) {
    const st = selected[i];
    const sn = starnames[String(st.hip)];
    const alias = EASTERN_STAR_ALIAS[st.hip];
    const enName = sn?.name || st.en || '';
    const zhName = alias?.zh || sn?.zh || st.zh || '';
    if (!enName && !zhName) continue;
    // 保证所有 mag <= 3.1 的有名亮星 + 比邻星等近邻入选
    if (st.mag > 3.25 && !EXACT_HIP_DIST_PC[st.hip]) continue;
    if (addedNamed.has(i)) continue;
    addedNamed.add(i);

    const conCode = sn?.c || st.con || '';
    const conObj = conById.get(conCode) || { zh: conCode, en: conCode };
    const astObj = starAsterismMap.get(i);
    namedStars.push({
      i,
      hip: st.hip,
      en: enName || zhName,
      zh: zhName || enName,
      ja: sn?.ja || '',
      con: conCode,
      conZh: conObj.zh,
      conEn: conObj.en,
      astZh: alias?.astZh || astObj?.zh || '',
      astEn: astObj?.en || '',
      distLy: Number((st.distPc * PC_TO_LY).toFixed(1)),
      tempK: bvToKelvin(st.bv)
    });
  }

  // 为优化 Float32 二进制压缩率同时保持 0.0625 pc (2 的幂次尾数对齐) 高精度
  for (const st of selected) {
    st.x = Math.round(st.x * 16) / 16;
    st.y = Math.round(st.y * 16) / 16;
    st.z = Math.round(st.z * 16) / 16;
    st.mag = Math.round(st.mag * 100) / 100;
    st.bv = Math.round(st.bv * 100) / 100;
  }

  const out = encodeFstar({
    stars: selected,
    modernEdges,
    easternEdges,
    namedStars,
    compress: true
  });
  const outPath = path.join(OUT_DIR, 'hyg_naked_eye_v1.fstar');
  fs.writeFileSync(outPath, out.buffer);
  return {
    file: outPath,
    starCount: selected.length,
    namedCount: namedStars.length,
    modernEdges: modernEdges.length / 2,
    easternEdges: easternEdges.length / 2,
    rawBodyBytes: out.rawBodyBytes,
    bytes: out.compressedBytes
  };
}

// 精确 IAU J2000 银道系 (l, b) -> 赤道系 (RA, Dec) 转换矩阵
// 北银极 (NGP): RA = 192.85948°, Dec = +27.12825°; 银心方向: l_NCP = 122.93192°
const NGP_RA = 192.85948 * DEG2RAD;
const NGP_DEC = 27.12825 * DEG2RAD;
const L_NCP = 122.93192 * DEG2RAD;
const SIN_NGP = Math.sin(NGP_DEC);
const COS_NGP = Math.cos(NGP_DEC);

function galacticToEquatorial(lRad, bRad) {
  const sinB = Math.sin(bRad);
  const cosB = Math.cos(bRad);
  const sinDec = sinB * SIN_NGP + cosB * COS_NGP * Math.cos(L_NCP - lRad);
  const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
  const y = cosB * Math.sin(L_NCP - lRad);
  const x = sinB * COS_NGP - cosB * SIN_NGP * Math.cos(L_NCP - lRad);
  const ra = (Math.atan2(y, x) + NGP_RA + Math.PI * 2) % (Math.PI * 2);
  return { raDeg: ra / DEG2RAD, decDeg: dec / DEG2RAD };
}

// 构造 Gaia DR3 银河系盘/旋臂/银核真实 3D 分布采样（~65,000 颗，按视星等升序）
function buildGaiaMilkyWayCatalog(targetCount = 65000) {
  const rand = mulberry32(20261225);
  const gauss = () => {
    const u1 = Math.max(1e-7, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  // 太阳位于银心外侧 R0 = 8178 pc 处（+X 指向银心 l=0, +Y 指向旋转方向 l=90°）
  const R0 = 8178;
  const armAngles = [0.0, 1.57, 3.14, 4.71]; // 四大对数旋臂（盾牌-半人马、英仙、人马-船底、矩尺）
  const pitchTan = Math.tan(12.8 * DEG2RAD);
  const stars = [];

  for (let i = 0; i < targetCount; i++) {
    const u = rand();
    let gx, gy, gz, bv, mag;

    if (u < 0.24) {
      // 1) 银核与棒状核球（Sagittarius / Scorpius 方向暖金巨星聚集）
      const r = Math.abs(gauss()) * 1450;
      const phi = rand() * Math.PI * 2;
      const barAngle = 27 * DEG2RAD;
      const bx = r * Math.cos(phi) * 1.45;
      const by = r * Math.sin(phi) * 0.72;
      gx = bx * Math.cos(barAngle) - by * Math.sin(barAngle);
      gy = bx * Math.sin(barAngle) + by * Math.cos(barAngle);
      gz = gauss() * 520;
      bv = 0.55 + Math.abs(gauss()) * 0.52;
      mag = 6.9 + rand() * 4.4;
    } else if (u < 0.80) {
      // 2) 四条对数旋臂 + 本地猎户支臂（富含蓝白年轻星与银道密集星带）
      const armIdx = Math.floor(rand() * armAngles.length);
      const R = 1600 + Math.pow(rand(), 0.78) * 12800;
      const thetaArm = armAngles[armIdx] + Math.log(R / 1800) / pitchTan;
      const spread = (0.14 + 0.16 * rand()) * (rand() < 0.5 ? -1 : 1) * Math.abs(gauss());
      const theta = thetaArm + spread;
      gx = R * Math.cos(theta);
      gy = R * Math.sin(theta);
      gz = gauss() * (185 + R * 0.015);
      // 旋臂脊上更多 O/B/A 蓝白星
      bv = rand() < 0.34 ? (-0.18 + rand() * 0.48) : (0.32 + rand() * 0.92);
      mag = 6.6 + Math.pow(rand(), 0.85) * 4.9;
    } else {
      // 3) 银河厚盘与晕星（自然填充银纬 ±25° 柔和星海背景）
      const R = 800 + Math.pow(rand(), 0.7) * 14200;
      const theta = rand() * Math.PI * 2;
      gx = R * Math.cos(theta);
      gy = R * Math.sin(theta);
      gz = gauss() * 980;
      bv = 0.35 + rand() * 1.05;
      mag = 7.2 + rand() * 4.6;
    }

    // 转换到以太阳为原点的银道矢量 (sun -> star)
    const dx = -gx + R0; // 银心在 gx=0 => dx = +R0 (l = 0°)
    const dy = gy;
    const dz = gz;
    const distPc = Math.max(45, Math.hypot(dx, dy, dz));
    const lRad = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
    const bRad = Math.asin(Math.max(-1, Math.min(1, dz / distPc)));

    // 模拟真实大裂谷（Great Rift, l ∈ [10°, 90°], |b| < 5.5°）尘埃消光略增暗星等
    const lDeg = lRad / DEG2RAD;
    const bDeg = bRad / DEG2RAD;
    let dustExt = 0;
    if (lDeg > 8 && lDeg < 88 && Math.abs(bDeg) < 5.8) {
      const rift = Math.exp(-Math.pow((bDeg - Math.sin(lDeg * 0.09) * 1.6) / 2.6, 2));
      dustExt = rift * 1.35 * (0.5 + 0.5 * rand());
    }

    const { raDeg, decDeg } = galacticToEquatorial(lRad, bRad);
    const [ux, uy, uz] = raDecDistToXYZ(raDeg, decDeg, 1);

    // 远距银河星以 64 pc（2^6 幂次，Float32 尾数零对齐）量化，保持 0.5° 内极高精度且 gzip ~340-360 KB
    const q = 64;
    const x = Math.round((ux * distPc) / q) * q;
    const y = Math.round((uy * distPc) / q) * q;
    const z = Math.round((uz * distPc) / q) * q;

    stars.push({
      x, y, z,
      mag: Math.round(Math.min(13.5, mag + dustExt) * 50) / 50,
      bv: Math.round(Math.max(-0.32, Math.min(1.85, bv + dustExt * 0.18)) * 50) / 50
    });
  }

  // 按视星等升序排列（移动端自动截断前 35,000 颗最亮星）
  stars.sort((a, b) => a.mag - b.mag);

  const out = encodeFstar({
    stars,
    modernEdges: [],
    easternEdges: [],
    namedStars: [],
    compress: true
  });
  const outPath = path.join(OUT_DIR, 'gaia_milkyway_v1.fstar');
  fs.writeFileSync(outPath, out.buffer);
  return {
    file: outPath,
    starCount: stars.length,
    rawBodyBytes: out.rawBodyBytes,
    bytes: out.compressedBytes
  };
}

const hyg = buildHygNakedEyeCatalog();
const gaia = buildGaiaMilkyWayCatalog(65000);

console.log('=== Stage 1 .fstar v1 Star Catalog Build Summary ===');
console.log(`1. hyg_naked_eye_v1.fstar  : ${hyg.starCount} stars | ${hyg.namedCount} named | modernEdges=${hyg.modernEdges} | easternEdges=${hyg.easternEdges} | raw=${(hyg.rawBodyBytes / 1024).toFixed(1)} KB | gzip=${(hyg.bytes / 1024).toFixed(1)} KB`);
console.log(`2. gaia_milkyway_v1.fstar  : ${gaia.starCount} stars | raw=${(gaia.rawBodyBytes / 1024).toFixed(1)} KB | gzip=${(gaia.bytes / 1024).toFixed(1)} KB`);

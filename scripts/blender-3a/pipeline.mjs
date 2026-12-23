import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = process.cwd();
const APP_BLENDER = '/Applications/Blender.app/Contents/MacOS/Blender';
const BLENDER_BIN = process.env.BLENDER_BIN || (fs.existsSync(APP_BLENDER) ? APP_BLENDER : '/Users/mengliqwwi/.local/bin/blender');
const GLTF_TRANSFORM_BIN = process.env.GLTF_TRANSFORM_BIN || '/usr/local/bin/gltf-transform';
const TOKTX_BIN = process.env.TOKTX_BIN || '/usr/local/bin/toktx';

const RAW_DIR = path.join(PROJECT_ROOT, '.assets-build', 'raw');
const OUT_DIR = path.join(PROJECT_ROOT, '.assets-build', 'range');
const QA_DIR = path.join(PROJECT_ROOT, '.assets-build', 'qa');
const PY_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'blender-3a', 'build_range_assets.py');

const ASSETS = [
  'hex_ridge_spire_v1.glb',
  'hex_canyon_falls_v1.glb',
  'hex_saddle_cloud_v1.glb',
  'cliff_rock_eastern_kit_v1.glb',
  'poi_cliff_pavilion_3a_v1.glb',
  'poi_cloud_bridge_3a_v1.glb'
];

function run(bin, args, label) {
  console.log(`▶ ${label}`);
  execFileSync(bin, args, { stdio: 'inherit', cwd: PROJECT_ROOT });
}

function align4(n) {
  return (n + 3) & ~3;
}

// 使用原生 Khronos toktx v4.3 将 GLB 内嵌 PNG 转为真实 KTX2（BaseColor->ETC1S, Normal/ORM->UASTC）并写入 KHR_texture_basisu
function compressGlbTexturesToKtx2(srcGlbPath, dstGlbPath, tmpDir) {
  const buf = fs.readFileSync(srcGlbPath);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error(`Not a valid GLB: ${srcGlbPath}`);

  const jsonLen = buf.readUInt32LE(12);
  const jsonStart = 20;
  const gltf = JSON.parse(buf.subarray(jsonStart, jsonStart + jsonLen).toString('utf8'));
  const binChunkStart = jsonStart + jsonLen;
  const binLen = buf.readUInt32LE(binChunkStart);
  const binBuf = buf.subarray(binChunkStart + 8, binChunkStart + 8 + binLen);

  const images = gltf.images || [];
  if (!images.length) {
    fs.copyFileSync(srcGlbPath, dstGlbPath);
    return { ktx2Count: 0, etc1s: 0, uastc: 0 };
  }

  // 识别每个 image 所属的材质槽（法线/AO/粗糙金属走无损 UASTC，色彩走高压缩 ETC1S）
  const dataImageIndices = new Set();
  const textures = gltf.textures || [];
  for (const mat of gltf.materials || []) {
    const dataTexIdxs = [
      mat.normalTexture?.index,
      mat.occlusionTexture?.index,
      mat.pbrMetallicRoughness?.metallicRoughnessTexture?.index
    ].filter((x) => Number.isInteger(x));
    for (const ti of dataTexIdxs) {
      const srcIdx = textures[ti]?.source;
      if (Number.isInteger(srcIdx)) dataImageIndices.add(srcIdx);
    }
  }

  fs.mkdirSync(tmpDir, { recursive: true });
  const extraBuffers = [];
  let nextOffset = align4(binBuf.byteLength);
  const initialPad = nextOffset - binBuf.byteLength;
  if (initialPad > 0) extraBuffers.push(Buffer.alloc(initialPad));

  let etc1sCount = 0;
  let uastcCount = 0;

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (!Number.isInteger(img.bufferView)) continue;
    const bv = gltf.bufferViews[img.bufferView];
    const imgBytes = binBuf.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const inPng = path.join(tmpDir, `in_${i}.png`);
    const outKtx = path.join(tmpDir, `out_${i}.ktx2`);
    fs.writeFileSync(inPng, imgBytes);

    const isLinearData = dataImageIndices.has(i) || /normal|orm|ao|rough/i.test(img.name || '');
    const args = isLinearData
      ? ['--t2', '--encode', 'uastc', '--uastc_quality', '2', '--zcmp', '12', '--assign_oetf', 'linear', outKtx, inPng]
      : ['--t2', '--encode', 'etc1s', '--clevel', '2', '--qlevel', '160', '--assign_oetf', 'srgb', outKtx, inPng];
    execFileSync(TOKTX_BIN, args, { stdio: 'pipe' });
    if (isLinearData) uastcCount++;
    else etc1sCount++;

    const ktxBytes = fs.readFileSync(outKtx);
    const newBvIdx = gltf.bufferViews.length;
    gltf.bufferViews.push({
      buffer: 0,
      byteOffset: nextOffset,
      byteLength: ktxBytes.byteLength
    });
    extraBuffers.push(ktxBytes);
    nextOffset += ktxBytes.byteLength;
    const pad = align4(nextOffset) - nextOffset;
    if (pad > 0) {
      extraBuffers.push(Buffer.alloc(pad));
      nextOffset += pad;
    }

    img.bufferView = newBvIdx;
    img.mimeType = 'image/ktx2';
    fs.unlinkSync(inPng);
    fs.unlinkSync(outKtx);
  }

  for (const tex of textures) {
    if (Number.isInteger(tex.source)) {
      tex.extensions = { ...(tex.extensions || {}), KHR_texture_basisu: { source: tex.source } };
      delete tex.source;
    }
  }
  gltf.extensionsUsed = [...new Set([...(gltf.extensionsUsed || []), 'KHR_texture_basisu'])];
  gltf.extensionsRequired = [...new Set([...(gltf.extensionsRequired || []), 'KHR_texture_basisu'])];

  const finalBin = Buffer.concat([binBuf, ...extraBuffers]);
  gltf.buffers[0].byteLength = finalBin.byteLength;

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = align4(jsonBuf.byteLength) - jsonBuf.byteLength;
  if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.byteLength + 8 + finalBin.byteLength;
  const hdr = Buffer.alloc(12);
  hdr.writeUInt32LE(0x46546c67, 0);
  hdr.writeUInt32LE(2, 4);
  hdr.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4);

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(finalBin.byteLength, 0);
  binHdr.writeUInt32LE(0x004e4942, 4);

  fs.writeFileSync(dstGlbPath, Buffer.concat([hdr, jsonHdr, jsonBuf, binHdr, finalBin]));
  return { ktx2Count: etc1sCount + uastcCount, etc1s: etc1sCount, uastc: uastcCount };
}

fs.mkdirSync(OUT_DIR, { recursive: true });

// Step 1: Blender 4.5 LTS 无头建模 + Cycles 高模烘焙 Normal/AO/ORM + QA 质检渲染
if (!process.argv.includes('--skip-blender')) {
  run(BLENDER_BIN, ['--background', '--python', PY_SCRIPT], 'Blender 4.5 3A modeling, Cycles baking & QA renders');
}

// Step 2: 原生 toktx KTX2 (ETC1S + UASTC) + gltf-transform Draco 压缩 + 冗余 Buffer 清理（prune）
const summary = [];
const tmpKtxDir = path.join(RAW_DIR, '_ktx_tmp');
for (const file of ASSETS) {
  const rawPath = path.join(RAW_DIR, file);
  if (!fs.existsSync(rawPath)) {
    throw new Error(`Missing raw Blender GLB: ${rawPath}`);
  }
  const tmp1 = path.join(RAW_DIR, `_ktx_${file}`);
  const outPath = path.join(OUT_DIR, file);
  const rawBytes = fs.statSync(rawPath).size;

  let ktxInfo = { ktx2Count: 0, etc1s: 0, uastc: 0 };
  try {
    ktxInfo = compressGlbTexturesToKtx2(rawPath, tmp1, tmpKtxDir);
    run(
      GLTF_TRANSFORM_BIN,
      ['draco', tmp1, outPath, '--method', 'edgebreaker'],
      `KTX2(${ktxInfo.etc1s} ETC1S + ${ktxInfo.uastc} UASTC) + Draco: ${file}`
    );
  } finally {
    if (fs.existsSync(tmp1)) fs.unlinkSync(tmp1);
  }

  const finalBytes = fs.statSync(outPath).size;
  const qaPath = path.join(QA_DIR, file.replace(/\.glb$/, '.png'));
  summary.push({
    file,
    rawKB: (rawBytes / 1024).toFixed(1),
    finalKB: (finalBytes / 1024).toFixed(1),
    ktx2: `${ktxInfo.etc1s}E/${ktxInfo.uastc}U`,
    ratio: `${((finalBytes / rawBytes) * 100).toFixed(0)}%`,
    qaExists: fs.existsSync(qaPath)
  });
}
fs.rmSync(tmpKtxDir, { recursive: true, force: true });

console.log('\n🎉 Stage A 3A Asset Factory Summary (Blender 4.5 + KTX2 + Draco):');
console.table(summary);

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = process.cwd();
const GLTF_TRANSFORM_BIN = process.env.GLTF_TRANSFORM_BIN || '/usr/local/bin/gltf-transform';
const TOKTX_BIN = process.env.TOKTX_BIN || '/usr/local/bin/toktx';

const RAW_PATH = path.join(PROJECT_ROOT, '.assets-build', 'raw', 'range', 'living_vine_bridge_v1.glb');
const OUT_DIR = path.join(PROJECT_ROOT, '.assets-build', 'range');
const OUT_PATH = path.join(OUT_DIR, 'living_vine_bridge_v1.glb');
const TMP_KTX_GLB = path.join(PROJECT_ROOT, '.assets-build', 'raw', 'range', '_ktx_living_vine_bridge_v1.glb');
const TMP_DIR = path.join(PROJECT_ROOT, '.assets-build', 'raw', 'range', '_bridge_ktx_tmp');

function align4(n) {
  return (n + 3) & ~3;
}

function compressGlbTexturesToKtx2(srcGlbPath, dstGlbPath, tmpDir) {
  const buf = fs.readFileSync(srcGlbPath);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`Not a valid GLB: ${srcGlbPath}`);

  const jsonLen = buf.readUInt32LE(12);
  const jsonStart = 20;
  const gltf = JSON.parse(buf.subarray(jsonStart, jsonStart + jsonLen).toString('utf8'));
  const binChunkStart = jsonStart + jsonLen;
  const binLen = buf.readUInt32LE(binChunkStart);
  const binBuf = buf.subarray(binChunkStart + 8, binChunkStart + 8 + binLen);

  const images = gltf.images || [];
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

  let etc1s = 0;
  let uastc = 0;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (!Number.isInteger(img.bufferView)) continue;
    const bv = gltf.bufferViews[img.bufferView];
    const imgBytes = binBuf.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const inFile = path.join(tmpDir, `in_${i}.png`);
    const outKtx = path.join(tmpDir, `out_${i}.ktx2`);
    fs.writeFileSync(inFile, imgBytes);

    const isLinear = dataImageIndices.has(i) || /normal|orm|ao|rough/i.test(img.name || '');
    const args = isLinear
      ? ['--t2', '--encode', 'uastc', '--uastc_quality', '2', '--zcmp', '12', '--assign_oetf', 'linear', outKtx, inFile]
      : ['--t2', '--encode', 'etc1s', '--clevel', '2', '--qlevel', '165', '--assign_oetf', 'srgb', outKtx, inFile];
    execFileSync(TOKTX_BIN, args, { stdio: 'pipe' });
    if (isLinear) uastc++;
    else etc1s++;

    const ktxBytes = fs.readFileSync(outKtx);
    const newBvIdx = gltf.bufferViews.length;
    gltf.bufferViews.push({ buffer: 0, byteOffset: nextOffset, byteLength: ktxBytes.byteLength });
    extraBuffers.push(ktxBytes);
    nextOffset += ktxBytes.byteLength;
    const pad = align4(nextOffset) - nextOffset;
    if (pad > 0) {
      extraBuffers.push(Buffer.alloc(pad));
      nextOffset += pad;
    }
    img.bufferView = newBvIdx;
    img.mimeType = 'image/ktx2';
    fs.unlinkSync(inFile);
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
  return { etc1s, uastc };
}

fs.mkdirSync(OUT_DIR, { recursive: true });
if (!fs.existsSync(RAW_PATH)) throw new Error(`Missing raw bridge GLB: ${RAW_PATH}`);
const rawBytes = fs.statSync(RAW_PATH).size;

try {
  const ktxInfo = compressGlbTexturesToKtx2(RAW_PATH, TMP_KTX_GLB, TMP_DIR);
  execFileSync(GLTF_TRANSFORM_BIN, ['draco', TMP_KTX_GLB, OUT_PATH, '--method', 'edgebreaker'], { stdio: 'inherit' });
  const finalBytes = fs.statSync(OUT_PATH).size;
  console.log(
    `✅ living_vine_bridge_v1.glb compressed: ${(rawBytes / 1024).toFixed(1)} KB -> ${(finalBytes / 1024).toFixed(1)} KB ` +
    `(${ktxInfo.etc1s}E/${ktxInfo.uastc}U KTX2 + Draco)`
  );
} finally {
  if (fs.existsSync(TMP_KTX_GLB)) fs.unlinkSync(TMP_KTX_GLB);
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
}

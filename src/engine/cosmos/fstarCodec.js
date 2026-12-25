// 紧凑二进制星表编解码器 (.fstar v1)
// Header (24 bytes LE):
//   0..3   : ASCII "FSTR"
//   4..5   : uint16 version (1)
//   6..7   : uint16 flags (bit0: hasMeta, bit1: gzipBody)
//   8..11  : uint32 starCount
//   12..15 : uint32 namedCount
//   16..19 : uint32 modernEdgeCount  (segments, each 2x uint16 star indices)
//   20..23 : uint32 easternEdgeCount (segments, each 2x uint16 star indices)
// Body (raw or gzip-compressed):
//   Float32Array(starCount * 3)        -> xyz in parsecs (J2000 equatorial, Y=North Celestial Pole)
//   Int16Array(starCount)              -> apparent mag * 1000
//   Int16Array(starCount)              -> B-V color index * 1000
//   Uint16Array(modernEdgeCount * 2)   -> modern IAU constellation index pairs
//   Uint16Array(easternEdgeCount * 2)  -> Chinese 三垣二十八宿 asterism index pairs
//   [optional if flags & 1]: Uint32 jsonByteLength + UTF-8 JSON metadata

export const FSTAR_MAGIC = [0x46, 0x53, 0x54, 0x52]; // "FSTR"
export const FSTAR_VERSION = 1;
export const FSTAR_HEADER_BYTES = 24;
export const FSTAR_FLAG_META = 1;
export const FSTAR_FLAG_GZIP = 2;

export function bvToKelvin(bv) {
  const c = Math.max(-0.35, Math.min(2.0, Number.isFinite(bv) ? bv : 0.65));
  // Ballesteros (2012) 黑体有效温度公式
  const t = 4600 * (1 / (0.92 * c + 1.7) + 1 / (0.92 * c + 0.62));
  return Math.round(Math.max(2400, Math.min(36000, t)));
}

async function gunzipBytes(u8) {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(u8);
    writer.close();
    const res = new Response(ds.readable);
    return new Uint8Array(await res.arrayBuffer());
  }
  // Node.js 回退（单测与离线脚本环境）
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.gunzipSync(u8));
}

export function readFstarHeader(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < FSTAR_HEADER_BYTES) {
    throw new Error('Invalid .fstar buffer: too short');
  }
  const view = new DataView(arrayBuffer instanceof ArrayBuffer ? arrayBuffer : arrayBuffer.buffer, arrayBuffer.byteOffset || 0, arrayBuffer.byteLength);
  for (let i = 0; i < 4; i++) {
    if (view.getUint8(i) !== FSTAR_MAGIC[i]) {
      throw new Error('Invalid .fstar magic header');
    }
  }
  const version = view.getUint16(4, true);
  if (version !== FSTAR_VERSION) {
    throw new Error(`Unsupported .fstar version: ${version}`);
  }
  return {
    version,
    flags: view.getUint16(6, true),
    starCount: view.getUint32(8, true),
    namedCount: view.getUint32(12, true),
    modernEdgeCount: view.getUint32(16, true),
    easternEdgeCount: view.getUint32(20, true)
  };
}

export async function parseFstarBuffer(arrayBuffer, { maxStars = Infinity } = {}) {
  const srcU8 = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const header = readFstarHeader(srcU8);
  const bodySlice = srcU8.subarray(FSTAR_HEADER_BYTES);
  const bodyU8 = (header.flags & FSTAR_FLAG_GZIP) ? await gunzipBytes(bodySlice) : bodySlice;

  // 确保字节对齐（拷贝到干净 ArrayBuffer 以直接构造 TypedArray）
  const alignedBuf = bodyU8.byteOffset % 4 === 0
    ? bodyU8.buffer.slice(bodyU8.byteOffset, bodyU8.byteOffset + bodyU8.byteLength)
    : new Uint8Array(bodyU8).buffer;

  const { starCount, modernEdgeCount, easternEdgeCount } = header;
  let offset = 0;

  const xyzFull = new Float32Array(alignedBuf, offset, starCount * 3);
  offset += starCount * 3 * 4;

  const magFull = new Int16Array(alignedBuf, offset, starCount);
  offset += starCount * 2;

  const bvFull = new Int16Array(alignedBuf, offset, starCount);
  offset += starCount * 2;

  const modernEdges = modernEdgeCount > 0
    ? new Uint16Array(alignedBuf, offset, modernEdgeCount * 2)
    : new Uint16Array(0);
  offset += modernEdgeCount * 2 * 2;

  const easternEdges = easternEdgeCount > 0
    ? new Uint16Array(alignedBuf, offset, easternEdgeCount * 2)
    : new Uint16Array(0);
  offset += easternEdgeCount * 2 * 2;

  let namedStars = [];
  if ((header.flags & FSTAR_FLAG_META) && offset + 4 <= alignedBuf.byteLength) {
    const metaView = new DataView(alignedBuf, offset, 4);
    const metaLen = metaView.getUint32(0, true);
    offset += 4;
    if (metaLen > 0 && offset + metaLen <= alignedBuf.byteLength) {
      const jsonStr = new TextDecoder().decode(new Uint8Array(alignedBuf, offset, metaLen));
      try {
        const parsed = JSON.parse(jsonStr);
        if (Array.isArray(parsed)) namedStars = parsed;
      } catch {}
    }
  }

  const count = Math.min(starCount, Number.isFinite(maxStars) ? Math.max(0, Math.floor(maxStars)) : starCount);
  const xyz = count < starCount ? xyzFull.subarray(0, count * 3) : xyzFull;
  const mag1000 = count < starCount ? magFull.subarray(0, count) : magFull;
  const bv1000 = count < starCount ? bvFull.subarray(0, count) : bvFull;

  return {
    version: header.version,
    flags: header.flags,
    starCount: count,
    totalStarCount: starCount,
    namedCount: namedStars.length,
    xyz,
    mag1000,
    bv1000,
    modernEdges,
    easternEdges,
    namedStars
  };
}

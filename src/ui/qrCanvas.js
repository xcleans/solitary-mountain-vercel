// 零依赖 ISO/IEC 18004 标准二维码生成与 Canvas 绘制（Byte 模式 · ECC-L · Version 1..6，支持最长 134 字节 URL）

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

// Version 1..6 (ECC-L): [totalDataCodewords, ecPerBlock, numBlocks, alignCenters]
const VERSIONS = [
  null,
  [19, 7, 1, []],
  [34, 10, 1, [6, 18]],
  [55, 15, 1, [6, 22]],
  [80, 20, 1, [6, 26]],
  [108, 26, 1, [6, 30]],
  [136, 18, 2, [6, 34]]
];

// ECC-L (01) + Mask 0 (000) -> 15-bit format string with BCH & XOR mask (0x77c4)
const FORMAT_L_M0 = 0x77c4;

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || 'https://mountain.flowupx.io'));
  let ver = 1;
  while (ver < VERSIONS.length && bytes.length + 2 > VERSIONS[ver][0]) ver++;
  if (ver >= VERSIONS.length) ver = VERSIONS.length - 1;
  const [dataCap, ecLen, numBlocks, alignPos] = VERSIONS[ver];
  const payload = bytes.slice(0, Math.max(1, dataCap - 2));

  // Build bit buffer (Byte mode 0100 + 8-bit length + payload + terminator + pad bytes)
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  pushBits(0, Math.min(4, dataCap * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataWords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let w = 0;
    for (let k = 0; k < 8; k++) w = (w << 1) | bits[i + k];
    dataWords.push(w);
  }
  const pads = [0xec, 0x11];
  let pIdx = 0;
  while (dataWords.length < dataCap) {
    dataWords.push(pads[pIdx % 2]);
    pIdx++;
  }

  // Split into blocks & interleave data + ECC
  const blockSize = Math.floor(dataCap / numBlocks);
  const blocks = [];
  const ecs = [];
  for (let b = 0; b < numBlocks; b++) {
    const slice = dataWords.slice(b * blockSize, (b + 1) * blockSize);
    blocks.push(slice);
    ecs.push(rsEncode(slice, ecLen));
  }
  const codewords = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < numBlocks; b++) codewords.push(blocks[b][i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (let b = 0; b < numBlocks; b++) codewords.push(ecs[b][i]);
  }

  const size = ver * 4 + 17;
  const mat = Array.from({ length: size }, () => new Uint8Array(size));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setMod = (r, c, dark, isRes = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mat[r][c] = dark ? 1 : 0;
    if (isRes) reserved[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setMod(r0 + dr, c0 + dc, inOuter && (onBorder || inCore), true);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment pattern
  if (alignPos.length === 2) {
    const r0 = alignPos[1], c0 = alignPos[1];
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setMod(r0 + dr, c0 + dc, dark, true);
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setMod(6, i, i % 2 === 0, true);
    setMod(i, 6, i % 2 === 0, true);
  }

  // Dark module & reserve format info areas
  setMod(size - 8, 8, true, true);
  for (let i = 0; i < 9; i++) {
    reserved[8][i] = 1;
    reserved[i][8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }

  // Place data bits with Mask 0: (r + c) % 2 === 0
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = upward ? (size - 1 - step) : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[row][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        if (((row + c) & 1) === 0) bit ^= 1;
        mat[row][c] = bit;
      }
    }
    upward = !upward;
  }

  // Write format info bits (ECC-L + Mask 0)
  for (let i = 0; i < 15; i++) {
    const dark = ((FORMAT_L_M0 >> i) & 1) === 1;
    // Vertical
    if (i < 6) setMod(i, 8, dark, true);
    else if (i < 8) setMod(i + 1, 8, dark, true);
    else setMod(size - 15 + i, 8, dark, true);
    // Horizontal
    if (i < 8) setMod(8, size - 1 - i, dark, true);
    else if (i < 9) setMod(8, 15 - i, dark, true);
    else setMod(8, 14 - i, dark, true);
  }

  return mat;
}

export function drawQrOnCanvas(ctx, text, x, y, boxSize, { fg = '#111827', bg = '#ffffff', quiet = 2 } = {}) {
  const mat = encodeQrMatrix(text);
  const n = mat.length;
  const total = n + quiet * 2;
  const cell = boxSize / total;

  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, boxSize, boxSize);
  ctx.fillStyle = fg;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) {
        ctx.fillRect(
          x + Math.floor((c + quiet) * cell),
          y + Math.floor((r + quiet) * cell),
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }
  }
  ctx.restore();
}

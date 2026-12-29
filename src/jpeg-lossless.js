/**
 * JPEG 无损 DCT 裁剪（MCU 对齐）。
 *
 * 只在 MCU(8*maxH x 8*maxV) 边界裁剪，直接复用每个 8x8 DCT 块的原始量化系数与
 * 原始量化表、Huffman 表、色度采样、EXIF/ICC/APP 段，重新做 Huffman 熵编码。
 * 不经过 IDCT -> RGB -> FDCT，因此对裁剪后保留的像素严格无损。
 *
 * 仅处理单扫描 Baseline / Extended Sequential 8-bit JPEG；
 * Progressive、算术编码、16-bit 等会抛错，由调用方回退到高质量重编码。
 */

const ZIGZAG = new Int32Array([
  0, 1, 5, 6, 14, 15, 27, 28,
  2, 4, 7, 13, 16, 26, 29, 42,
  3, 8, 12, 17, 25, 30, 41, 43,
  9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54,
  20, 22, 33, 38, 46, 51, 55, 60,
  21, 34, 37, 47, 50, 56, 59, 61,
  35, 36, 48, 49, 57, 58, 62, 63
]);

const STD_DC_LUM_NRCODES = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0];
const STD_DC_LUM_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const STD_AC_LUM_NRCODES = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const STD_AC_LUM_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12,
  0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
  0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16,
  0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39,
  0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
  0x5a, 0x63, 0x64, 0x66, 0x68, 0x69, 0x6a, 0x73,
  0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83,
  0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92,
  0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a,
  0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9,
  0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8,
  0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7,
  0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6,
  0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4,
  0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2,
  0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa
];

const STD_DC_CHROMA_NRCODES = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0];
const STD_DC_CHROMA_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const STD_AC_CHROMA_NRCODES = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const STD_AC_CHROMA_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21,
  0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
  0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34,
  0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38,
  0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
  0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78,
  0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96,
  0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
  0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2,
  0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9,
  0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa
];

function buildHuffmanTable(codeLengths, values) {
  const table = [];
  let code = 0;
  let valueIndex = 0;
  for (let length = 1; length <= 16; length++) {
    for (let i = 0; i < codeLengths[length - 1]; i++) {
      if (code >= (1 << length)) throw new Error('无效的 Huffman 编码长度');
      table.push({ length, code, symbol: values[valueIndex++] });
      code++;
    }
    code <<= 1;
  }
  return table;
}

function buildDecodeTree(codeLengths, values) {
  const table = buildHuffmanTable(codeLengths, values);
  const root = {};
  for (const { length, code, symbol } of table) {
    let node = root;
    for (let bit = length - 1; bit >= 0; bit--) {
      const b = (code >> bit) & 1;
      if (!node[b]) node[b] = {};
      node = node[b];
    }
    node.v = symbol;
  }
  return root;
}

function buildEncodeLookup(table) {
  let maxCode = 0;
  for (const { code } of table) if (code > maxCode) maxCode = code;
  const lookup = new Int32Array(maxCode + 1).fill(-1);
  for (const { length, code, symbol } of table) {
    lookup[code] = (length << 8) | symbol;
  }
  return lookup;
}

class EntropyBitWriter {
  constructor() {
    this.chunks = [];
    this.bytenew = 0;
    this.bytepos = 7;
  }

  writeBits(code, length) {
    for (let i = length - 1; i >= 0; i--) {
      this.bytenew |= ((code >> i) & 1) << this.bytepos;
      this.bytepos--;
      if (this.bytepos < 0) {
        this.chunks.push(this.bytenew);
        if (this.bytenew === 0xff) this.chunks.push(0x00);
        this.bytenew = 0;
        this.bytepos = 7;
      }
    }
  }

  writeHuffman(symbol, lookup) {
    if (symbol < 0 || symbol >= lookup.length) {
      throw new Error('Huffman 符号超出范围');
    }
    const entry = lookup[symbol];
    if (entry < 0) throw new Error('Huffman 表缺少符号 ' + symbol);
    this.writeBits(entry & 0xff, entry >> 8);
  }

  writeDcDiff(diff, dcLookup) {
    let magnitude = Math.abs(diff);
    let category = 0;
    while (magnitude > 0) {
      category++;
      magnitude >>= 1;
    }
    this.writeHuffman(category, dcLookup);
    if (category > 0) {
      const bits = diff > 0 ? diff : (1 << category) - 1 + diff;
      this.writeBits(bits, category);
    }
  }

  flush() {
    if (this.bytepos < 7) {
      this.chunks.push(this.bytenew);
      if (this.bytenew === 0xff) this.chunks.push(0x00);
    }
    return Buffer.from(this.chunks);
  }
}

class JpegBitReader {
  constructor(data, offset) {
    this.data = data;
    this.offset = offset;
    this.bitsData = 0;
    this.bitsCount = 0;
  }

  readBit() {
    if (this.bitsCount > 0) {
      this.bitsCount--;
      return (this.bitsData >> this.bitsCount) & 1;
    }
    if (this.offset >= this.data.length) throw new Error('JPEG 扫描数据意外结束');
    let value = this.data[this.offset++];
    if (value === 0xff) {
      const next = this.data[this.offset++];
      if (next !== 0x00) {
        throw new Error('扫描中遇到非填充标记 0xFF' + next?.toString(16));
      }
    }
    this.bitsData = value;
    this.bitsCount = 7;
    return value >>> 7;
  }

  decodeHuffman(tree) {
    let node = tree;
    for (let depth = 0; depth < 32; depth++) {
      const bit = this.readBit();
      node = node[bit];
      if (!node) throw new Error('无效的 Huffman 编码');
      if (node.v !== undefined) return node.v;
    }
    throw new Error('Huffman 解码超出最大位长');
  }

  receiveExtend(category) {
    let value = 0;
    for (let i = 0; i < category; i++) value = (value << 1) | this.readBit();
    if (category > 0 && value < (1 << (category - 1))) {
      value -= (1 << category) - 1;
    }
    return value;
  }
}

function parseJpegSegments(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new Error('不是有效的 JPEG 文件');
  }
  const segments = [];
  let offset = 2;
  let frame = null;
  let scan = null;
  let restartInterval = 0;
  const dqt = [];
  const dhtDc = [];
  const dhtAc = [];

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) throw new Error('JPEG 段边界无效');
    while (buffer[offset] === 0xff) offset++;
    const marker = buffer[offset++];
    if (marker === 0xd9) {
      segments.push({ marker: 0xffd9, raw: buffer.subarray(offset - 2, offset) });
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      segments.push({ marker: 0xff00 | marker, raw: buffer.subarray(offset - 2, offset) });
      continue;
    }
    const length = (buffer[offset] << 8) | buffer[offset + 1];
    if (length < 2 || offset + length > buffer.length) throw new Error('JPEG 段长度无效');
    const payload = buffer.subarray(offset + 2, offset + length);
    segments.push({ marker: 0xff00 | marker, payload, raw: buffer.subarray(offset - 2, offset + length) });
    offset += length;

    if (marker === 0xdb) {
      let p = 0;
      while (p < payload.length) {
        const spec = payload[p++];
        const precision = spec >> 4;
        const id = spec & 15;
        if (precision !== 0 && precision !== 1) throw new Error('不支持的 DQT 精度');
        const size = precision === 0 ? 64 : 128;
        if (p + size > payload.length) throw new Error('DQT 表不完整');
        const table = new Int32Array(64);
        for (let i = 0; i < 64; i++) {
          const idx = ZIGZAG[i];
          table[idx] = precision === 0 ? payload[p++] : ((payload[p] << 8) | payload[p + 1]);
          if (precision === 1) p += 2;
        }
        dqt[id] = { precision, table };
      }
    } else if (marker === 0xc4) {
      let p = 0;
      while (p < payload.length) {
        const spec = payload[p++];
        const tc = spec >> 4;
        const th = spec & 15;
        const counts = Array.from(payload.subarray(p, p + 16));
        p += 16;
        let total = 0;
        for (const c of counts) total += c;
        if (p + total > payload.length) throw new Error('DHT 表不完整');
        const values = Array.from(payload.subarray(p, p + total));
        p += total;
        const vals = values.slice(0, total);
        const entry = {
          decode: buildDecodeTree(counts, vals),
          encode: buildEncodeLookup(buildHuffmanTable(counts, vals)),
          counts,
          values: vals
        };
        if (tc === 0) dhtDc[th] = entry;
        else if (tc === 1) dhtAc[th] = entry;
        else throw new Error('不支持的 Huffman 表类型');
      }
    } else if (marker === 0xdd) {
      restartInterval = (payload[0] << 8) | payload[1];
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3 ||
               marker === 0xc5 || marker === 0xc6 || marker === 0xc7 ||
               marker === 0xc9 || marker === 0xca || marker === 0xcb ||
               marker === 0xcd || marker === 0xce || marker === 0xcf) {
      if (frame) throw new Error('不支持多帧 JPEG');
      const precision = payload[0];
      const height = (payload[1] << 8) | payload[2];
      const width = (payload[3] << 8) | payload[4];
      const count = payload[5];
      if (precision !== 8) throw new Error('仅支持 8-bit JPEG');
      if (marker !== 0xc0 && marker !== 0xc1) throw new Error('仅支持 Baseline/Extended Sequential JPEG');
      const components = [];
      for (let i = 0; i < count; i++) {
        const base = 6 + i * 3;
        components.push({
          id: payload[base],
          h: payload[base + 1] >> 4,
          v: payload[base + 1] & 15,
          qId: payload[base + 2]
        });
      }
      frame = {
        marker,
        payload,
        raw: segments[segments.length - 1].raw,
        precision,
        width,
        height,
        components
      };
    } else if (marker === 0xda) {
      const count = payload[0];
      const scanComponents = [];
      for (let i = 0; i < count; i++) {
        const base = 1 + i * 2;
        scanComponents.push({
          id: payload[base],
          dcTable: payload[base + 1] >> 4,
          acTable: payload[base + 1] & 15
        });
      }
      const spectralStart = payload[1 + count * 2];
      const spectralEnd = payload[2 + count * 2];
      const approx = payload[3 + count * 2];
      scan = {
        raw: segments[segments.length - 1].raw,
        components: scanComponents,
        spectralStart,
        spectralEnd,
        successivePrev: approx >> 4,
        successive: approx & 15,
        entropyStart: offset
      };
      break;
    }
  }

  if (!frame || !scan) throw new Error('JPEG 缺少 SOF 或 SOS 段');
  if (scan.spectralStart !== 0 || scan.spectralEnd !== 63 ||
      scan.successivePrev !== 0 || scan.successive !== 0) {
    throw new Error('仅支持单扫描非渐进 JPEG');
  }
  if (scan.components.length !== frame.components.length) {
    throw new Error('仅支持单扫描 JPEG');
  }

  let maxH = 1;
  let maxV = 1;
  for (const c of frame.components) {
    if (c.h < 1 || c.h > 4 || c.v < 1 || c.v > 4) throw new Error('无效色度采样因子');
    if (!dqt[c.qId]) throw new Error('缺少量化表 ' + c.qId);
    maxH = Math.max(maxH, c.h);
    maxV = Math.max(maxV, c.v);
  }

  const mcuWidth = maxH * 8;
  const mcuHeight = maxV * 8;
  const mcusPerLine = Math.ceil(frame.width / mcuWidth);
  const mcusPerColumn = Math.ceil(frame.height / mcuHeight);
  const components = frame.components.map((c) => {
    const sc = scan.components.find((s) => s.id === c.id);
    if (!sc) throw new Error('SOS 缺少组件 ' + c.id);
    const dcHt = dhtDc[sc.dcTable];
    const acHt = dhtAc[sc.acTable];
    if (!dcHt || !acHt) throw new Error('缺少标准 Huffman 表');
    return {
      ...c,
      ...sc,
      dcTree: dcHt.decode,
      acTree: acHt.decode,
      dcLookup: dcHt.encode,
      acLookup: acHt.encode,
      blocksPerLine: mcusPerLine * c.h,
      blocks: Array.from({ length: mcusPerColumn * c.v }, () =>
        Array.from({ length: mcusPerLine * c.h }, () => new Int32Array(64))
      )
    };
  });

  return {
    segments,
    frame,
    scan,
    dqt,
    dhtDc,
    dhtAc,
    restartInterval,
    maxH,
    maxV,
    mcuWidth,
    mcuHeight,
    mcusPerLine,
    mcusPerColumn,
    components
  };
}

function decodeSingleScanCoefficients(buffer, parsed) {
  const reader = new JpegBitReader(buffer, parsed.scan.entropyStart);
  const { mcusPerLine, mcusPerColumn, components, restartInterval } = parsed;
  const mcuExpected = mcusPerLine * mcusPerColumn;
  const interval = restartInterval || mcuExpected;
  let mcu = 0;

  while (mcu < mcuExpected) {
    for (const c of components) c.pred = 0;
    let remainingInRestart = Math.min(interval, mcuExpected - mcu);
    while (remainingInRestart-- > 0) {
      for (const c of components) {
        for (let v = 0; v < c.v; v++) {
          for (let h = 0; h < c.h; h++) {
            const block = c.blocks[Math.floor(mcu / mcusPerLine) * c.v + v][(mcu % mcusPerLine) * c.h + h];
            const dcDiff = reader.decodeHuffman(c.dcTree);
            const dc = reader.receiveExtend(dcDiff);
            c.pred += dc;
            block[0] = c.pred;
            let k = 1;
            while (k < 64) {
              const rs = reader.decodeHuffman(c.acTree);
              const run = rs >> 4;
              const size = rs & 15;
              if (size === 0) {
                if (run === 15) k += 16;
                else break;
              } else {
                k += run;
                if (k >= 64) throw new Error('JPEG AC 系数索引越界');
                block[ZIGZAG[k]] = reader.receiveExtend(size);
                k++;
              }
            }
          }
        }
      }
      mcu++;
    }
    if (mcu < mcuExpected) {
      reader.bitsCount = 0;
      reader.bitsData = 0;
      while (reader.offset < buffer.length && buffer[reader.offset] === 0xff) {
        const marker = buffer[reader.offset + 1];
        if (marker >= 0xd0 && marker <= 0xd7) {
          reader.offset += 2;
          break;
        }
        if (marker !== 0xff && marker !== 0x00) {
          throw new Error('意外的重启标记 0xFF' + marker.toString(16));
        }
        reader.offset++;
      }
    }
  }
}

function encodeDqtTables(dqt, usedIds) {
  const chunks = [];
  for (const id of usedIds) {
    const entry = dqt[id];
    const chunk = Buffer.alloc(entry.precision === 0 ? 65 : 129);
    chunk[0] = (entry.precision << 4) | id;
    for (let i = 0; i < 64; i++) {
      const val = entry.table[ZIGZAG[i]];
      if (entry.precision === 0) chunk[1 + i] = val;
      else {
        chunk[1 + i * 2] = val >> 8;
        chunk[2 + i * 2] = val & 0xff;
      }
    }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  const segment = Buffer.alloc(4 + body.length);
  segment[0] = 0xff;
  segment[1] = 0xdb;
  segment.writeUInt16BE(body.length + 2, 2);
  body.copy(segment, 4);
  return segment;
}

function encodeDhtSegments(parsed) {
  const usedDc = new Set();
  const usedAc = new Set();
  for (const c of parsed.components) {
    usedDc.add(c.dcTable);
    usedAc.add(c.acTable);
  }
  const chunks = [];
  for (const [type, ids, tables] of [
    [0, usedDc, parsed.dhtDc],
    [1, usedAc, parsed.dhtAc]
  ]) {
    for (const id of ids) {
      const ht = tables[id];
      const body = Buffer.alloc(1 + 16 + ht.values.length);
      body[0] = (type << 4) | id;
      for (let i = 0; i < 16; i++) body[1 + i] = ht.counts[i];
      for (let i = 0; i < ht.values.length; i++) body[17 + i] = ht.values[i];
      const segment = Buffer.alloc(4 + body.length);
      segment[0] = 0xff;
      segment[1] = 0xc4;
      segment.writeUInt16BE(body.length + 2, 2);
      body.copy(segment, 4);
      chunks.push(segment);
    }
  }
  return chunks;
}
/**
 * 对 JPEG 做严格无损裁剪，返回 null 表示当前 JPEG 不适合无损路径（由调用方回退）。
 * @param {Buffer} buffer 原始 JPEG
 * @param {{left:number,top:number,width:number,height:number}} rect 目标像素区域
 */
export function losslessCropJpeg(buffer, rect) {
  try { return losslessCropJpegStrict(buffer, rect); } catch (err) {
    if (process.env.PICTOOL_DEBUG_LOSSLESS) console.warn('[pictool-lossless]', err.message);
    return null;
  }
}

function losslessCropJpegStrict(buffer, rect) {
  const parsed = parseJpegSegments(buffer);
  const { frame, mcuWidth, mcuHeight, mcusPerLine, mcusPerColumn } = parsed;
  const { left, top, width, height } = rect;
  if (left < 0 || top < 0 || width <= 0 || height <= 0 ||
      left + width > frame.width || top + height > frame.height) {
    return null;
  }
  if (left === 0 && top === 0 && width === frame.width && height === frame.height) {
    return Buffer.from(buffer);
  }

  const mcuX0 = Math.floor(left / mcuWidth);
  const mcuY0 = Math.floor(top / mcuHeight);
  const mcuX1 = Math.ceil((left + width) / mcuWidth);
  const mcuY1 = Math.ceil((top + height) / mcuHeight);
  const cropLeft = mcuX0 * mcuWidth;
  const cropTop = mcuY0 * mcuHeight;
  const cropRight = Math.min(frame.width, mcuX1 * mcuWidth);
  const cropBottom = Math.min(frame.height, mcuY1 * mcuHeight);
  const cropWidth = cropRight - cropLeft;
  const cropHeight = cropBottom - cropTop;
  if (cropWidth <= 0 || cropHeight <= 0) return null;

  const maxDimension = 65535;
  const maxMcuArea = 4096 * 4096;
  if (cropWidth > maxDimension || cropHeight > maxDimension ||
      (mcuX1 - mcuX0) * (mcuY1 - mcuY0) > maxMcuArea) {
    return null;
  }

  decodeSingleScanCoefficients(buffer, parsed);

  const writer = new EntropyBitWriter();
  const mcusX = mcuX1 - mcuX0;
  const mcusY = mcuY1 - mcuY0;
  const totalMcus = mcusX * mcusY;
  const restartInterval = parsed.restartInterval > 0 ? parsed.restartInterval : 0;
  const components = parsed.components;
  let mcuIndex = 0;
  let rstIndex = 0;

  for (let my = 0; my < mcusY; my++) {
    for (let mx = 0; mx < mcusX; mx++) {
      if (restartInterval > 0 && mcuIndex % restartInterval === 0) {
        writer.flush();
        writer.chunks.push(0xff, 0xd0 + (rstIndex % 8));
        rstIndex++;
      }
      for (const c of components) {
        const srcRow = (mcuY0 + my) * c.v;
        const srcCol = (mcuX0 + mx) * c.h;
        c.pred = 0;
        for (let v = 0; v < c.v; v++) {
          for (let h = 0; h < c.h; h++) {
            const block = c.blocks[srcRow + v][srcCol + h];
            writer.writeDcDiff(block[0] - c.pred, c.dcLookup);
            c.pred = block[0];
            let lastNonZero = 63;
            while (lastNonZero >= 0 && block[ZIGZAG[lastNonZero]] === 0) lastNonZero--;
            let k = 1;
            while (k <= lastNonZero) {
              let run = 0;
              while (k <= lastNonZero && block[ZIGZAG[k]] === 0) {
                run++;
                k++;
              }
              while (run >= 16) {
                writer.writeHuffman(0xf0, c.acLookup);
                run -= 16;
              }
              const value = block[ZIGZAG[k]];
              let size = 0;
              let abs = Math.abs(value);
              while (abs > 0) {
                size++;
                abs >>= 1;
              }
              writer.writeHuffman((run << 4) | size, c.acLookup);
              const bits = value > 0 ? value : (1 << size) - 1 + value;
              writer.writeBits(bits, size);
              k++;
            }
            if (lastNonZero < 63) writer.writeHuffman(0x00, c.acLookup);
          }
        }
      }
      mcuIndex++;
    }
  }
  if (totalMcus !== mcuIndex) throw new Error('MCU 数量不一致');
  const entropy = writer.flush();

  const out = [];
  const skipMarkers = new Set([
    0xffdb, 0xffc4, 0xffdd, frame.raw.readUInt16BE(0),
    parsed.scan.raw.readUInt16BE(0)
  ]);
  for (const seg of parsed.segments) {
    if (seg.marker === 0xffd9) continue;
    if (skipMarkers.has(seg.marker)) continue;
    out.push(seg.raw);
  }

  const sof = Buffer.from(frame.raw);
  sof.writeUInt16BE(cropHeight, 5);
  sof.writeUInt16BE(cropWidth, 7);
  out.push(sof);

  if (restartInterval > 0) {
    const dri = Buffer.alloc(8);
    dri[0] = 0xff;
    dri[1] = 0xdd;
    dri.writeUInt16BE(4, 2);
    dri.writeUInt16BE(restartInterval, 4);
    out.push(dri);
  }

  const usedQ = [...new Set(components.map((c) => c.qId))].sort((a, b) => a - b);
  out.push(encodeDqtTables(parsed.dqt, usedQ));
  out.push(...encodeDhtSegments(parsed));
  out.push(parsed.scan.raw);
  out.push(entropy);
  out.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(out);
}

/** 供调用方与测试判断指定区域是否走到严格无损路径 */
export function canLosslessCropJpeg(buffer, rect) {
  return losslessCropJpeg(buffer, rect) !== null;
}

export function inspectJpeg(buffer) {
  const parsed = parseJpegSegments(buffer);
  return {
    width: parsed.frame.width,
    height: parsed.frame.height,
    mcuWidth: parsed.mcuWidth,
    mcuHeight: parsed.mcuHeight,
    progressive: parsed.frame.marker === 0xc2,
    restartInterval: parsed.restartInterval,
    components: parsed.frame.components
  };
}

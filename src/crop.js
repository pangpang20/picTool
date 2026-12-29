import sharp from 'sharp';
import { losslessCropJpeg, canLosslessCropJpeg, inspectJpeg } from './jpeg-lossless.js';

export const SUPPORTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'tiff', 'gif', 'heif']);

const FORMAT_EXT = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  tiff: 'tiff',
  gif: 'gif',
  heif: 'heif'
};

export function clampRect(rect, width, height) {
  const left = Math.max(0, Math.min(width - 1, Math.round(rect.left)));
  const top = Math.max(0, Math.min(height - 1, Math.round(rect.top)));
  const right = Math.max(left + 1, Math.min(width, Math.round(rect.left + rect.width)));
  const bottom = Math.max(top + 1, Math.min(height, Math.round(rect.top + rect.height)));
  return { left, top, width: right - left, height: bottom - top };
}

export function resolveRectForImage(spec, imageWidth, imageHeight) {
  if (!spec || typeof spec !== 'object') throw new Error('缺少裁剪区域');
  if (spec.mode === 'ratio') {
    const { x, y, width, height } = spec.rect;
    if ([x, y, width, height].some((v) => !Number.isFinite(v))) throw new Error('比例裁剪参数无效');
    if (width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > 1.0001 || y + height > 1.0001) {
      throw new Error('比例裁剪区域必须在 0%~100% 范围内且宽高大于 0');
    }
    return clampRect({
      left: x * imageWidth,
      top: y * imageHeight,
      width: width * imageWidth,
      height: height * imageHeight
    }, imageWidth, imageHeight);
  }
  if (spec.mode === 'pixel') {
    const { x, y, width, height } = spec.rect;
    if ([x, y, width, height].some((v) => !Number.isFinite(v))) throw new Error('像素裁剪参数无效');
    if (width <= 0 || height <= 0) throw new Error('像素裁剪宽高必须大于 0');
    return clampRect({ left: x, top: y, width, height }, imageWidth, imageHeight);
  }
  throw new Error('裁剪模式必须为 ratio 或 pixel');
}

async function rawCrop(meta, input, rect) {
  const { data, info } = await sharp(input)
    .extract(rect)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, info };
}

async function validateLosslessJpeg(input, rect, candidate) {
  try {
    const candidateMeta = await sharp(candidate).metadata();
    if (candidateMeta.format !== 'jpeg' || candidateMeta.width !== rect.width || candidateMeta.height !== rect.height) {
      return false;
    }
    const original = await rawCrop(null, input, rect);
    const produced = await rawCrop(null, candidate, { left: 0, top: 0, width: rect.width, height: rect.height });
    if (original.data.length !== produced.data.length) return false;
    for (let i = 0; i < original.data.length; i++) {
      if (original.data[i] !== produced.data[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function cropJpeg(input, meta, rect, options) {
  const strictLossless = Boolean(options.strictLossless);
  if (strictLossless && canLosslessCropJpeg(input, rect)) {
    let candidate = null;
    try { candidate = losslessCropJpeg(input, rect); } catch (err) { console.warn(`[pictool] 无损裁剪解析失败，回退高质量: ${err.message}`); }
    if (candidate && await validateLosslessJpeg(input, rect, candidate)) {
      return { data: candidate, method: 'jpeg-lossless', qualityNote: 'JPEG 无损 DCT 裁剪，像素与原图完全一致' };
    }
  }
  const data = await sharp(input)
    .extract(rect)
    .jpeg({ quality: 100, chromaSubsampling: '4:4:4', progressive: false, mozjpeg: false })
    .withMetadata()
    .toBuffer();
  return {
    data,
    method: 'jpeg-hq',
    qualityNote: strictLossless
      ? 'JPEG 无损条件不满足，已回退为最高质量重编码（quality=100, 4:4:4）'
      : 'JPEG 最高质量重编码（quality=100, 4:4:4）；勾选严格无损可尝试 MCU 无损裁剪'
  };
}

export async function cropBuffer(input, spec, options = {}) {
  const meta = await sharp(input).metadata();
  if (!meta.width || !meta.height) throw new Error('无法读取图片尺寸');
  const format = meta.format;
  if (!SUPPORTED_FORMATS.has(format)) throw new Error(`暂不支持的图片格式：${format}`);
  let rect = resolveRectForImage(spec, meta.width, meta.height);

  if (format === 'jpeg' && options.strictLossless) {
    let info = null;
    try { info = inspectJpeg(input); } catch (err) { console.warn(`[pictool] 无法解析 JPEG MCU，回退高质量: ${err.message}`); }
    if (info) {
      const startX = Math.floor(rect.left / info.mcuWidth) * info.mcuWidth;
      const startY = Math.floor(rect.top / info.mcuHeight) * info.mcuHeight;
      const endX = Math.min(meta.width, Math.ceil((rect.left + rect.width) / info.mcuWidth) * info.mcuWidth);
      const endY = Math.min(meta.height, Math.ceil((rect.top + rect.height) / info.mcuHeight) * info.mcuHeight);
      rect = clampRect({ left: startX, top: startY, width: endX - startX, height: endY - startY }, meta.width, meta.height);
    }
  }

  let result;
  if (format === 'jpeg') {
    result = await cropJpeg(input, meta, rect, options);
  } else if (format === 'png') {
    result = {
      data: await sharp(input).extract(rect).png({ compressionLevel: 9 }).withMetadata().toBuffer(),
      method: 'png-lossless',
      qualityNote: 'PNG 无损裁剪，保留像素与元数据'
    };
  } else if (format === 'webp') {
    result = {
      data: await sharp(input).extract(rect).webp({ lossless: true, effort: 6 }).withMetadata().toBuffer(),
      method: 'webp-lossless',
      qualityNote: 'WebP 无损裁剪'
    };
  } else if (format === 'tiff') {
    result = {
      data: await sharp(input).extract(rect).tiff({ compression: 'lzw', predictor: 'horizontal' }).withMetadata().toBuffer(),
      method: 'tiff-lossless',
      qualityNote: 'TIFF 无损 LZW 裁剪'
    };
  } else if (format === 'gif') {
    result = {
      data: await sharp(input).extract(rect).gif({ effort: 8 }).toBuffer(),
      method: 'gif',
      qualityNote: 'GIF 裁剪（颜色表可能被重新优化）'
    };
  } else {
    result = {
      data: await sharp(input).extract(rect).heif({ compression: meta.compression || 'av1', lossless: true, effort: 4 }).withMetadata().toBuffer(),
      method: 'heif-lossless',
      qualityNote: 'HEIF/AVIF 无损裁剪'
    };
  }

  return {
    data: result.data,
    rect,
    source: { width: meta.width, height: meta.height, format },
    output: { width: rect.width, height: rect.height, format, extension: FORMAT_EXT[format] },
    method: result.method,
    qualityNote: result.qualityNote
  };
}

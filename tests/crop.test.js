import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { cropBuffer, resolveRectForImage } from '../src/crop.js';
import { losslessCropJpeg } from '../src/jpeg-lossless.js';

function makePattern(width, height, channels = 3) {
  const buf = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      buf[i] = (x * 7 + y * 3) % 256;
      buf[i + 1] = (x * x + y * 5) % 256;
      buf[i + 2] = (y * 11 + x * 5) % 256;
      if (channels === 4) buf[i + 3] = 255;
    }
  }
  return buf;
}

async function rawPixels(input, rect) {
  const { data } = await sharp(input).extract(rect).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return data;
}

test('resolveRectForImage: ratio 与 pixel 模式及边界', () => {
  assert.deepEqual(resolveRectForImage({ mode: 'ratio', rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 } }, 100, 200),
    { left: 10, top: 40, width: 50, height: 100 });
  assert.deepEqual(resolveRectForImage({ mode: 'pixel', rect: { x: -5, y: 10, width: 300, height: 50 } }, 100, 100),
    { left: 0, top: 10, width: 100, height: 50 });
  assert.throws(() => resolveRectForImage({ mode: 'ratio', rect: { x: 0, y: 0, width: 1.5, height: 0.5 } }, 100, 100), /范围/);
  assert.throws(() => resolveRectForImage({ mode: 'pixel', rect: { x: 0, y: 0, width: 0, height: 10 } }, 100, 100), /大于 0/);
  assert.throws(() => resolveRectForImage(null, 100, 100), /缺少裁剪区域/);
});

test('PNG / WebP / TIFF 裁剪保持像素无损', async () => {
  const w = 64, h = 48, raw = makePattern(w, h, 4);
  const rect = { left: 8, top: 6, width: 32, height: 24 };
  const spec = { mode: 'pixel', rect: { x: 8, y: 6, width: 32, height: 24 } };
  for (const [format, opts] of [
    ['png', {}],
    ['webp', { lossless: true }],
    ['tiff', { compression: 'lzw' }]
  ]) {
    const src = await sharp(raw, { raw: { width: w, height: h, channels: 4 } })[format](opts).toBuffer();
    const res = await cropBuffer(src, spec);
    assert.equal(res.output.width, rect.width);
    assert.equal(res.output.height, rect.height);
    assert.deepEqual(await rawPixels(res.data, { left: 0, top: 0, width: rect.width, height: rect.height }), await rawPixels(src, rect), format);
  }
});

test('JPEG 高质量裁剪输出尺寸与质量参数正确', async () => {
  const w = 97, h = 83, raw = makePattern(w, h);
  const src = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
  const spec = { mode: 'ratio', rect: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } };
  const res = await cropBuffer(src, spec);
  assert.equal(res.method, 'jpeg-hq');
  assert.equal(res.output.width, 77);
  assert.equal(res.output.height, 67);
  const meta = await sharp(res.data).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 77);
  assert.equal(meta.height, 67);
  assert.equal(meta.chromaSubsampling, '4:4:4');
});

test('JPEG 严格无损路径：可无损时像素完全一致，不可无损时安全回退', async () => {
  const w = 97, h = 83, raw = makePattern(w, h);
  const src = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
  const spec = { mode: 'ratio', rect: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } };
  const res = await cropBuffer(src, spec, { strictLossless: true });
  assert.ok(['jpeg-lossless', 'jpeg-hq'].includes(res.method));
  assert.ok(res.rect.width > 0 && res.rect.height > 0);
  const outMeta = await sharp(res.data).metadata();
  assert.equal(outMeta.width, res.output.width);
  assert.equal(outMeta.height, res.output.height);
  if (res.method === 'jpeg-lossless') {
    assert.deepEqual(await rawPixels(res.data, { left: 0, top: 0, width: res.output.width, height: res.output.height }), await rawPixels(src, res.rect));
  }
  // progressive JPEG 不能无损 DCT 裁剪，但必须能正常回退并给出正确尺寸
  const prog = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 80, progressive: true }).toBuffer();
  const res2 = await cropBuffer(prog, spec, { strictLossless: true });
  assert.equal(res2.method, 'jpeg-hq');
  assert.equal(res2.output.width, 77);
  assert.equal(res2.output.height, 67);
});

test('losslessCropJpeg 对越界区域返回 null', () => {
  const tiny = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  assert.equal(losslessCropJpeg(tiny, { left: 0, top: 0, width: 1, height: 1 }), null);
});

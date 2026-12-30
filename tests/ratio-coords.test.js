import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { cropBuffer } from '../src/crop.js';

// 回归测试：前端 ratio 模式输入框为百分比，getSpec 必须先除以 100 再发给后端
// 若前端漏转换，会出现 width=80（即 8000%）导致裁剪报错或框选异常
test('ratio 坐标 0~1 小数：80% 应裁剪出 960x640', async () => {
  const w = 1200, h = 800;
  const buf = Buffer.alloc(w * h * 3);
  for (let i = 0; i < buf.length; i += 3) { buf[i] = (i * 7) % 256; buf[i + 1] = (i * 3) % 256; buf[i + 2] = (i * 11) % 256; }
  const src = await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();

  const r = await cropBuffer(src, { mode: 'ratio', rect: { x: 0.10, y: 0.10, width: 0.80, height: 0.80 } });
  assert.equal(r.output.width, 960);
  assert.equal(r.output.height, 640);
  assert.deepEqual(r.rect, { left: 120, top: 80, width: 960, height: 640 });
});

test('ratio 坐标超过 1（前端漏除以 100 的典型错误值）必须被拒绝', async () => {
  const src = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).png().toBuffer();
  await assert.rejects(
    cropBuffer(src, { mode: 'ratio', rect: { x: 0, y: 0, width: 80, height: 80 } }),
    /0%~100%|范围/
  );
});

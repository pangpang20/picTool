import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createApp } from '../src/server.js';

async function makePng(width, height) {
  const buf = Buffer.alloc(width * height * 3);
  for (let i = 0; i < buf.length; i += 3) {
    buf[i] = (i * 7) % 256;
    buf[i + 1] = (i * 3) % 256;
    buf[i + 2] = (i * 11) % 256;
  }
  return sharp(buf, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

test('API 端到端：批量上传、裁剪、覆盖原文件、另存 ZIP', async (t) => {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);

  const session = await fetch(`${base}/api/session`, { method: 'POST' }).then((r) => r.json());
  assert.match(session.sessionId, /^[a-f0-9]{24}$/);
  const sid = session.sessionId;

  const form = new FormData();
  form.append('files', new Blob([await makePng(100, 80)], { type: 'image/png' }), 'a.png');
  form.append('files', new Blob([await makePng(120, 60)], { type: 'image/png' }), 'b.png');
  const up = await fetch(`${base}/api/session/${sid}/files`, { method: 'POST', body: form }).then((r) => r.json());
  assert.equal(up.items.length, 2);
  assert.equal(up.items[0].width, 100);

  const cropRes = await fetch(`${base}/api/session/${sid}/crop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spec: { mode: 'ratio', rect: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } },
      items: up.items.map((i) => i.id)
    })
  }).then((r) => r.json());
  assert.equal(cropRes.results.length, 2);
  assert.ok(cropRes.results.every((r) => r.ok));
  assert.equal(cropRes.results[0].width, 50);
  assert.equal(cropRes.results[0].height, 40);
  assert.equal(cropRes.results[1].width, 60);
  assert.equal(cropRes.results[1].height, 30);

  const croppedBuf = Buffer.from(await fetch(`${base}/api/session/${sid}/files/${up.items[0].id}/cropped?download=1`).then((r) => r.arrayBuffer()));
  const croppedMeta = await sharp(croppedBuf).metadata();
  assert.equal(croppedMeta.width, 50);
  assert.equal(croppedMeta.height, 40);

  const zipCropped = Buffer.from(await fetch(`${base}/api/session/${sid}/download-zip`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: up.items.map((i) => i.id), mode: 'cropped' })
  }).then((r) => r.arrayBuffer()));
  assert.equal(zipCropped.subarray(0, 2).toString(), 'PK');

  const overwrite = await fetch(`${base}/api/session/${sid}/apply-original`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: [up.items[0].id] })
  }).then((r) => r.json());
  assert.equal(overwrite.count, 1);
  const meta = await fetch(`${base}/api/session/${sid}`).then((r) => r.json());
  assert.equal(meta.items[0].width, 50);
  assert.equal(meta.items[0].cropped, null);

  const del = await fetch(`${base}/api/session/${sid}/files/${up.items[1].id}`, { method: 'DELETE' }).then((r) => r.json());
  assert.equal(del.ok, true);
  const after = await fetch(`${base}/api/session/${sid}`).then((r) => r.json());
  assert.equal(after.items.length, 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

test('预览框选具备遮罩、高亮边框与尺寸标签元素', () => {
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  for (const id of ['selection-shade', 'selection-hole', 'selection-box', 'selection-size']) {
    assert.ok(html.includes(`id="${id}"`), `缺少 ${id}`);
  }
  assert.match(css, /\.selection-box\s*\{[^}]*border:\s*2px solid/);
  assert.match(css, /\.selection-hole\s*\{[^}]*box-shadow/);
  assert.match(css, /\.selection-box\.dragging\s*\{/);
  assert.match(js, /shade\.classList\.remove\('hidden'\)/);
  assert.match(js, /sizeLabel\.textContent/);
});

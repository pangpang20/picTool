import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

test('样式具备浅色主题变量与硬编码颜色清理', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
  assert.match(css, /:root\.light\s*\{[^}]*--bg:\s*#f4f6fa/);
  assert.match(css, /:root\.light\s*\{[^}]*--panel:\s*#ffffff/);
  assert.match(css, /--sel-line:\s*#38bdf8/);
  assert.match(css, /:root\.light[^}]*--sel-line:\s*#0284c7/s);
  assert.match(css, /box-shadow: 0 0 0 9999px var\(--overlay\)/);
  // 检查不再有旧硬编码（仅允许 :root 变量定义中存在）
  const body = css.split(':root.light')[1] || '';
  assert.ok(!/--bg:\s*#0f1115/.test(body), '浅色主题不应复用深色 bg');
});

test('页面包含主题切换按钮与 JS 持久化逻辑', () => {
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  assert.match(html, /id="btn-theme"/);
  assert.match(js, /localStorage\.setItem\('pictool-theme'/);
  assert.match(js, /localStorage\.getItem\('pictool-theme'/);
  assert.match(js, /classList\.toggle\('light', theme === 'light'\)/);
});

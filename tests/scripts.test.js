import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

test('start.bat 具备启动、依赖检查与 PID 记录逻辑', () => {
  const s = fs.readFileSync(path.join(root, 'start.bat'), 'utf8');
  for (const key of ['set "PORT=23801"', 'npm install', 'src/server.js', 'pictool.out.log', 'pictool.pid', '/api/health', 'start "" http://localhost']) {
    assert.ok(s.includes(key), `start.bat 缺少 ${key}`);
  }
  assert.match(s, /if not exist "node_modules\\"/);
  assert.match(s, /HTTP_CODE.*200/);
});

test('stop.bat 具备 PID 校验与安全停止逻辑', () => {
  const s = fs.readFileSync(path.join(root, 'stop.bat'), 'utf8');
  for (const key of ['PID_FILE', 'set "PORT=23801"', 'taskkill /PID', 'EncodedCommand', 'del /q "%PID_FILE%"']) {
    assert.ok(s.includes(key), `stop.bat 缺少 ${key}`);
  }
  const m = s.match(/set "PS_FIND=([A-Za-z0-9+/=]+)"/) || s.match(/EncodedCommand ([A-Za-z0-9+/=]+)/);
  assert.ok(m, 'stop.bat 应包含 EncodedCommand');
  const ps = Buffer.from(m[1], 'base64').toString('utf16le');
  assert.match(ps, /picTool/);
  assert.match(ps, /CommandLine/);
});

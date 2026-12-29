import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import sharp from 'sharp';

const ROOT = path.join(os.tmpdir(), 'pictool-sessions');
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export function sessionDir(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('无效的会话 ID');
  return path.join(ROOT, id);
}

export async function createSession() {
  const id = crypto.randomBytes(12).toString('hex');
  const dir = sessionDir(id);
  await fs.mkdir(path.join(dir, 'originals'), { recursive: true });
  await fs.mkdir(path.join(dir, 'cropped'), { recursive: true });
  await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ createdAt: Date.now(), items: [] }), 'utf8');
  return id;
}

export async function readMeta(id) {
  try {
    return JSON.parse(await fs.readFile(path.join(sessionDir(id), 'meta.json'), 'utf8'));
  } catch {
    throw new Error('会话不存在或已过期');
  }
}

export async function writeMeta(id, meta) {
  await fs.writeFile(path.join(sessionDir(id), 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
}

export async function addFiles(id, files) {
  const meta = await readMeta(id);
  const dir = sessionDir(id);
  const added = [];
  for (const file of files) {
    const itemId = crypto.randomBytes(8).toString('hex');
    const safeName = path.basename(file.originalname).replace(/[\x00-\x1f]/g, '') || 'image';
    const ext = path.extname(safeName) || '.img';
    const storedName = itemId + ext.toLowerCase();
    const dest = path.join(dir, 'originals', storedName);
    await fs.writeFile(dest, file.buffer);
    let info;
    try {
      const m = await sharp(file.buffer).metadata();
      info = { width: m.width, height: m.height, format: m.format };
    } catch (err) {
      await fs.unlink(dest).catch(() => {});
      throw new Error(`无法解析图片 ${safeName}：${err.message}`);
    }
    const item = {
      id: itemId,
      name: safeName,
      originalName: safeName,
      storedName,
      size: file.buffer.length,
      width: info.width,
      height: info.height,
      format: info.format,
      cropped: null
    };
    meta.items.push(item);
    added.push(item);
  }
  await writeMeta(id, meta);
  return added;
}

export async function removeItem(id, itemId) {
  const meta = await readMeta(id);
  const idx = meta.items.findIndex((i) => i.id === itemId);
  if (idx < 0) return false;
  const [item] = meta.items.splice(idx, 1);
  const dir = sessionDir(id);
  await fs.unlink(path.join(dir, 'originals', item.storedName)).catch(() => {});
  if (item.cropped) {
    await fs.unlink(path.join(dir, 'cropped', item.cropped.storedName)).catch(() => {});
  }
  await writeMeta(id, meta);
  return true;
}

export async function saveCropped(id, itemId, cropResult) {
  const meta = await readMeta(id);
  const item = meta.items.find((i) => i.id === itemId);
  if (!item) throw new Error('图片不存在');
  const dir = sessionDir(id);
  if (item.cropped) {
    await fs.unlink(path.join(dir, 'cropped', item.cropped.storedName)).catch(() => {});
  }
  const storedName = `${itemId}-crop.${cropResult.output.extension}`;
  await fs.writeFile(path.join(dir, 'cropped', storedName), cropResult.data);
  item.cropped = {
    storedName,
    width: cropResult.output.width,
    height: cropResult.output.height,
    size: cropResult.data.length,
    method: cropResult.method,
    qualityNote: cropResult.qualityNote,
    rect: cropResult.rect,
    updatedAt: Date.now()
  };
  await writeMeta(id, meta);
  return item;
}

export async function cleanupExpired() {
  try {
    const entries = await fs.readdir(ROOT, { withFileTypes: true });
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = path.join(ROOT, entry.name, 'meta.json');
      try {
        const meta = JSON.parse(await fs.readFile(file, 'utf8'));
        if (now - meta.createdAt > SESSION_TTL_MS) {
          await fs.rm(path.join(ROOT, entry.name), { recursive: true, force: true });
        }
      } catch {
        // 忽略损坏或已删除的会话
      }
    }
  } catch {
    // 根目录不存在时忽略
  }
}

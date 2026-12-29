import express from 'express';
import multer from 'multer';
import { ZipArchive } from 'archiver';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cropBuffer, SUPPORTED_FORMATS } from './crop.js';
import { createSession, readMeta, addFiles, removeItem, saveCropped, sessionDir, cleanupExpired } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 100 }
});

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) console.log(`[pictool] ${req.method} ${req.path}`);
    next();
  });

  app.use(express.static(PUBLIC_DIR));

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.post('/api/session', async (req, res, next) => {
    try {
      await cleanupExpired();
      const id = await createSession();
      console.log(`[pictool] 新建会话 ${id}`);
      res.json({ sessionId: id });
    } catch (err) { next(err); }
  });

  app.get('/api/session/:id', async (req, res, next) => {
    try {
      const meta = await readMeta(req.params.id);
      res.json(meta);
    } catch (err) { next(err); }
  });

  app.post('/api/session/:id/files', upload.array('files', 100), async (req, res, next) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ error: '请选择至少一张图片' });
      }
      const items = await addFiles(req.params.id, req.files);
      console.log(`[pictool] 上传 ${items.length} 张图片到会话 ${req.params.id}`);
      res.json({ items });
    } catch (err) { next(err); }
  });

  app.delete('/api/session/:id/files/:itemId', async (req, res, next) => {
    try {
      const ok = await removeItem(req.params.id, req.params.itemId);
      if (!ok) return res.status(404).json({ error: '图片不存在' });
      console.log(`[pictool] 删除图片 ${req.params.itemId}`);
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  app.get('/api/session/:id/files/:itemId/original', async (req, res, next) => {
    try {
      const meta = await readMeta(req.params.id);
      const item = meta.items.find((i) => i.id === req.params.itemId);
      if (!item) return res.status(404).json({ error: '图片不存在' });
      const file = path.join(sessionDir(req.params.id), 'originals', item.storedName);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(file);
    } catch (err) { next(err); }
  });

  app.get('/api/session/:id/files/:itemId/cropped', async (req, res, next) => {
    try {
      const meta = await readMeta(req.params.id);
      const item = meta.items.find((i) => i.id === req.params.itemId);
      if (!item || !item.cropped) return res.status(404).json({ error: '尚未裁剪该文件' });
      if (req.query.download === '1') {
        const ext = path.extname(item.cropped.storedName);
        const base = path.basename(item.name, path.extname(item.name));
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(base + '-crop' + ext)}`);
      }
      const file = path.join(sessionDir(req.params.id), 'cropped', item.cropped.storedName);
      res.sendFile(file);
    } catch (err) { next(err); }
  });

  app.post('/api/session/:id/crop', async (req, res, next) => {
    try {
      const { spec, items, strictLossless = false } = req.body || {};
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: '请选择要裁剪的图片' });
      }
      const meta = await readMeta(req.params.id);
      const dir = sessionDir(req.params.id);
      const results = [];
      for (const itemId of items) {
        const item = meta.items.find((i) => i.id === itemId);
        if (!item) {
          results.push({ id: itemId, error: '图片不存在' });
          continue;
        }
        try {
          const input = await fs.promises.readFile(path.join(dir, 'originals', item.storedName));
          const result = await cropBuffer(input, spec, { strictLossless });
          const updated = await saveCropped(req.params.id, itemId, result);
          results.push({
            id: itemId,
            ok: true,
            method: result.method,
            qualityNote: result.qualityNote,
            width: result.output.width,
            height: result.output.height,
            size: result.data.length,
            cropped: updated.cropped
          });
          console.log(`[pictool] 裁剪 ${item.name} ${result.rect.width}x${result.rect.height} 方式=${result.method}`);
        } catch (err) {
          console.error(`[pictool] 裁剪失败 ${item.name}: ${err.message}`);
          results.push({ id: itemId, error: err.message });
        }
      }
      res.json({ results });
    } catch (err) { next(err); }
  });

  app.post('/api/session/:id/apply-original', async (req, res, next) => {
    try {
      const { items } = req.body || {};
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: '请选择要覆盖原文件的图片' });
      }
      const meta = await readMeta(req.params.id);
      const dir = sessionDir(req.params.id);
      let count = 0;
      for (const itemId of items) {
        const item = meta.items.find((i) => i.id === itemId);
        if (!item || !item.cropped) continue;
        const src = path.join(dir, 'cropped', item.cropped.storedName);
        const dst = path.join(dir, 'originals', item.storedName);
        const data = await fs.promises.readFile(src);
        await fs.promises.writeFile(dst, data);
        item.width = item.cropped.width;
        item.height = item.cropped.height;
        item.size = item.cropped.size;
        item.cropped = null;
        count++;
        console.log(`[pictool] 覆盖原文件 ${item.name}`);
      }
      await (await import('./store.js')).writeMeta(req.params.id, meta);
      res.json({ ok: true, count });
    } catch (err) { next(err); }
  });

  app.post('/api/session/:id/download-zip', async (req, res, next) => {
    try {
      const { items, mode = 'cropped' } = req.body || {};
      const meta = await readMeta(req.params.id);
      const dir = sessionDir(req.params.id);
      const selected = meta.items.filter((i) =>
        (!Array.isArray(items) || items.length === 0 || items.includes(i.id)) &&
        (mode === 'original' || i.cropped)
      );
      if (selected.length === 0) return res.status(400).json({ error: '没有可打包的图片' });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent('pictool-' + req.params.id + '.zip')}`);
      const archive = new ZipArchive({ zlib: { level: 6 } });
      archive.on('error', (err) => next(err));
      archive.pipe(res);
      const usedNames = new Set();
      for (const item of selected) {
        const isCropped = mode === 'cropped';
        const file = isCropped
          ? path.join(dir, 'cropped', item.cropped.storedName)
          : path.join(dir, 'originals', item.storedName);
        const ext = path.extname(isCropped ? item.cropped.storedName : item.storedName);
        const base = path.basename(item.name, path.extname(item.name));
        let name = (isCropped ? `${base}-crop${ext}` : `${base}${ext}`);
        let n = 2;
        while (usedNames.has(name)) {
          name = (isCropped ? `${base}-crop-${n}${ext}` : `${base}-${n}${ext}`);
          n++;
        }
        usedNames.add(name);
        archive.file(file, { name });
      }
      await archive.finalize();
    } catch (err) { next(err); }
  });

  app.use((err, req, res, next) => {
    console.error('[pictool] 错误:', err.message);
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? '单张图片不能超过 50MB' : err.message });
    }
    const status = /不存在|过期/.test(err.message) ? 404 : 400;
    res.status(status).json({ error: err.message || '服务器内部错误' });
  });

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 23801;
  createApp().listen(port, () => console.log(`[pictool] 服务已启动: http://localhost:${port}`));
}

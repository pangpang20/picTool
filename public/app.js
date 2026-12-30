const $ = (id) => document.getElementById(id);
const state = {
  sessionId: null,
  items: [],
  activeId: null,
  selected: new Set(),
  img: null,
  displayScale: 1,
  dragging: false,
  dragStart: null,
  dragCurrent: null
};

function log(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'log-line ' + kind;
  el.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  $('log').appendChild(el);
  $('log').scrollTop = $('log').scrollHeight;
}

function status(msg) { $('status').textContent = msg; }

async function api(url, options = {}) {
  const res = await fetch(url, options);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.blob();
  if (!res.ok) throw new Error(data.error || `请求失败 ${res.status}`);
  return data;
}

async function initSession() {
  const r = await api('/api/session', { method: 'POST' });
  state.sessionId = r.sessionId;
  log(`会话已建立：${r.sessionId}`, 'ok');
  status('会话已就绪，请上传图片');
}

function selectedIds() {
  return state.items.filter((i) => state.selected.has(i.id)).map((i) => i.id);
}

function renderList() {
  $('img-count').textContent = String(state.items.length);
  const list = $('file-list');
  list.innerHTML = '';
  if (state.items.length === 0) {
    list.innerHTML = '<div class="empty-hint">拖放图片到此处，或点击右上角「批量上传图片」<br>支持 JPG / PNG / WebP / TIFF / GIF / HEIF</div>';
  }
  for (const item of state.items) {
    const row = document.createElement('div');
    row.className = 'file-item' + (state.activeId === item.id ? ' active' : '');
    row.dataset.id = item.id;
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.selected.has(item.id);
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      if (cb.checked) state.selected.add(item.id);
      else state.selected.delete(item.id);
      updateButtons();
    });
    const thumb = document.createElement('img');
    thumb.className = 'thumb';
    thumb.src = `/api/session/${state.sessionId}/files/${item.id}/original?t=${item.cropped?.updatedAt || 0}`;
    const meta = document.createElement('div');
    meta.className = 'file-meta';
    const name = document.createElement('div');
    name.className = 'file-name';
    name.textContent = item.name;
    name.title = item.name;
    const sub = document.createElement('div');
    sub.className = 'file-sub';
    sub.textContent = `${item.width}×${item.height} · ${(item.size / 1024).toFixed(0)} KB`;
    meta.append(name, sub);
    row.append(cb, thumb, meta);
    if (item.cropped) {
      const tag = document.createElement('span');
      tag.className = 'file-tag';
      tag.textContent = '已裁剪';
      row.append(tag);
    }
    row.addEventListener('click', () => selectActive(item.id));
    list.appendChild(row);
  }
  updateButtons();
}

function updateButtons() {
  const n = selectedIds().length;
  const hasAny = state.items.length > 0;
  const hasCropped = state.items.some((i) => state.selected.has(i.id) && i.cropped);
  $('btn-crop').disabled = n === 0;
  $('btn-save-as').disabled = !hasCropped;
  $('btn-save-originals').disabled = !hasAny;
  $('btn-overwrite').disabled = !hasCropped;
  $('btn-remove').disabled = n === 0;
}

function getSpec() {
  const mode = $('mode').value;
  const raw = {
    x: Number($('sel-x').value),
    y: Number($('sel-y').value),
    width: Number($('sel-w').value),
    height: Number($('sel-h').value)
  };
  if ([raw.x, raw.y, raw.width, raw.height].some((v) => !Number.isFinite(v))) {
    throw new Error('请输入有效的裁剪坐标');
  }
  if (mode === 'ratio') {
    // 输入框为百分比（0~100），发送给后端前转换为 0~1 小数
    const rect = { x: raw.x / 100, y: raw.y / 100, width: raw.width / 100, height: raw.height / 100 };
    if (rect.width <= 0 || rect.height <= 0) throw new Error('比例宽高必须大于 0');
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > 1.0001 || rect.y + rect.height > 1.0001) {
      throw new Error('比例区域必须在 0~100% 范围内');
    }
    return { mode, rect };
  }
  if (raw.width <= 0 || raw.height <= 0) throw new Error('像素宽高必须大于 0');
  return { mode, rect: raw };
}

function drawSelection() {
  const wrap = $('canvas-wrap');
  const box = $('selection-box');
  const shade = $('selection-shade');
  const hole = $('selection-hole');
  const sizeLabel = $('selection-size');
  if (!state.img || !wrap) return;
  const spec = getSpec();
  const imgW = state.img.naturalWidth;
  const imgH = state.img.naturalHeight;
  let left, top, width, height;
  if (spec.mode === 'ratio') {
    // getSpec 已将百分比换算为 0~1 小数，直接乘图片尺寸得到像素
    left = spec.rect.x * imgW;
    top = spec.rect.y * imgH;
    width = spec.rect.width * imgW;
    height = spec.rect.height * imgH;
  } else {
    left = spec.rect.x;
    top = spec.rect.y;
    width = spec.rect.width;
    height = spec.rect.height;
  }
  left = Math.max(0, Math.min(imgW - 1, left));
  top = Math.max(0, Math.min(imgH - 1, top));
  width = Math.max(1, Math.min(imgW - left, width));
  height = Math.max(1, Math.min(imgH - top, height));
  const s = state.displayScale;
  const px = left * s;
  const py = top * s;
  const pw = width * s;
  const ph = height * s;

  // 遮罩孔：被框选区域保持原亮度，框外压暗，形成清晰对比
  shade.classList.remove('hidden');
  shade.style.width = (imgW * s) + 'px';
  shade.style.height = (imgH * s) + 'px';
  hole.style.left = px + 'px';
  hole.style.top = py + 'px';
  hole.style.width = pw + 'px';
  hole.style.height = ph + 'px';

  box.style.left = px + 'px';
  box.style.top = py + 'px';
  box.style.width = pw + 'px';
  box.style.height = ph + 'px';
  box.classList.toggle('dragging', state.dragging);
  box.classList.toggle('near-top', py < 28);
  sizeLabel.textContent = `${Math.round(left)},${Math.round(top)}  ${Math.round(width)}×${Math.round(height)} px`;
  box.classList.remove('hidden');
}

async function selectActive(id) {
  state.activeId = id;
  renderList();
  const item = state.items.find((i) => i.id === id);
  if (!item) return;
  const img = new Image();
  img.onload = () => {
    state.img = img;
    const canvas = $('preview-canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const maxW = Math.max(200, $('drop-zone').clientWidth - 40);
    const maxH = Math.max(200, $('drop-zone').clientHeight - 40);
    const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    canvas.style.width = (img.naturalWidth * scale) + 'px';
    canvas.style.height = (img.naturalHeight * scale) + 'px';
    state.displayScale = scale;
    $('canvas-wrap').classList.remove('hidden');
    $('preview-empty').classList.add('hidden');
    if ($('mode').value === 'pixel') {
      $('sel-w').value = img.naturalWidth;
      $('sel-h').value = img.naturalHeight;
    }
    drawSelection();
    status(`预览：${item.name}（${item.width}×${item.height}），拖动可框选`);
  };
  img.onerror = () => log(`预览加载失败：${item.name}`, 'err');
  img.src = `/api/session/${state.sessionId}/files/${id}/original?t=${item.cropped?.updatedAt || 0}`;
}

function canvasCoords(e) {
  const rect = $('preview-canvas').getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(state.img.naturalWidth, (e.clientX - rect.left) / state.displayScale)),
    y: Math.max(0, Math.min(state.img.naturalHeight, (e.clientY - rect.top) / state.displayScale))
  };
}

function setFieldsFromDrag(a, b) {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const width = Math.max(1, Math.abs(b.x - a.x));
  const height = Math.max(1, Math.abs(b.y - a.y));
  if ($('mode').value === 'ratio') {
    $('sel-x').value = (left / state.img.naturalWidth * 100).toFixed(2);
    $('sel-y').value = (top / state.img.naturalHeight * 100).toFixed(2);
    $('sel-w').value = (width / state.img.naturalWidth * 100).toFixed(2);
    $('sel-h').value = (height / state.img.naturalHeight * 100).toFixed(2);
  } else {
    $('sel-x').value = Math.round(left);
    $('sel-y').value = Math.round(top);
    $('sel-w').value = Math.round(width);
    $('sel-h').value = Math.round(height);
  }
  drawSelection();
}

async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (!state.sessionId) await initSession();
  const form = new FormData();
  for (const f of files) form.append('files', f);
  status(`正在上传 ${files.length} 张图片…`);
  try {
    const r = await api(`/api/session/${state.sessionId}/files`, { method: 'POST', body: form });
    state.items.push(...r.items);
    for (const item of r.items) state.selected.add(item.id);
    if (!state.activeId && r.items.length) state.activeId = r.items[0].id;
    renderList();
    log(`上传成功 ${r.items.length} 张图片`, 'ok');
    if (state.activeId) await selectActive(state.activeId);
  } catch (err) {
    log(`上传失败：${err.message}`, 'err');
    status(`上传失败：${err.message}`);
  }
}

async function downloadZip(mode) {
  const ids = selectedIds();
  if (!ids.length) return;
  status('正在打包 ZIP…');
  try {
    const blob = await api(`/api/session/${state.sessionId}/download-zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: ids, mode })
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = mode === 'cropped' ? 'pictool-cropped.zip' : 'pictool-originals.zip';
    a.click();
    URL.revokeObjectURL(url);
    log(`已导出 ZIP（${mode === 'cropped' ? '裁剪结果' : '当前原图'}）`, 'ok');
    status('ZIP 导出完成');
  } catch (err) {
    log(`导出失败：${err.message}`, 'err');
    status(`导出失败：${err.message}`);
  }
}

function bindEvents() {
  $('btn-upload').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (e) => { uploadFiles(e.target.files); e.target.value = ''; });
  $('btn-select-all').addEventListener('click', () => {
    if (state.selected.size === state.items.length) state.selected.clear();
    else state.items.forEach((i) => state.selected.add(i.id));
    renderList();
  });
  $('btn-remove').addEventListener('click', async () => {
    const ids = selectedIds();
    for (const id of ids) {
      await api(`/api/session/${state.sessionId}/files/${id}`, { method: 'DELETE' }).catch(() => {});
      state.selected.delete(id);
    }
    state.items = state.items.filter((i) => !ids.includes(i.id));
    if (!state.items.find((i) => i.id === state.activeId)) {
      state.activeId = state.items[0]?.id || null;
      state.img = null;
      $('canvas-wrap').classList.add('hidden');
      $('preview-empty').classList.remove('hidden');
    }
    renderList();
    if (state.activeId) await selectActive(state.activeId);
    log(`已删除 ${ids.length} 张图片`, 'ok');
  });
  $('btn-clear').addEventListener('click', async () => {
    state.selected = new Set(state.items.map((i) => i.id));
    $('btn-remove').click();
  });

  $('mode').addEventListener('change', () => {
    const pixel = $('mode').value === 'pixel';
    $('unit-hint').textContent = pixel ? 'px' : '%';
    if (pixel && state.img) {
      $('sel-x').value = 0; $('sel-y').value = 0;
      $('sel-w').value = state.img.naturalWidth; $('sel-h').value = state.img.naturalHeight;
    } else if (!pixel) {
      $('sel-x').value = 10; $('sel-y').value = 10; $('sel-w').value = 80; $('sel-h').value = 80;
    }
    drawSelection();
  });
  ['sel-x', 'sel-y', 'sel-w', 'sel-h'].forEach((id) => $(id).addEventListener('input', drawSelection));
  $('btn-reset-sel').addEventListener('click', () => {
    if ($('mode').value === 'ratio') {
      $('sel-x').value = 0; $('sel-y').value = 0; $('sel-w').value = 100; $('sel-h').value = 100;
    } else if (state.img) {
      $('sel-x').value = 0; $('sel-y').value = 0;
      $('sel-w').value = state.img.naturalWidth; $('sel-h').value = state.img.naturalHeight;
    }
    drawSelection();
  });

  const canvas = $('preview-canvas');
  canvas.addEventListener('mousedown', (e) => {
    if (!state.img) return;
    state.dragging = true;
    state.dragStart = canvasCoords(e);
    state.dragCurrent = state.dragStart;
  });
  window.addEventListener('mousemove', (e) => {
    if (!state.dragging) return;
    state.dragCurrent = canvasCoords(e);
    setFieldsFromDrag(state.dragStart, state.dragCurrent);
  });
  window.addEventListener('mouseup', () => { if (state.dragging) { state.dragging = false; drawSelection(); } });

  $('drop-zone').addEventListener('dragover', (e) => { e.preventDefault(); $('drop-zone').classList.add('dragover'); });
  $('drop-zone').addEventListener('dragleave', () => $('drop-zone').classList.remove('dragover'));
  $('drop-zone').addEventListener('drop', (e) => {
    e.preventDefault();
    $('drop-zone').classList.remove('dragover');
    uploadFiles(e.dataTransfer.files);
  });

  $('btn-crop').addEventListener('click', async () => {
    const ids = selectedIds();
    if (!ids.length) return;
    let spec;
    try { spec = getSpec(); } catch (err) { status(err.message); return; }
    const strictLossless = $('quality-mode').value === 'lossless';
    $('btn-crop').disabled = true;
    status(`正在裁剪 ${ids.length} 张图片…`);
    try {
      const r = await api(`/api/session/${state.sessionId}/crop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec, items: ids, strictLossless })
      });
      for (const res of r.results) {
        const item = state.items.find((i) => i.id === res.id);
        if (res.ok) {
          item.cropped = res.cropped;
          log(`✓ ${item.name} → ${res.width}×${res.height}｜${res.qualityNote}`, 'ok');
        } else {
          log(`✗ ${item?.name || res.id}：${res.error}`, 'err');
        }
      }
      renderList();
      if (state.activeId) await selectActive(state.activeId);
      const ok = r.results.filter((x) => x.ok).length;
      status(`裁剪完成：成功 ${ok} / ${ids.length}`);
    } catch (err) {
      log(`裁剪请求失败：${err.message}`, 'err');
      status(`裁剪失败：${err.message}`);
    } finally {
      updateButtons();
    }
  });

  $('btn-overwrite').addEventListener('click', async () => {
    const ids = state.items.filter((i) => state.selected.has(i.id) && i.cropped).map((i) => i.id);
    if (!ids.length) return;
    if (!confirm(`确定用裁剪结果覆盖 ${ids.length} 个原文件吗？覆盖后无法恢复原始图像。`)) return;
    status('正在覆盖原文件…');
    try {
      const r = await api(`/api/session/${state.sessionId}/apply-original`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: ids })
      });
      for (const id of ids) {
        const item = state.items.find((i) => i.id === id);
        item.width = item.cropped.width; item.height = item.cropped.height;
        item.size = item.cropped.size; item.cropped = null;
      }
      log(`已覆盖 ${r.count} 个原文件`, 'ok');
      renderList();
      if (state.activeId) await selectActive(state.activeId);
      status(`已覆盖 ${r.count} 个原文件`);
    } catch (err) {
      log(`覆盖失败：${err.message}`, 'err');
      status(`覆盖失败：${err.message}`);
    }
  });

  $('btn-save-as').addEventListener('click', () => downloadZip('cropped'));
  $('btn-save-originals').addEventListener('click', () => downloadZip('original'));
  window.addEventListener('resize', () => { if (state.activeId) selectActive(state.activeId); });
}

function initTheme() {
  const saved = localStorage.getItem('pictool-theme') || 'dark';
  applyTheme(saved);
}

function applyTheme(theme) {
  document.documentElement.classList.toggle('light', theme === 'light');
  const btn = $('btn-theme');
  if (btn) {
    btn.textContent = theme === 'light' ? '☀️ 浅色' : '🌙 深色';
    btn.title = theme === 'light' ? '切换到深色主题' : '切换到浅色主题';
  }
  localStorage.setItem('pictool-theme', theme);
}

(async () => {
  initTheme();
  $('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.classList.contains('light') ? 'dark' : 'light';
    applyTheme(next);
    log(`已切换为${next === 'light' ? '浅色' : '深色'}主题`);
  });
  bindEvents();
  try { await initSession(); } catch (err) { log(`初始化失败：${err.message}`, 'err'); status(err.message); }
})();

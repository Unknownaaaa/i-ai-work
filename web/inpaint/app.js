/* 涂抹重绘 /inpaint
 *
 * 画布：一个 <img> 撑开尺寸，上面盖一个同像素尺寸的 <canvas> 做涂抹层。
 * 导出时把涂抹层转成「白色不透明 + 背景透明」的 PNG —— 后端按 alpha 阈值取选区。
 * 千万不要直接传彩色涂抹层：后端遇到 alpha 全不透明会用亮度判，粉红亮度不足会被判成全黑。
 */
const $ = (id) => document.getElementById(id);

const state = {
  opt: null,
  src: null,          // { blob, w, h, name }
  tool: 'brush',
  drawing: false,
  last: null,
  undo: [],
  seedValue: -1,
};

/* ---------- 小工具 ---------- */

function num(v, dflt) {
  const n = parseInt(String(v).trim(), 10);
  return Number.isFinite(n) ? n : dflt;
}

function fmtParams(p) {
  if (!p) return '';
  const bits = [];
  if (p.denoise != null) bits.push(`denoise ${Number(p.denoise).toFixed(2)}`);
  if (p.steps) bits.push(`${p.steps} 步`);
  if (p.cfg) bits.push(`cfg ${p.cfg}`);
  if (p.source_size) bits.push(p.source_size);
  return bits.join(' · ');
}

function setStatus(text, isErr) {
  const el = $('status');
  el.textContent = text || '';
  el.style.color = isErr ? 'var(--err)' : 'var(--muted)';
}

/* ---------- 载入原图 ---------- */

function loadAsSource(blob, name) {
  const url = URL.createObjectURL(blob);
  const img = $('srcImg');
  img.onload = () => {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const cv = $('paint');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    state.src = { blob, w, h, name: name || 'source.png' };
    state.undo = [];
    state.last = null;
    $('stage').classList.remove('empty');
    $('srcName').textContent = `${name || 'source'} · ${w}×${h}`;
    $('srcbar').style.display = 'flex';
    $('canvasHint').textContent = `${w}×${h} · 涂哪儿改哪儿`;
    paintPct();
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    setStatus('这张图读不出来', true);
    URL.revokeObjectURL(url);
  };
  img.src = url;
}

async function pickFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setStatus('请选图片文件', true);
    return;
  }
  loadAsSource(file, file.name);
  setStatus('');
}

/* ---------- 涂抹 ---------- */

function canvasPoint(ev) {
  const cv = $('paint');
  const r = cv.getBoundingClientRect();
  return {
    x: (ev.clientX - r.left) * (cv.width / r.width),
    y: (ev.clientY - r.top) * (cv.height / r.height),
    scale: cv.width / r.width,
  };
}

function pushUndo() {
  const cv = $('paint');
  try {
    state.undo.push(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height));
  } catch (e) {
    return;
  }
  if (state.undo.length > 8) state.undo.shift();
}

function strokeTo(ev) {
  const cv = $('paint');
  const ctx = cv.getContext('2d');
  const p = canvasPoint(ev);
  const width = Math.max(1, num($('brush').value, 48) * p.scale);
  ctx.globalCompositeOperation = state.tool === 'eraser' ? 'destination-out' : 'source-over';
  ctx.strokeStyle = 'rgba(255, 64, 120, 1)';
  ctx.fillStyle = 'rgba(255, 64, 120, 1)';
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (!state.last) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, width / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(state.last.x, state.last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  state.last = { x: p.x, y: p.y };
}

function paintPct() {
  const cv = $('paint');
  if (!cv.width) return;
  const ctx = cv.getContext('2d');
  let data;
  try {
    data = ctx.getImageData(0, 0, cv.width, cv.height).data;
  } catch (e) {
    return;
  }
  let hit = 0;
  let total = 0;
  // 每 4 个像素抽 1 个，1024² 也就 6 万次判断
  for (let i = 3; i < data.length; i += 16) {
    total += 1;
    if (data[i] > 8) hit += 1;
  }
  const pct = total ? (hit / total) * 100 : 0;
  const el = $('maskPct');
  el.textContent = `蒙版 ${pct < 0.1 ? '0' : pct.toFixed(1)}%`;
  el.style.color = pct > 0.1 ? 'var(--accent)' : '';
  return pct;
}

function clearMask() {
  const cv = $('paint');
  if (!cv.width) return;
  pushUndo();
  cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  paintPct();
}

function fillMask() {
  const cv = $('paint');
  if (!cv.width) return;
  pushUndo();
  const ctx = cv.getContext('2d');
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(255, 64, 120, 1)';
  ctx.fillRect(0, 0, cv.width, cv.height);
  paintPct();
}

function undoMask() {
  const cv = $('paint');
  const prev = state.undo.pop();
  if (!prev) {
    setStatus('没有可撤销的笔了');
    return;
  }
  cv.getContext('2d').putImageData(prev, 0, 0);
  paintPct();
}

/* 涂抹层 -> 白色不透明 / 背景透明的蒙版 PNG */
function maskBlob() {
  const cv = $('paint');
  const tmp = document.createElement('canvas');
  tmp.width = cv.width;
  tmp.height = cv.height;
  const tctx = tmp.getContext('2d');
  tctx.drawImage(cv, 0, 0);
  tctx.globalCompositeOperation = 'source-in';
  tctx.fillStyle = '#fff';
  tctx.fillRect(0, 0, tmp.width, tmp.height);
  return new Promise((res) => tmp.toBlob(res, 'image/png'));
}

/* ---------- 选项 ---------- */

function applyModel() {
  const id = $('model').value;
  const m = (state.opt.models || []).find((x) => x.id === id);
  if (!m) return;
  const d = m.defaults || {};
  if (d.denoise != null) {
    $('denoise').value = d.denoise;
    $('denoiseV').textContent = Number(d.denoise).toFixed(2);
  }
  if (d.steps != null) $('steps').value = d.steps;
  if (d.cfg != null) $('cfg').value = d.cfg;
  const notes = state.opt.param_notes || {};
  const tag = m.recommend ? `【${m.tier_label || '推荐'}】` : '';
  $('noteModel').textContent = tag + (m.note || '');
  if (notes.mask) $('noteMask').textContent = notes.mask;
  if (notes.prompt) $('notePrompt').textContent = notes.prompt;
  if (notes.denoise) $('noteDenoise').textContent = notes.denoise;
}

async function loadOptions() {
  try {
    const r = await fetch('/api/inpaint/options');
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || r.status);
    state.opt = j;
    const sel = $('model');
    sel.innerHTML = '';
    (j.models || []).forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = (m.recommend ? '★ ' : '') + m.label;
      o.title = m.tier_label || '';
      sel.appendChild(o);
    });
    sel.value = j.default_model || (j.models[0] || {}).id || '';
    sel.onchange = applyModel;
    applyModel();
  } catch (e) {
    $('noteModel').textContent = '选项读不出来：' + e.message;
  }
}

/* ---------- 出图 ---------- */

async function go() {
  if (!state.src) {
    setStatus('先选一张原图', true);
    return;
  }
  const prompt = $('prompt').value.trim();
  if (!prompt) {
    setStatus('写一句「这块要画成什么」', true);
    $('prompt').focus();
    return;
  }
  const pct = paintPct();
  if (!pct) {
    setStatus('还没涂：先在画布上划出要改的地方', true);
    return;
  }
  const mask = await maskBlob();
  if (!mask) {
    setStatus('蒙版导出失败', true);
    return;
  }

  const fd = new FormData();
  fd.append('image', state.src.blob, state.src.name || 'source.png');
  fd.append('mask', mask, 'mask.png');
  fd.append('prompt', prompt);
  fd.append('negative', $('negative').value.trim());
  fd.append('model', $('model').value);
  fd.append('denoise', String(parseFloat($('denoise').value) || 0.7));
  fd.append('steps', String(num($('steps').value, 20)));
  fd.append('cfg', String(parseFloat($('cfg').value) || 7));
  fd.append('seed', String(num($('seed').value, -1)));

  const btn = $('btnGo');
  btn.disabled = true;
  const t0 = performance.now();
  setStatus('出图中…');
  try {
    const r = await fetch('/api/inpaint', { method: 'POST', body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : '出图失败');
    const secs = j.seconds || ((performance.now() - t0) / 1000);
    setStatus(`${j.code} 完成 · ${secs}s`);
    prependResult({
      code: j.code, id: j.job_id, url: j.url, source_url: j.source_url,
      seconds: secs, params: j.params,
    });
  } catch (e) {
    setStatus('失败：' + e.message, true);
  } finally {
    btn.disabled = false;
  }
}

/* ---------- 结果卡片 ---------- */

function prependResult(it) {
  const box = $('results');
  const empty = box.querySelector('.note');
  if (empty && !box.querySelector('.res')) box.innerHTML = '';
  box.insertBefore(resultCard(it), box.firstChild);
}

function resultCard(it) {
  const el = document.createElement('div');
  el.className = 'res wrap';
  const p = it.params || {};
  el.innerHTML = `
    <div class="side">
      <div class="cap">原图</div>
      <img src="${it.source_url}" alt="原图" data-zoom="1">
    </div>
    <div class="side">
      <div class="cap">改完</div>
      <img src="${it.url}" alt="改完" data-zoom="1">
    </div>
    <div class="foot">
      <span class="code">${it.code || ''}</span>
      <span>${fmtParams(p)}</span>
      ${it.seconds ? `<span>${it.seconds}s</span>` : ''}
      <span class="spacer"></span>
      <button class="btn" data-continue="1">继续改这张</button>
    </div>`;
  const outImg = el.querySelector('.side:nth-child(2) img');
  el.querySelector('[data-continue]').addEventListener('click', async () => {
    try {
      const b = await (await fetch(it.url)).blob();
      loadAsSource(b, `${it.code || 'result'}.png`);
      setStatus('已换成新的原图，重新涂抹');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setStatus('这张读不出来：' + e.message, true);
    }
  });
  outImg.addEventListener('click', () => zoom(it.url));
  el.querySelectorAll('img[data-zoom]').forEach((im) => {
    im.addEventListener('click', () => zoom(im.src));
  });
  return el;
}

function zoom(src) {
  $('lightboxImg').src = src;
  $('lightbox').classList.add('on');
}

async function loadResults() {
  try {
    const r = await fetch('/api/inpaint/results?limit=30');
    const j = await r.json();
    const items = (j.items || []).map((x) => ({
      code: x.code, id: x.id, seconds: x.seconds,
      url: `/api/inpaint/image/${x.id}`, source_url: `/api/inpaint/source/${x.id}`,
      params: (() => { try { return JSON.parse(x.params || '{}'); } catch (e) { return {}; } })(),
    }));
    if (!items.length) {
      $('results').innerHTML = '<div class="note">还没有记录</div>';
      return;
    }
    $('results').innerHTML = '';
    items.forEach((it) => $('results').appendChild(resultCard(it)));
  } catch (e) {
    $('results').innerHTML = `<div class="note">历史读不出来：${e.message}</div>`;
  }
}

/* ---------- 事件绑定 ---------- */

function bind() {
  const drop = $('drop');
  drop.addEventListener('click', () => $('file').click());
  $('btnPick').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', (e) => pickFile(e.target.files[0]));
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => {
    e.preventDefault();
    drop.classList.remove('over');
  }));
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    pickFile(f);
  });

  document.querySelectorAll('.seg button').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.seg button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      state.tool = b.dataset.tool;
    });
  });
  $('brush').addEventListener('input', () => { $('brushV').textContent = $('brush').value; });
  $('btnClear').addEventListener('click', clearMask);
  $('btnAll').addEventListener('click', fillMask);
  $('btnUndo').addEventListener('click', undoMask);

  $('denoise').addEventListener('input', () => {
    $('denoiseV').textContent = Number($('denoise').value).toFixed(2);
  });

  const cv = $('paint');
  cv.addEventListener('pointerdown', (e) => {
    if (!state.src) return;
    cv.setPointerCapture(e.pointerId);
    pushUndo();
    state.drawing = true;
    state.last = null;
    strokeTo(e);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!state.drawing) return;
    strokeTo(e);
  });
  const stop = (e) => {
    if (!state.drawing) return;
    state.drawing = false;
    state.last = null;
    paintPct();
  };
  cv.addEventListener('pointerup', stop);
  cv.addEventListener('pointercancel', stop);
  cv.addEventListener('pointerleave', () => {
    if (state.drawing) return;
    state.last = null;
  });

  $('btnGo').addEventListener('click', go);
  $('lightbox').addEventListener('click', () => $('lightbox').classList.remove('on'));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('lightbox').classList.remove('on');
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
      e.preventDefault();
      undoMask();
    }
  });
}

bind();
loadOptions();
loadResults();
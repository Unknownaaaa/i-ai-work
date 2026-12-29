/* 扩图 /outpaint
 *
 * 预览把「原图放在新画布里的位置」画出来：外面斜纹是待接出来的区域。
 * 尺寸换算跟后端 tools_outpaint.plan_layout 是同一套（8 对齐、长边封顶 max_edge、
 * 超了原图和扩量同比例缩），所以预览里看到的比例就是后端实际送进 ComfyUI 的。
 */
const $ = (id) => document.getElementById(id);

const state = {
  opt: null,
  src: null,          // { blob, w, h, name, url }
};

/* ---------- 小工具 ---------- */

function num(v, dflt) {
  const n = parseInt(String(v).trim(), 10);
  return Number.isFinite(n) ? n : dflt;
}

function dirText(l, t, r, b) {
  const bits = [];
  if (l > 0) bits.push(`左 +${l}`);
  if (t > 0) bits.push(`上 +${t}`);
  if (r > 0) bits.push(`右 +${r}`);
  if (b > 0) bits.push(`下 +${b}`);
  return bits.join(' ') || '未扩';
}

function fmtParams(p) {
  if (!p) return '';
  const bits = [];
  if (p.pad) bits.push(dirText(p.pad.left, p.pad.top, p.pad.right, p.pad.bottom));
  if (p.canvas_size) bits.push(`画布 ${p.canvas_size}`);
  if (p.steps) bits.push(`${p.steps} 步`);
  if (p.cfg) bits.push(`cfg ${p.cfg}`);
  if (p.source_resized) bits.push('原图已缩');
  return bits.join(' · ');
}

function setStatus(text, isErr) {
  const el = $('status');
  el.textContent = text || '';
  el.style.color = isErr ? 'var(--err)' : 'var(--muted)';
}

function padIds() {
  return { left: 'padLeft', top: 'padTop', right: 'padRight', bottom: 'padBottom' };
}

function getPads() {
  const ids = padIds();
  const out = {};
  for (const k of Object.keys(ids)) out[k] = num($(ids[k]).value, 0);
  return out;
}

function setPads(p) {
  const ids = padIds();
  for (const k of Object.keys(ids)) $(ids[k]).value = p[k] || 0;
  renderPreview();
}

/* ---------- 尺寸换算（跟后端 plan_layout 对齐） ---------- */

function planLayout(w0, h0, p) {
  const maxEdge = (state.opt && state.opt.max_edge) || 1280;
  const maxPad = (state.opt && state.opt.max_pad) || 512;
  const raw = ['left', 'top', 'right', 'bottom'].map((k) => {
    const v = Math.min(Math.max(num(p[k], 0), 0), maxPad);
    return Math.round(v / 8) * 8;
  });
  if (!raw.some((v) => v > 0)) return null;
  let k = 1;
  for (let i = 0; i < 4; i++) {
    const l = Math.round(raw[0] * k / 8) * 8;
    const t = Math.round(raw[1] * k / 8) * 8;
    const r = Math.round(raw[2] * k / 8) * 8;
    const b = Math.round(raw[3] * k / 8) * 8;
    const sw = Math.max(64, Math.floor((k < 1 ? w0 * k : w0) / 8) * 8);
    const sh = Math.max(64, Math.floor((k < 1 ? h0 * k : h0) / 8) * 8);
    const cw = sw + l + r;
    const ch = sh + t + b;
    if (Math.max(cw, ch) <= maxEdge) return { sw, sh, l, t, r, b, cw, ch, scaled: k < 1 };
    k *= (maxEdge / Math.max(cw, ch)) * 0.999;
  }
  return null;
}

/* ---------- 预览 ---------- */

function renderPreview() {
  const box = $('canvasbox');
  const img = $('prevImg');
  const hint = $('canvasHint');
  const pill = $('canvasPill');
  if (!state.src) {
    box.classList.add('empty');
    box.style.aspectRatio = '';
    pill.textContent = '画布 —';
    pill.style.color = '';
    hint.textContent = '先选一张图';
    return;
  }
  const lay = planLayout(state.src.w, state.src.h, getPads());
  box.classList.remove('empty');
  if (img.getAttribute('src') !== state.src.url) img.src = state.src.url;
  if (!lay) {
    box.style.aspectRatio = `${state.src.w} / ${state.src.h}`;
    Object.assign(img.style, { left: '0', top: '0', width: '100%', height: '100%' });
    hint.textContent = `${state.src.w}×${state.src.h} · 还没填往哪边扩`;
    pill.textContent = `画布 ${state.src.w}×${state.src.h}`;
    pill.style.color = '';
    return;
  }
  box.style.aspectRatio = `${lay.cw} / ${lay.ch}`;
  img.style.left = `${(lay.l / lay.cw) * 100}%`;
  img.style.top = `${(lay.t / lay.ch) * 100}%`;
  img.style.width = `${(lay.sw / lay.cw) * 100}%`;
  img.style.height = `${(lay.sh / lay.ch) * 100}%`;
  const dt = dirText(lay.l, lay.t, lay.r, lay.b);
  hint.textContent = `原图 ${state.src.w}×${state.src.h} → 画布 ${lay.cw}×${lay.ch}`
    + `${lay.scaled ? '（超长边，原图等比缩小）' : ''} · ${dt}`;
  pill.textContent = `画布 ${lay.cw}×${lay.ch}`;
  pill.style.color = 'var(--accent)';
}

/* ---------- 载入原图 ---------- */

function loadAsSource(blob, name) {
  const url = URL.createObjectURL(blob);
  const probe = new Image();
  probe.onload = () => {
    if (state.src && state.src.url) URL.revokeObjectURL(state.src.url);
    state.src = { blob, w: probe.naturalWidth, h: probe.naturalHeight, name: name || 'source.png', url };
    $('srcName').textContent = `${name || 'source'} · ${probe.naturalWidth}×${probe.naturalHeight}`;
    $('srcbar').style.display = 'flex';
    setPads({ left: 0, top: 0, right: 0, bottom: 0 });
  };
  probe.onerror = () => {
    setStatus('这张图读不出来', true);
    URL.revokeObjectURL(url);
  };
  probe.src = url;
}

function pickFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setStatus('请选图片文件', true);
    return;
  }
  loadAsSource(file, file.name);
  setStatus('');
}

/* ---------- 选项 ---------- */

function applyModel() {
  const id = $('model').value;
  const m = (state.opt.models || []).find((x) => x.id === id);
  if (!m) return;
  const d = m.defaults || {};
  if (d.steps != null) $('steps').value = d.steps;
  if (d.cfg != null) $('cfg').value = d.cfg;
  const notes = state.opt.param_notes || {};
  const tag = m.recommend ? `【${m.tier_label || '推荐'}】` : '';
  $('noteModel').textContent = tag + (m.note || '');
  if (notes.prompt) $('notePrompt').textContent = notes.prompt;
  if (notes.directions) $('noteDirs').textContent = notes.directions;
}

async function loadOptions() {
  try {
    const r = await fetch('/api/outpaint/options');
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
    renderPreview();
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
  const pads = getPads();
  const lay = planLayout(state.src.w, state.src.h, pads);
  if (!lay) {
    setStatus('至少选一个方向往外扩：填一下左 / 右 / 上 / 下', true);
    return;
  }
  const prompt = $('prompt').value.trim();
  if (!prompt) {
    setStatus('写一句「接出来的是什么」（背景 / 环境）', true);
    $('prompt').focus();
    return;
  }

  const fd = new FormData();
  fd.append('image', state.src.blob, state.src.name || 'source.png');
  fd.append('prompt', prompt);
  fd.append('negative', $('negative').value.trim());
  fd.append('model', $('model').value);
  fd.append('left', String(pads.left));
  fd.append('top', String(pads.top));
  fd.append('right', String(pads.right));
  fd.append('bottom', String(pads.bottom));
  fd.append('steps', String(num($('steps').value, 20)));
  fd.append('cfg', String(parseFloat($('cfg').value) || 7));
  fd.append('seed', String(num($('seed').value, -1)));

  const btn = $('btnGo');
  btn.disabled = true;
  const t0 = performance.now();
  setStatus('出图中…');
  try {
    const r = await fetch('/api/outpaint', { method: 'POST', body: fd });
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
  el.className = 'res';
  const p = it.params || {};
  el.innerHTML = `
    <div class="side">
      <div class="cap">原图</div>
      <img src="${it.source_url}" alt="原图" data-zoom="1">
    </div>
    <div class="side">
      <div class="cap">扩完</div>
      <img src="${it.url}" alt="扩完" data-zoom="1">
    </div>
    <div class="foot">
      <span class="code">${it.code || ''}</span>
      <span>${fmtParams(p)}</span>
      ${it.seconds ? `<span>${it.seconds}s</span>` : ''}
      <span class="spacer"></span>
      <button class="btn" data-continue="1">继续扩这张</button>
    </div>`;
  el.querySelector('[data-continue]').addEventListener('click', async () => {
    try {
      const b = await (await fetch(it.url)).blob();
      loadAsSource(b, `${it.code || 'result'}.png`);
      setStatus('已换成新的原图，接着往外扩');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setStatus('这张读不出来：' + e.message, true);
    }
  });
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
    const r = await fetch('/api/outpaint/results?limit=30');
    const j = await r.json();
    const items = (j.items || []).map((x) => ({
      code: x.code, id: x.id, seconds: x.seconds,
      url: `/api/outpaint/image/${x.id}`, source_url: `/api/outpaint/source/${x.id}`,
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

  document.querySelectorAll('.dirs input').forEach((inp) => {
    inp.addEventListener('input', renderPreview);
  });

  const PRESETS = {
    right256: { left: 0, top: 0, right: 256, bottom: 0 },
    left256: { left: 256, top: 0, right: 0, bottom: 0 },
    lr256: { left: 256, top: 0, right: 256, bottom: 0 },
    tb128: { left: 0, top: 128, right: 0, bottom: 128 },
    clear: { left: 0, top: 0, right: 0, bottom: 0 },
  };
  document.querySelectorAll('#quick button').forEach((b) => {
    b.addEventListener('click', () => setPads(PRESETS[b.dataset.preset] || PRESETS.clear));
  });

  $('btnGo').addEventListener('click', go);
  $('lightbox').addEventListener('click', () => $('lightbox').classList.remove('on'));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('lightbox').classList.remove('on');
  });
}

bind();
loadOptions();
loadResults();
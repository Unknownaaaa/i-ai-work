// Live2D 预览页（/live2d）
//
// 运行时是 index.html 里按顺序加载的 4 个全局脚本：
//   live2d.min.js（Cubism 2.1 Core）→ live2dcubismcore.min.js（Cubism 3/4 Core）
//   → pixi.min.js（PixiJS 6.5.10）→ pixi-live2d-display.min.js（0.4.0，挂到 PIXI.live2d）
// 本文件是 ES module（defer 执行），跑的时候这些全局已经就位。
//
// 文件读取走路径式 /api/live2d/raw/<root>/<相对路径>：model3.json 里的贴图 / 动作 /
// 物理 / 表达式全是相对路径，由库用 url.resolve 拼出来，所以 model3.json 的 URL 本身
// 必须带目录（不能用 ?path= 查询串，那样相对路径会拼到查询串后面）。

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const viewport = $('viewport');
const DEBUG = location.search.includes('debug');

const PIXI = window.PIXI;
const PL2D = PIXI && PIXI.live2d;

/* ---------------- 小工具 ---------------- */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const fmtBytes = (n) => {
  if (!n && n !== 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
};

// 路径段逐段编码：模型目录名常带中文、空格、括号、# 之类
const encPath = (rel) => rel.split('/').map((s) => encodeURIComponent(s)).join('/');
const rawUrl = (root, rel) => `/api/live2d/raw/${root}/${encPath(rel)}`;

async function api(url) {
  const r = await fetch(url);
  if (!r.ok) {
    let msg = r.status + ' ' + r.statusText;
    try {
      const j = await r.json();
      if (j && j.detail) msg = j.detail;
    } catch (e) { /* 非 JSON 错误体，用状态码 */ }
    throw new Error(msg);
  }
  return r.json();
}

/* ---------------- 状态条 / 提示层 ---------------- */

function setState(kind, text) {
  const el = $('state');
  el.className = 'pill' + (kind === 'err' ? ' err' : '');
  el.innerHTML = `<span class="dot ${kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : ''}"></span> ${esc(text)}`;
}

function showMsg(text, isErr) {
  const m = $('msg');
  m.className = 'msg' + (isErr ? ' err' : '');
  m.innerHTML = `<div class="box">${esc(text).replace(/\n/g, '<br>')}</div>`;
  m.style.display = 'grid';
  if (isErr) setState('err', '载入失败');
}

function hideMsg() {
  $('msg').style.display = 'none';
}

/* ---------------- Pixi 画布 ---------------- */

let app = null;
let model = null;
let modelMeta = null;      // { root, rel, name, kind, json }
let baseW = 0;             // 模型 1:1 时的画布逻辑尺寸（internalModel.width/height）
let baseH = 0;
let paused = false;
let lightBg = false;
let loadSeq = 0;           // 防串：快速连点两个模型，先发的后到不能盖掉后发的
const view = { zoom: 1, panX: 0, panY: 0 };

function ensureApp() {
  if (app) return app;
  app = new PIXI.Application({
    resizeTo: viewport,
    antialias: true,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    backgroundAlpha: 0,
  });
  viewport.appendChild(app.view);
  app.view.style.display = 'block';
  app.renderer.on('resize', () => layout());
  return app;
}

function layout() {
  if (!app || !model || !baseW || !baseH) return;
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  if (!w || !h) return;
  const fit = Math.min((w * 0.9) / baseW, (h * 0.9) / baseH);
  model.scale.set(fit * view.zoom);
  model.position.set(w / 2 + view.panX, h / 2 + view.panY);
}

function resetView() {
  view.zoom = 1;
  view.panX = 0;
  view.panY = 0;
  layout();
}

function setPaused(p) {
  paused = !!p;
  if (app) {
    if (paused) app.ticker.stop();
    else app.ticker.start();
  }
  if (model && model.autoUpdate !== !paused) model.autoUpdate = !paused;
  $('btnPlay').textContent = paused ? '播放' : '暂停';
  $('btnPlay').classList.toggle('on', !paused);
}

function disposeModel() {
  if (model) {
    try {
      if (model.parent) model.parent.removeChild(model);
      model.destroy({ texture: true, baseTexture: true });
    } catch (e) { console.warn('销毁旧模型出错', e); }
  }
  model = null;
  modelMeta = null;
  baseW = 0;
  baseH = 0;
}

/* ---------------- 解析 model json（3/4 与 2.1 两种结构） ---------------- */

function parseModelInfo(json, kind) {
  const out = { moc: '', textures: 0, physics: false, motionGroups: [], expressions: [] };
  if (!json || typeof json !== 'object') return out;
  if (kind === 'cubism2') {
    // Cubism 2.1：字段都在顶层，小写
    out.moc = json.model || '';
    out.textures = Array.isArray(json.textures) ? json.textures.length : 0;
    out.physics = !!json.physics;
    const ms = (json.motions && typeof json.motions === 'object') ? json.motions : {};
    for (const [g, list] of Object.entries(ms)) {
      if (Array.isArray(list) && list.length) out.motionGroups.push({ name: g, count: list.length });
    }
    (Array.isArray(json.expressions) ? json.expressions : []).forEach((e, i) => {
      out.expressions.push({ index: i, name: (e && (e.name || e.Name)) || ('表情 ' + (i + 1)) });
    });
  } else {
    const fr = json.FileReferences || {};
    out.moc = fr.Moc || '';
    out.textures = Array.isArray(fr.Textures) ? fr.Textures.length : 0;
    out.physics = !!fr.Physics;
    const ms = (fr.Motions && typeof fr.Motions === 'object') ? fr.Motions : {};
    for (const [g, list] of Object.entries(ms)) {
      if (Array.isArray(list) && list.length) out.motionGroups.push({ name: g, count: list.length });
    }
    (Array.isArray(fr.Expressions) ? fr.Expressions : []).forEach((e, i) => {
      out.expressions.push({ index: i, name: (e && (e.Name || e.name)) || ('表情 ' + (i + 1)) });
    });
  }
  return out;
}

function modelDisplayName(json, rel) {
  const base = rel.split('/').pop() || rel;
  if (json && typeof json.Name === 'string' && json.Name.trim()) return json.Name.trim();
  return base.replace(/\.model3?\.json$/i, '');
}

/* ---------------- 载入模型 ---------------- */

async function loadModel(root, rel) {
  if (!PL2D) {
    showMsg('Live2D 运行时没加载起来（检查 /static/vendor/live2d 下 4 个脚本）', true);
    return;
  }
  ensureApp();
  const seq = ++loadSeq;
  const url = rawUrl(root, rel);
  const kind = /\.model3\.json$/i.test(rel) ? 'cubism3' : 'cubism2';
  $('current').textContent = '载入中… ' + rel;
  $('current').title = rel;
  showMsg('载入中…\n' + rel);
  setState('', '载入中…');

  try {
    // 先自己读一遍 json：动作分组 / 表情名 / 贴图数都从它来，不依赖库的内部结构；
    // 404 之类也能给出直白的报错
    const resp = await fetch(url);
    if (!resp.ok) {
      let detail = resp.status + ' ' + resp.statusText;
      try { const j = await resp.json(); if (j && j.detail) detail = j.detail; } catch (e) { /* 忽略 */ }
      throw new Error('读模型配置失败：' + detail);
    }
    let json;
    try { json = await resp.json(); } catch (e) { throw new Error('模型配置不是合法 JSON'); }
    if (seq !== loadSeq) return;

    const m = await PL2D.Live2DModel.from(url, { autoInteract: true });
    if (seq !== loadSeq) {
      try { m.destroy({ texture: true, baseTexture: true }); } catch (e) { /* 忽略 */ }
      return;
    }

    disposeModel();
    model = m;
    modelMeta = { root, rel, kind, json, name: modelDisplayName(json, rel) };
    app.stage.addChild(model);
    model.anchor.set(0.5, 0.5);
    baseW = model.internalModel.width || 1;
    baseH = model.internalModel.height || 1;
    resetView();
    setPaused(false);
    setupControls(modelMeta);
    updateStats();
    updateActive();
    hideMsg();
    setState('ok', '就绪');
    $('current').textContent = `${modelMeta.name} · ${rel}`;
    $('current').title = `根 ${root} / ${rel}`;
    if (DEBUG) document.title = `Live2D ok ${baseW}x${baseH} ${rel}`;
  } catch (e) {
    if (seq !== loadSeq) return;
    console.error(e);
    disposeModel();
    setupControls(null);
    updateStats();
    $('current').textContent = rel.split('/').pop() || '';
    showMsg('载入失败：' + (e && e.message ? e.message : e), true);
  }
}

/* ---------------- 动作 / 表情 ---------------- */

function setupControls(meta) {
  const motionSel = $('motion');
  const exprSel = $('expr');
  const info = meta ? parseModelInfo(meta.json, meta.kind) : null;
  if (!info) {
    motionSel.innerHTML = '<option value="">动作…</option>';
    exprSel.innerHTML = '<option value="">表情（原样）</option>';
    return;
  }

  let mh = '<option value="">动作…</option>';
  for (const g of info.motionGroups) {
    const label = g.name === '' ? '（未分组）' : g.name;
    mh += `<optgroup label="${esc(label)}（${g.count}）">`;
    for (let i = 0; i < g.count; i++) {
      const val = escapeAttr(JSON.stringify([g.name, i]));
      mh += `<option value="${val}">${esc(label)} #${i + 1}</option>`;
    }
    mh += '</optgroup>';
  }
  motionSel.innerHTML = mh;
  motionSel.disabled = !info.motionGroups.length;

  let eh = '<option value="">表情（原样）</option>';
  info.expressions.forEach((x, i) => {
    eh += `<option value="${i}">${esc(x.name)}</option>`;
  });
  exprSel.innerHTML = eh;
  exprSel.disabled = !info.expressions.length;
}

const escapeAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

$('motion').addEventListener('change', async () => {
  const sel = $('motion');
  const v = sel.value;
  if (!v || !model) return;
  try {
    const [group, idx] = JSON.parse(v);
    await model.motion(group, idx);
  } catch (e) {
    console.warn('播放动作失败', e);
  }
});

$('expr').addEventListener('change', async () => {
  const sel = $('expr');
  if (!model) return;
  try {
    if (sel.value === '') {
      // 回到原样：清掉当前表情
      const em = model.internalModel.motionManager.expressionManager;
      if (em && em.resetExpression) em.resetExpression();
    } else {
      await model.expression(Number(sel.value));
    }
  } catch (e) {
    console.warn('切表情失败', e);
  }
});

/* ---------------- 统计条 ---------------- */

function updateStats() {
  const el = $('stats');
  if (!model || !modelMeta) { el.innerHTML = ''; return; }
  const info = parseModelInfo(modelMeta.json, modelMeta.kind);
  const totalMotions = info.motionGroups.reduce((a, g) => a + g.count, 0);
  const chips = [];
  chips.push(`<span class="chip"><b>${modelMeta.kind === 'cubism2' ? 'Cubism 2.1' : 'Cubism 3+'}</b></span>`);
  chips.push(`<span class="chip"><b>${esc(modelMeta.name)}</b></span>`);
  chips.push(`<span class="chip">贴图 <b>${info.textures}</b></span>`);
  chips.push(`<span class="chip">动作 <b>${info.motionGroups.length}</b> 组 / <b>${totalMotions}</b> 条</span>`);
  chips.push(`<span class="chip">表情 <b>${info.expressions.length}</b></span>`);
  chips.push(`<span class="chip">物理 <b>${info.physics ? '有' : '无'}</b></span>`);
  chips.push(`<span class="chip">画布 <b>${Math.round(baseW)}×${Math.round(baseH)}</b></span>`);
  if (info.moc) chips.push(`<span class="chip" title="${esc(info.moc)}">${esc(info.moc)}</span>`);
  el.innerHTML = chips.join('');
}

/* ---------------- 左侧：目录 ---------------- */

const state = { roots: [], root: 0, rel: '', catalog: [], catShown: 0 };

function updateActive() {
  const root = modelMeta ? modelMeta.root : null;
  const rel = modelMeta ? modelMeta.rel : null;
  document.querySelectorAll('#browser .row.file').forEach((el) => {
    el.classList.toggle('on', el.dataset.rel === rel);
  });
  document.querySelectorAll('#catlist .row.cat').forEach((el) => {
    el.classList.toggle('on', Number(el.dataset.root) === root && el.dataset.rel === rel);
  });
}

async function loadRoots() {
  try {
    const j = await api('/api/live2d/roots');
    state.roots = j.roots || [];
    const sel = $('roots');
    sel.innerHTML = state.roots.map((r, i) => `<option value="${i}">${esc(r.name)}${r.exists ? '' : '（不存在）'}</option>`).join('');
    if (!state.roots.length) {
      $('browser').innerHTML = '<div class="rows"><div class="hint">config.json 里没有 live2dview.roots</div></div>';
      return false;
    }
    state.root = 0;
    state.rel = '';
    sel.value = '0';
    $('rootstate').textContent = state.roots[0].path;
    await loadDir('');
    return true;
  } catch (e) {
    $('browser').innerHTML = `<div class="rows"><div class="hint">${esc(e.message)}</div></div>`;
    return false;
  }
}

async function loadDir(rel) {
  const el = $('browser');
  try {
    const j = await api(`/api/live2d/list?root=${state.root}&dir=${encodeURIComponent(rel)}`);
    state.rel = j.rel || '';
    $('crumb').innerHTML = crumbHtml(j);
    const rows = [];
    if (j.parent !== null && j.parent !== undefined) {
      rows.push(`<div class="row dir" data-rel="${escapeAttr(j.parent)}"><span class="n">.. 上一级</span></div>`);
    }
    for (const d of j.dirs) {
      rows.push(`<div class="row dir" data-rel="${escapeAttr(d.rel)}"><span class="n">${esc(d.name)}/</span></div>`);
    }
    for (const f of j.files) {
      const tag = f.kind === 'cubism2' ? '2.1' : '3+';
      rows.push(`<div class="row file" data-rel="${escapeAttr(f.rel)}" title="${esc(f.rel)}">
        <span class="n">${esc(f.name)}</span><span class="m">${fmtBytes(f.size)}</span><span class="tag2">${tag}</span></div>`);
    }
    el.innerHTML = '<div class="rows">' + (rows.length ? rows.join('') : '<div class="hint">这个目录里没有子目录或 .model3.json / .model.json</div>') + '</div>';
    updateActive();
  } catch (e) {
    el.innerHTML = `<div class="rows"><div class="hint">${esc(e.message)}</div></div>`;
  }
}

function crumbHtml(j) {
  const parts = [`<a href="#" data-rel="">${esc(j.root)}</a>`];
  if (j.rel) {
    const segs = j.rel.split('/');
    let acc = '';
    for (const s of segs) {
      acc = acc ? `${acc}/${s}` : s;
      parts.push(`<a href="#" data-rel="${escapeAttr(acc)}">${esc(s)}</a>`);
    }
  }
  return parts.join(' / ');
}

$('roots').addEventListener('change', () => {
  state.root = Number($('roots').value);
  const r = state.roots[state.root];
  $('rootstate').textContent = r ? r.path : '';
  loadDir('');
});

$('browser').addEventListener('click', (ev) => {
  const row = ev.target.closest('.row');
  if (!row) return;
  if (row.classList.contains('dir')) { loadDir(row.dataset.rel); return; }
  if (row.classList.contains('file')) { loadModel(state.root, row.dataset.rel); }
});

$('crumb').addEventListener('click', (ev) => {
  const a = ev.target.closest('a');
  if (!a) return;
  ev.preventDefault();
  loadDir(a.dataset.rel);
});

/* ---------------- 左侧：清单（平铺 + 搜索） ---------------- */

const CAT_MAX = 400;

function renderCatalog() {
  const box = $('catlist');
  const q = $('catq').value.trim().toLowerCase();
  const toks = q ? q.split(/\s+/).filter(Boolean) : [];
  let items = state.catalog;
  if (toks.length) {
    items = items.filter((it) => {
      const hay = `${it.name} ${it.group} ${it.repo} ${it.rel}`.toLowerCase();
      return toks.every((t) => hay.includes(t));
    });
  }
  $('catinfo').textContent = state.catalog.length
    ? (toks.length ? `匹配 ${items.length} / 共 ${state.catalog.length}` : `共 ${state.catalog.length} 套`) +
      (items.length > CAT_MAX ? ` · 只显示前 ${CAT_MAX} 条，输入关键词缩小` : '')
    : (state.catErr ? state.catErr : '没有配置 live2dview.catalog_csv');

  const slice = items.slice(0, CAT_MAX);
  if (!slice.length) {
    box.innerHTML = '<div class="rows"><div class="hint">没有匹配的模型</div></div>';
    return;
  }
  const rows = slice.map((it) => {
    const tag = it.kind === 'cubism2' ? '2.1' : '3+';
    const sub = [it.repo, it.group].filter(Boolean).join(' · ');
    return `<div class="row cat" data-root="${it.root}" data-rel="${escapeAttr(it.rel)}" title="${esc(it.rel)}">
      <span class="n">${esc(it.name)}<span class="sub">${esc(sub)}</span></span>
      <span class="tag2">${tag}</span></div>`;
  });
  box.innerHTML = `<div class="rows">${rows.join('')}</div>`;
  updateActive();
}

async function loadCatalog() {
  try {
    const j = await api('/api/live2d/catalog');
    state.catalog = j.items || [];
    state.catErr = state.catalog.length ? '' : (j.total === 0 ? '清单是空的' : '');
    $('catn').textContent = state.catalog.length ? ` ${state.catalog.length}` : '';
  } catch (e) {
    state.catalog = [];
    state.catErr = '清单读取失败：' + e.message;
    $('catn').textContent = '';
  }
  renderCatalog();
}

$('catq').addEventListener('input', renderCatalog);

$('catlist').addEventListener('click', (ev) => {
  const row = ev.target.closest('.row.cat');
  if (!row) return;
  loadModel(Number(row.dataset.root), row.dataset.rel);
});

/* ---------------- 页签切换 ---------------- */

document.querySelectorAll('.tabs .tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const which = btn.dataset.tab;
    document.querySelectorAll('.tabs .tab').forEach((b) => b.classList.toggle('on', b === btn));
    $('paneDir').hidden = which !== 'dir';
    $('paneCat').hidden = which !== 'cat';
    if (which === 'cat') renderCatalog();
  });
});

/* ---------------- 工具栏 / 交互 ---------------- */

$('btnPlay').addEventListener('click', () => setPaused(!paused));

$('btnLight').addEventListener('click', () => {
  lightBg = !lightBg;
  stage.classList.toggle('light', lightBg);
  $('btnLight').classList.toggle('on', lightBg);
});

$('btnReset').addEventListener('click', () => resetView());

// 滚轮缩放 / 拖拽平移（Live2D 是 2D 画布，没相机，直接改模型 transform）
viewport.addEventListener('wheel', (ev) => {
  if (!model) return;
  ev.preventDefault();
  const k = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
  view.zoom = Math.min(8, Math.max(0.2, view.zoom * k));
  layout();
}, { passive: false });

let dragging = false;
let dragLast = null;
viewport.addEventListener('pointerdown', (ev) => {
  if (!model || ev.button !== 0) return;
  dragging = true;
  dragLast = { x: ev.clientX, y: ev.clientY };
});
window.addEventListener('pointermove', (ev) => {
  if (!dragging || !model) return;
  view.panX += ev.clientX - dragLast.x;
  view.panY += ev.clientY - dragLast.y;
  dragLast = { x: ev.clientX, y: ev.clientY };
  layout();
});
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointercancel', () => { dragging = false; });

window.addEventListener('keydown', (ev) => {
  const tag = (ev.target && ev.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (ev.code === 'Space') { ev.preventDefault(); setPaused(!paused); }
  else if (ev.key === 'b' || ev.key === 'B') $('btnLight').click();
  else if (ev.key === 'r' || ev.key === 'R') resetView();
});

/* ---------------- 启动 ---------------- */

window.__live2d = {
  get app() { return app; },
  get model() { return model; },
  get meta() { return modelMeta; },
  get base() { return { w: baseW, h: baseH }; },
  loadModel,
  setPaused,
  resetView,
};

(async function boot() {
  if (!PIXI || !PL2D) {
    setState('err', '运行时缺失');
    showMsg('Live2D 运行时没加载起来：检查 web/vendor/live2d 下 4 个脚本是否可访问', true);
    return;
  }
  setState('', '就绪');
  // 目录和清单并行拉：清单读 CSV 很快，目录第一次可能碰到慢盘
  const q = new URLSearchParams(location.search);
  const rq = q.get('root');
  const relq = q.get('rel');
  const ok = await loadRoots();
  loadCatalog();
  if (ok && rq !== null && relq) {
    const r = Number(rq);
    if (Number.isFinite(r) && r >= 0 && r < state.roots.length) loadModel(r, relq);
  }
})();

// MDX 模型预览页 —— 依赖 /static/vendor/mdx-m3-viewer/viewer.min.js（UMD，全局 ModelViewer）
// 后端接口：/api/mdx/roots | list | resolve | raw（见 backend/tools_mdx.py）
const $ = (id) => document.getElementById(id);
const V = window.ModelViewer;

const encPath = (rel) => String(rel).split('/').map(encodeURIComponent).join('/');
const norm = (s) => String(s || '').replace(/\\/g, '/');
const baseName = (p) => norm(p).split('/').pop() || '';
const dirName = (p) => { const a = norm(p).split('/'); a.pop(); return a.join('/'); };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escAttr = esc;
const fmtSize = (n) => {
  if (!n && n !== 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
};

const TEAM_COLORS = [
  ['红', '#ff0303'], ['蓝', '#0042ff'], ['青', '#1ce6b9'], ['紫', '#540081'],
  ['黄', '#fffc01'], ['橙', '#fe8a0e'], ['绿', '#20c000'], ['粉', '#e55bb0'],
  ['灰', '#959697'], ['浅蓝', '#7ebff1'], ['深绿', '#106246'], ['棕', '#4e2a04'],
  ['黑', '#101010'], ['金', '#d4b000'], ['深红', '#7a0000'], ['蓝紫', '#4a3dd6'],
];

const BG = {
  dark: [0.0706, 0.0784, 0.102],
  light: [0.933, 0.945, 0.965],
};

const state = {
  roots: [], root: 0, dir: '', parent: null, dirs: [], files: [],
  viewer: null, scene: null, model: null, instance: null,
  file: null, fileName: '', seqList: [],
  activeSolver: null,
  paused: false, speed: 1, bg: 'dark', team: 0,
  missing: new Set(), missCount: 0, texOk: 0, texTotal: 0,
  loadToken: 0, resolveCache: new Map(), chipPending: 0,
  canvasW: 1, canvasH: 1,
  fov: Math.PI / 4,
};
const cam = { h: Math.PI / 2, v: Math.PI / 4, dist: 500, tx: 0, ty: 0, tz: 0 };

// ---------- 小工具：队伍色 / 占位贴图 ----------
const teamCanvasCache = new Map();
function teamCanvas(id, isGlow) {
  const key = id + (isGlow ? 'g' : 'c');
  let c = teamCanvasCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const hex = (TEAM_COLORS[id] || TEAM_COLORS[0])[1];
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, 32, 32);
  if (isGlow) {
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(8, 8, 16, 16);
  }
  teamCanvasCache.set(key, c);
  return c;
}

let _checker = null;
function checkerCanvas() {
  if (_checker) return _checker;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      ctx.fillStyle = ((x + y) & 1) ? '#6b7280' : '#9ca3af';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  _checker = c;
  return _checker;
}

// 缺失贴图：
// - 游戏自带贴图（Textures\、ReplaceableTextures\、war3mapImported\、Units\ 等）缺了就返回透明图，
//   让依赖它的粒子/事件物直接隐身（否则会渲染成纯色大方块）；
// - 其余（模型自带贴图同名找不到）给棋盘占位，提示贴图缺失。
let _transparent = null;
function transparentCanvas() {
  if (_transparent) return _transparent;
  const c = document.createElement('canvas');
  c.width = c.height = 2;
  _transparent = c;
  return _transparent;
}
function missingBehavior(src) {
  const low = norm(src).toLowerCase();
  if (low.startsWith('textures/') || low.startsWith('replaceabletextures/') || low.startsWith('war3mapimported/') || low.startsWith('war3mapextra/')) return transparentCanvas();
  return checkerCanvas();
}

// ---------- API ----------
async function api(path) {
  const r = await fetch(path, { cache: 'no-store' });
  if (!r.ok) {
    let msg = 'HTTP ' + r.status;
    try { const j = await r.json(); if (j && j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(msg);
  }
  return r.json();
}

function readUrl() {
  const q = new URLSearchParams(location.search);
  return { root: parseInt(q.get('root') || '0', 10) || 0, dir: q.get('dir') || '', file: q.get('file') || '' };
}
function writeUrl() {
  const p = new URLSearchParams();
  p.set('root', String(state.root));
  if (state.dir) p.set('dir', state.dir);
  if (state.file) p.set('file', baseName(state.file));
  try { history.replaceState(null, '', location.pathname + '?' + p.toString()); } catch {}
}

// ---------- 侧栏：根目录 / 面包屑 / 列表 ----------
function renderCrumb() {
  const crumbs = [];
  const rootName = (state.roots[state.root] && state.roots[state.root].name) || '根目录';
  crumbs.push(`<button data-crumb="">${esc(rootName)}</button>`);
  const segs = state.dir ? state.dir.split('/') : [];
  let acc = '';
  segs.forEach((seg, i) => {
    acc = acc ? acc + '/' + seg : seg;
    crumbs.push('<span class="sep">/</span>');
    if (i === segs.length - 1) crumbs.push(`<span class="cur" title="${escAttr(acc)}">${esc(seg)}</span>`);
    else crumbs.push(`<button data-crumb="${escAttr(acc)}" title="${escAttr(acc)}">${esc(seg)}</button>`);
  });
  $('crumb').innerHTML = crumbs.join('');
}

function renderList() {
  const q = ($('q').value || '').trim().toLowerCase();
  const match = (s) => !q || s.toLowerCase().includes(q);
  const dirs = state.dirs.filter((d) => match(d.name));
  const files = state.files.filter((f) => match(f.name));
  const out = [];
  if (!dirs.length && !files.length) {
    out.push(`<div class="hint">${q ? '本层没有匹配的目录 / 模型' : '这一层没有子目录，也没有 .mdx 模型'}</div>`);
  }
  if (dirs.length) {
    out.push(`<div class="hint">目录 ${dirs.length}</div>`);
    for (const d of dirs) {
      out.push(`<div class="row" data-dir="${escAttr(d.rel)}" title="${escAttr(d.rel)}"><div class="ic">📁</div><div class="nwrap"><span class="n">${esc(d.name)}</span></div></div>`);
    }
  }
  if (files.length) {
    out.push(`<div class="hint" style="margin-top:6px">模型 ${files.length}</div>`);
    for (const f of files) {
      const on = state.file === f.rel ? ' on' : '';
      out.push(`<div class="row${on}" data-file="${escAttr(f.rel)}" data-name="${escAttr(f.name)}" data-size="${f.size || 0}"><div class="ic">🧱</div><div class="nwrap"><span class="n">${esc(f.name)}</span><span class="sub">${fmtSize(f.size)}</span></div></div>`);
    }
  }
  $('list').innerHTML = '<div class="rows">' + out.join('') + '</div>';
}

async function browse(dir) {
  state.dir = dir || '';
  let data;
  try {
    data = await api(`/api/mdx/list?root=${state.root}&dir=${encodeURIComponent(state.dir)}`);
  } catch (err) {
    $('list').innerHTML = `<div class="rows"><div class="hint">${esc(err.message)}</div></div>`;
    return;
  }
  state.parent = data.parent;
  state.dirs = data.dirs || [];
  state.files = data.files || [];
  $('count').textContent = `${state.dirs.length} 目录 · ${state.files.length} 模型`;
  renderCrumb();
  renderList();
  writeUrl();
  $('list').scrollTop = 0;
}

// ---------- 渲染器 ----------
function bgVec() { return (BG[state.bg] || BG.dark).slice(); }

function ensureViewer() {
  if (state.viewer) return;
  const canvas = $('cv');
  const viewer = new V.viewer.ModelViewer(canvas);
  state.viewer = viewer;
  const scene = viewer.addScene();
  state.scene = scene;
  scene.color = bgVec();
  viewer.addHandler(V.viewer.handlers.blp);
  viewer.addHandler(V.viewer.handlers.tga);
  viewer.addHandler(V.viewer.handlers.dds);
  viewer.addHandler(V.viewer.handlers.mdx, (src, params) => {
    return state.activeSolver ? state.activeSolver(src, params) : undefined;
  }, false);
  viewer.on('error', (e) => {
    const msg = e && (e.error || e.reason || e);
    console.warn('[mdx] viewer error:', msg, (e && (e.fetchUrl || e.src)) || '');
  });
  if (window.ResizeObserver) new ResizeObserver(resize).observe($('viewport'));
  resize();
  requestAnimationFrame(tick);
}

function resize() {
  if (!state.viewer) return;
  const vp = $('viewport');
  const w = Math.max(1, vp.clientWidth), h = Math.max(1, vp.clientHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  const canvas = state.viewer.canvas;
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  state.canvasW = cw; state.canvasH = ch;
  state.scene.viewport = new Float32Array([0, 0, cw, ch]);
  applyCamera();
}

function applyCamera() {
  if (!state.scene) return;
  const { h, v, dist, tx, ty, tz } = cam;
  const sv = Math.sin(v), cv = Math.cos(v), sh = Math.sin(h), ch = Math.cos(h);
  const pos = [tx + dist * sv * sh, ty - dist * sv * ch, tz + dist * cv];
  const camera = state.scene.camera;
  camera.moveToAndFace(pos, [tx, ty, tz], [0, 0, 1]);
  const aspect = state.canvasW / Math.max(1, state.canvasH);
  camera.perspective(state.fov, aspect, Math.max(0.5, dist / 200), Math.max(20000, dist * 30));
  camera.update();
}

let lastT = performance.now();
function tick(now) {
  const dt = Math.min(100, Math.max(0, now - lastT));
  lastT = now;
  if (state.viewer) {
    try { state.viewer.updateAndRender(dt); } catch (err) { console.warn('[mdx] render error', err); }
  }
  requestAnimationFrame(tick);
}

function frameCurrent() {
  let x = 0, y = 0, z = 0, r = 0;
  try {
    if (state.instance) {
      const b = state.instance.getBounds();
      if (b && b.r > 0) { x = b.x; y = b.y; z = b.z; r = b.r; }
    }
  } catch {}
  if (!(r > 0)) {
    try {
      const mb = state.model && state.model.bounds;
      if (mb && mb.r > 0) { x = mb.x; y = mb.y; z = mb.z; r = mb.r; }
    } catch {}
  }
  if (!(r > 0)) r = 100;
  cam.tx = x; cam.ty = y; cam.tz = z;
  cam.dist = (r / Math.sin(state.fov / 2)) * 1.5;
  cam.h = Math.PI / 2;
  cam.v = Math.PI / 4;
  applyCamera();
}

// ---------- 贴图解析 ----------
function makeSolver(rootIdx, modelDir, token) {
  return (src, params) => {
    if (typeof src !== 'string') return undefined;
    const ns = norm(src);
    // 已经是 URL 的（模型本身的地址等）原样放行
    if (/^(\/api\/|https?:\/\/|data:)/i.test(ns)) return src;
    if (/^ReplaceableTextures\/Team(Color|Glow)\//i.test(ns)) {
      const isGlow = /TeamGlow/i.test(ns);
      const digits = (ns.split('/').pop() || '').match(/(\d{1,2})/);
      const id = digits ? Math.min(15, Math.max(0, parseInt(digits[1], 10))) : 0;
      return teamCanvas(id, isGlow);
    }
    // 事件物查表用的 SLK（Splats\*.slk 等）没有游戏数据，直接给空表，避免 loadGeneric 把 Promise 当 URL
    if (/\.slk$/i.test(ns)) return 'data:text/plain,';
    return resolveTexture(rootIdx, modelDir, src, token);
  };
}

async function lookupTexture(rootIdx, modelDir, src) {
  const key = rootIdx + '|' + modelDir + '|' + String(src).toLowerCase();
  let hit = state.resolveCache.get(key);
  if (hit === undefined) {
    try {
      const r = await fetch(`/api/mdx/resolve?root=${rootIdx}&dir=${encodeURIComponent(modelDir)}&src=${encodeURIComponent(src)}`, { cache: 'no-store' });
      if (r.ok) {
        const j = await r.json();
        hit = { url: `/api/mdx/raw/${rootIdx}/${encPath(j.rel)}`, name: j.name };
      } else {
        hit = null;
      }
    } catch {
      hit = null;
    }
    state.resolveCache.set(key, hit);
  }
  return hit;
}

async function resolveTexture(rootIdx, modelDir, src, token) {
  const hit = await lookupTexture(rootIdx, modelDir, src);
  if (hit) {
    if (token === state.loadToken) { state.texOk++; queueChips(); }
    return hit.url;
  }
  if (token === state.loadToken) {
    if (/\.(blp|tga|dds|png|jpg|jpeg|bmp)$/i.test(baseName(src))) state.missing.add(baseName(src));
    queueChips();
  }
  return missingBehavior(src);
}

function queueChips() {
  if (state.chipPending) return;
  state.chipPending = requestAnimationFrame(() => { state.chipPending = 0; updateChips(); });
}

function updateChips() {
  const chips = [];
  if (state.file) {
    const meta = state.files.find((f) => f.rel === state.file);
    chips.push(`<span class="chip">模型 <b>${esc(state.fileName)}</b>${meta && meta.size ? ' · ' + fmtSize(meta.size) : ''}</span>`);
    chips.push(`<span class="chip">动作 <b>${state.seqList.length}</b></span>`);
    if (state.model) {
      const missN = Math.max(state.missCount, state.missing.size);
      chips.push(`<span class="chip">贴图 <b>${state.texOk}</b> 已解析 · <b>${missN}</b> 缺失</span>`);
      const names = [...state.missing];
      if (names.length) chips.push(`<span class="chip" title="${escAttr(names.join('\n'))}">缺：${esc(names.slice(0, 4).join('、'))}${names.length > 4 ? '…' : ''}</span>`);
      chips.push(`<span class="chip">骨骼 <b>${(state.model.bones || []).length}</b> · 几何体 <b>${(state.model.geosets || []).length}</b></span>`);
    }
  }
  $('stats').innerHTML = chips.join('');
}

// ---------- 状态 / 提示 ----------
function setPill(kind) {
  const map = { init: ['', '初始化'], load: ['warn', '加载中'], ok: ['ok', '就绪'], err: ['err', '失败'] };
  const [cls, txt] = map[kind] || map.init;
  $('state').innerHTML = `<span class="dot ${cls}"></span> ${txt}`;
}
function showMsg(text, isErr) {
  const el = $('msg');
  if (!text) { el.hidden = true; return; }
  el.hidden = false;
  el.classList.toggle('err', !!isErr);
  el.innerHTML = `<div class="box">${esc(text)}</div>`;
}

// ---------- 模型加载 ----------
function pickDefaultSequence(seqs) {
  let idx = seqs.findIndex((s) => /^stand$/i.test((s.name || '').trim()));
  if (idx < 0) idx = seqs.findIndex((s) => /stand/i.test(s.name || '') && !/work/i.test(s.name || ''));
  if (idx < 0) idx = 0;
  return idx;
}

function fillSequences(model) {
  const seqs = (model && model.sequences) || [];
  state.seqList = seqs;
  const sel = $('seq');
  if (!seqs.length) {
    sel.innerHTML = '<option value="">动作：无</option>';
    sel.disabled = true;
    return -1;
  }
  sel.innerHTML = seqs.map((s, i) => {
    const nm = ((s.name || '') + '').trim().replace(/\0+$/, '') || ('动作 ' + i);
    return `<option value="${i}">${esc(nm)}</option>`;
  }).join('');
  sel.disabled = false;
  const idx = pickDefaultSequence(seqs);
  sel.value = String(idx);
  return idx;
}

// 贴图统计以模型原始贴图表为准：重新拉一份模型字节读贴图路径逐条核对。
// （同一模型再次加载会命中 viewer 的资源缓存，不再触发 pathSolver，光靠求解回调会漏计；
// 且 model.arrayBuffer 是 WebGLBuffer 不是原始字节，所以这里单独 fetch。）
async function finalizeStats(token, modelUrl, rootIdx, modelDir) {
  let rawTex = null;
  try {
    const ab = await (await fetch(modelUrl, { cache: 'no-store' })).arrayBuffer();
    const P = window.ModelViewer.parsers.mdlx.Model;
    const parsed = new P();
    parsed.load(ab);
    rawTex = parsed.textures || [];
  } catch (err) {
    console.warn('[mdx] stats parse failed:', err);
    return;
  }
  let ok = 0;
  const miss = [];
  for (const t of rawTex) {
    if (t.replaceableId === 1 || t.replaceableId === 2) continue;
    const p = t.path || '';
    if (!p) continue;
    const hit = await lookupTexture(rootIdx, modelDir, p);
    if (hit) ok++; else if (/\.(blp|tga|dds|png|jpg|jpeg|bmp)$/i.test(baseName(p))) miss.push(baseName(p));
  }
  if (token !== state.loadToken) return;
  state.texOk = ok;
  state.missCount = miss.length;
  state.missing = new Set(miss);
  updateChips();
}

async function loadModel(file) {
  if (!file || !file.rel) return;
  ensureViewer();
  const token = ++state.loadToken;
  setPill('load');
  showMsg('加载中…');
  if (state.instance) { try { state.instance.detach(); } catch {} state.instance = null; }
  state.model = null;
  state.file = file.rel;
  state.fileName = file.name || baseName(file.rel);
  state.missing = new Set();
  state.missCount = 0;
  state.texOk = 0;
  state.texTotal = 0;
  state.seqList = [];
  $('seq').innerHTML = '<option value="">动作：—</option>';
  $('seq').disabled = true;
  const modelDir = dirName(file.rel);
  state.activeSolver = makeSolver(state.root, modelDir, token);
  renderList();
  renderCrumb();
  writeUrl();
  updateChips();
  $('current').textContent = file.rel;
  $('current').title = file.rel;

  const url = `/api/mdx/raw/${state.root}/${encPath(file.rel)}`;
  let model = null;
  try {
    model = await state.viewer.load(url, state.activeSolver);
  } catch (err) {
    console.warn('[mdx] load failed:', err);
  }
  if (token !== state.loadToken) return;
  if (!model) {
    setPill('err');
    showMsg('模型没解析出来（可能是文件损坏，或不是有效的 MDX / MDL）', true);
    updateChips();
    return;
  }
  const inst = model.addInstance();
  inst.setScene(state.scene);
  state.model = model;
  state.instance = inst;
  state.texTotal = (model.textures || []).length;
  const idx = fillSequences(model);
  if (idx >= 0) inst.setSequence(idx);
  inst.setSequenceLoopMode(1);
  inst.setTeamColor(state.team);
  inst.timeScale = state.paused ? 0 : state.speed;
  frameCurrent();
  setTimeout(() => { if (token === state.loadToken) frameCurrent(); }, 150);
  finalizeStats(token, url, state.root, modelDir).catch(() => {});
  showMsg('');
  setPill('ok');
  updateChips();
}

// ---------- 控件 ----------
function syncPlayBtn() {
  const b = $('btnPlay');
  b.textContent = state.paused ? '播放' : '暂停';
  b.classList.toggle('on', !state.paused);
}
function togglePause() {
  state.paused = !state.paused;
  syncPlayBtn();
  if (state.instance) state.instance.timeScale = state.paused ? 0 : state.speed;
}
function toggleBg() {
  state.bg = state.bg === 'dark' ? 'light' : 'dark';
  $('stage').classList.toggle('light', state.bg === 'light');
  $('btnBg').textContent = state.bg === 'light' ? '背景：浅' : '背景：暗';
  if (state.scene) state.scene.color = bgVec();
}

function bindEvents() {
  $('list').addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (!row) return;
    if (row.dataset.dir != null) { browse(row.dataset.dir); return; }
    if (row.dataset.file) {
      loadModel({ rel: row.dataset.file, name: row.dataset.name, size: parseInt(row.dataset.size || '0', 10) || 0 });
    }
  });
  $('crumb').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-crumb]');
    if (b) browse(b.dataset.crumb || '');
  });
  $('q').addEventListener('input', renderList);
  $('roots').addEventListener('change', (e) => {
    state.root = parseInt(e.target.value, 10) || 0;
    state.file = null; state.fileName = '';
    browse('');
  });
  $('btnPlay').addEventListener('click', togglePause);
  $('btnBg').addEventListener('click', toggleBg);
  $('btnReset').addEventListener('click', frameCurrent);
  $('seq').addEventListener('change', (e) => {
    if (!state.instance) return;
    const v = parseInt(e.target.value, 10);
    if (!Number.isNaN(v)) { state.instance.setSequence(v); state.instance.setSequenceLoopMode(1); }
  });
  $('speed').addEventListener('change', (e) => {
    state.speed = parseFloat(e.target.value) || 1;
    if (state.instance) state.instance.timeScale = state.paused ? 0 : state.speed;
  });
  $('team').addEventListener('change', (e) => {
    state.team = parseInt(e.target.value, 10) || 0;
    if (state.instance) state.instance.setTeamColor(state.team);
  });
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); togglePause(); }
    else if (e.key === 'r' || e.key === 'R') frameCurrent();
    else if (e.key === 'b' || e.key === 'B') toggleBg();
  });

  // 相机操作
  const canvas = $('cv');
  let mode = null, lastX = 0, lastY = 0;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    if (!state.instance) return;
    mode = (e.button === 2 || e.shiftKey) ? 'pan' : 'rotate';
    lastX = e.clientX; lastY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!mode) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    if (mode === 'rotate') {
      cam.h -= dx * 0.008;
      cam.v = Math.min(Math.PI - 0.06, Math.max(0.06, cam.v - dy * 0.008));
    } else {
      const vp = $('viewport');
      const scale = (2 * cam.dist * Math.tan(state.fov / 2)) / Math.max(1, vp.clientHeight);
      const sh = Math.sin(cam.h), ch = Math.cos(cam.h);
      const sv = Math.sin(cam.v), cv = Math.cos(cam.v);
      cam.tx += (-ch * dx - cv * sh * dy) * scale;
      cam.ty += (-sh * dx + cv * ch * dy) * scale;
      cam.tz += sv * dy * scale;
    }
    applyCamera();
  });
  const endDrag = (e) => {
    if (!mode) return;
    mode = null;
    canvas.classList.remove('drag');
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!state.instance) return;
    cam.dist = Math.min(1e6, Math.max(1, cam.dist * Math.exp(e.deltaY * 0.0012)));
    applyCamera();
  }, { passive: false });
  canvas.addEventListener('dblclick', frameCurrent);
}

function fillTeamSelect() {
  const sel = $('team');
  sel.innerHTML = TEAM_COLORS.map(([name], i) => `<option value="${i}">队伍 ${i} · ${esc(name)}</option>`).join('');
  sel.value = '0';
}

async function boot() {
  setPill('init');
  if (!V || !V.viewer || !V.viewer.ModelViewer) {
    setPill('err');
    showMsg('mdx-m3-viewer 运行库没加载出来（/static/vendor/mdx-m3-viewer/viewer.min.js）', true);
    return;
  }
  fillTeamSelect();
  syncPlayBtn();
  bindEvents();
  try {
    const r = await api('/api/mdx/roots');
    state.roots = r.roots || [];
  } catch (err) {
    setPill('err');
    showMsg('读取模型根目录失败：' + err.message, true);
    return;
  }
  if (!state.roots.length) {
    setPill('err');
    showMsg('没有配置 mdxview.roots（backend/config.json / config.local.json）', true);
    return;
  }
  const sel = $('roots');
  sel.innerHTML = state.roots.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join('');
  $('rootbox').hidden = state.roots.length <= 1;
  const u = readUrl();
  state.root = Math.min(Math.max(0, u.root), state.roots.length - 1);
  sel.value = String(state.root);
  await browse(u.dir || '');
  if (u.file) {
    const f = state.files.find((x) => x.name === u.file);
    if (f) loadModel(f);
    else loadModel({ rel: (state.dir ? state.dir + '/' : '') + u.file, name: u.file, size: 0 });
  }
  writeUrl();
}

// 测试/调试句柄
window.__mdx = {
  state, cam,
  get viewer() { return state.viewer; },
  get scene() { return state.scene; },
  get model() { return state.model; },
  get instance() { return state.instance; },
  load: (root, dir, file) => { state.root = root; state.dir = dir; return browse(dir).then(() => loadModel({ rel: (dir ? dir + '/' : '') + file, name: file, size: 0 })); },
  frame: frameCurrent,
  applyCamera,
};

boot();

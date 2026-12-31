// Rig 2.5D 预览页（/rig）
//
// 画图的是 vendor 进来的 banana-live2d-player 0.18.0（ES module，三个文件在
// /static/vendor/banana/：index.js + live2d-*.js + tongue-*.js），这里用它的
// CuteRigPlayer：自己 fetch rig.json → parseRigManifest → loadManifest，而不是
// player.loadRigUrl（loadRigUrl 内部用默认 resolveRigAssetUrl 拼相对路径，
// 我们要按 rig.json 是否在 public/ 下来决定站点根）。
//
// parts[].src 相对 studio 站点根：清单接口给出 sitePrefix（到 public/ 为止）+
// siteRel，assetUrl() 把 src 拼成 /api/rig/raw/<root>/<sitePrefix><src>。
// 这个 resolveAssetUrl 会被 renderer 二次调用（loadManifest 里再用 default 的），
// 所以必须幂等：已经是 /api/ 或带协议的 URL 原样返回。

import { CuteRigPlayer, EXPRESSION_PRESETS, parseRigManifest } from '/static/vendor/banana/index.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const canvas = $('cv');
const DEBUG = location.search.includes('debug');

/* ---------------- 小工具 ---------------- */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const encPath = (rel) => rel.split('/').map((s) => encodeURIComponent(s)).join('/');
const rawUrl = (root, rel) => `/api/rig/raw/${root}/${encPath(rel)}`;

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

/* ---------------- 全局状态 ---------------- */

let catalog = [];          // /api/rig/catalog 的 items
let roots = [];
let filtered = [];         // 当前搜索/根目录过滤后的下标数组（指向 catalog）
let current = null;        // 当前选中的 catalog item
let player = null;
let manifest = null;       // parseRigManifest 后的结果
let loadSeq = 0;           // 防串：快速连点两套 rig，先发的后到不能盖掉后发的
let paused = false;
let exprId = 'default';
let bgMode = 'dark';       // dark | light | checker
let wire = false;
let follow = true;
let errNoted = false;
const viewState = { zoom: 1, panX: 0, panY: -0.04 };
const VIEW_HOME = { zoom: 1, panX: 0, panY: -0.04 };

/* ---------------- 资源 URL 解析（幂等） ---------------- */

function assetUrl(src) {
  const s = String(src == null ? '' : src);
  if (!s) return s;
  // 已经解析过的（我们的 /api/rig/raw/...）或绝对地址一律原样返回
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/api\/)/i.test(s)) return s;
  const item = current;
  if (!item) return s;
  const clean = s.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  return rawUrl(item.root, (item.sitePrefix || '') + clean);
}

function renderConfigFor(item) {
  const r = item && item.render;
  if (!r || typeof r !== 'object') return undefined;
  // 引擎会直接读 renderConfig.bangsShadow.singleLayer / .alpha / .offsetY，
  // pack.json 里没写 bangsShadow 的情况按引擎默认值补齐，避免整个渲染循环抛错
  return { ...r, bangsShadow: { alpha: 0.2, offsetY: 11, ...(r.bangsShadow && typeof r.bangsShadow === 'object' ? r.bangsShadow : {}) } };
}

/* ---------------- 播放器 ---------------- */

function ensurePlayer() {
  if (player) return player;
  player = new CuteRigPlayer(canvas, {
    resolveAssetUrl: assetUrl,
    renderOptions: {
      backgroundStyle: bgMode === 'light' ? 'studio' : 'dark',
      showMeshWireframe: wire,
      showBounds: false,
      zoom: viewState.zoom,
      panX: viewState.panX,
      panY: viewState.panY,
    },
    autoBlink: true,
    autoBreath: true,
    cursorFollow: follow,
    onError: (err) => {
      console.error('[rig] player error', err);
      if (!errNoted) {
        errNoted = true;
        setState('err', '渲染出错');
      }
    },
  });
  return player;
}

/* ---------------- 表情 ---------------- */

function normalizeExpressions(m) {
  const own = Array.isArray(m.expressions) ? m.expressions.filter((e) => e && e.id) : [];
  m.expressions = own.length ? own : EXPRESSION_PRESETS;
  return m.expressions;
}

function fillExprSelect(list) {
  const sel = $('expr');
  sel.innerHTML = list.map((e) => `<option value="${esc(e.id)}">表情：${esc(e.nameZh || e.name || e.id)}</option>`).join('');
  const ids = new Set(list.map((e) => e.id));
  if (!ids.has(exprId)) exprId = ids.has('default') ? 'default' : (list[0] ? list[0].id : 'default');
  sel.value = exprId;
}

function applyExpr() {
  if (!player || !manifest) return;
  const list = manifest.expressions || [];
  const hit = list.find((e) => e.id === exprId) || list[0];
  if (hit) player.setExpression(hit.id);
}

/* ---------------- chips ---------------- */

const CAP_NAMES = {
  ledGlow: 'LED 脉动', whaleTail: '鲸尾', headFins: '头鳍', catEars: '猫耳',
  starryEyes: '星芒眼', eyeHeart: '爱心眼', pose: '姿态 A', poseB: '姿态 B',
  bust: '胸口呼吸', head9Axis: '九轴头',
};

function renderChips() {
  const box = $('stats');
  if (!current || !manifest) { box.innerHTML = ''; return; }
  const chips = [];
  chips.push(`<span class="chip"><b>${esc(current.name)}</b></span>`);
  if (manifest.modelName && manifest.modelName !== current.name) {
    chips.push(`<span class="chip">${esc(manifest.modelName)}</span>`);
  }
  chips.push(`<span class="chip">画布 <b>${manifest.canvasWidth}×${manifest.canvasHeight}</b></span>`);
  chips.push(`<span class="chip">部件 <b>${(manifest.parts || []).length}</b></span>`);
  const chains = Array.isArray(manifest.physics) ? manifest.physics.length : 0;
  if (chains) chips.push(`<span class="chip">物理 <b>${chains}</b> 链</span>`);
  chips.push(`<span class="chip">表情 <b>${(manifest.expressions || []).length}</b></span>`);
  const caps = manifest.capabilities || {};
  const on = Object.keys(caps).filter((k) => caps[k]);
  if (on.length) {
    chips.push(`<span class="chip">${esc(on.map((k) => CAP_NAMES[k] || k).join(' · '))}</span>`);
  }
  box.innerHTML = chips.join('');
}

/* ---------------- 载入一套 rig ---------------- */

function updateUrl() {
  if (!current) return;
  const usp = new URLSearchParams();
  usp.set('root', String(current.root));
  usp.set('rel', current.rel);
  if (DEBUG) usp.set('debug', '1');
  history.replaceState(null, '', '/rig?' + usp.toString());
}

async function selectItem(item) {
  current = item;
  updateUrl();
  highlightRow();
  $('current').textContent = `${item.name} · ${item.rel}`;
  $('current').title = `${item.name} · ${item.rel}`;
  setState('', '载入中…');
  showMsg(`载入 ${item.name}…`);
  errNoted = false;
  const seq = ++loadSeq;
  try {
    const raw = await api(rawUrl(item.root, item.rel));
    if (seq !== loadSeq) return;
    let m;
    try {
      m = parseRigManifest(raw, item.id || item.rel);
    } catch (e) {
      throw new Error('rig.json 解析失败：' + ((e && e.message) || e));
    }
    normalizeExpressions(m);
    const p = ensurePlayer();
    await p.loadManifest(m, renderConfigFor(item));
    if (seq !== loadSeq) return;
    manifest = m;
    fillExprSelect(m.expressions);
    applyExpr();
    p.setView(viewState);
    if (paused) p.pause(); else p.play();   // 载入完 / 暂停状态下换人也要把循环接回去
    hideMsg();
    setState('ok', '就绪');
    renderChips();
  } catch (e) {
    if (seq !== loadSeq) return;
    console.error('[rig] load failed', e);
    showMsg('载入失败：' + ((e && e.message) || e), true);
  }
}

/* ---------------- 侧栏列表 ---------------- */

function highlightRow() {
  document.querySelectorAll('#list .row').forEach((el) => {
    el.classList.toggle('on', current && Number(el.dataset.i) === catalog.indexOf(current));
  });
  const on = document.querySelector('#list .row.on');
  if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
}

function renderList() {
  const q = $('q').value.trim().toLowerCase();
  const rootSel = $('roots').value;
  filtered = catalog.filter((it) => {
    if (rootSel !== '' && String(it.root) !== rootSel) return false;
    if (!q) return true;
    const hay = [it.name, it.nameEn, it.id, it.rel, it.collection, it.modelName, it.dir].join(' ').toLowerCase();
    return hay.includes(q);
  });
  const box = $('list');
  if (!filtered.length) {
    box.innerHTML = `<div class="rows"><div class="hint">${catalog.length ? '没有匹配的 rig' : '没有找到 rig.json：在 backend/config.local.json 的 rigview.roots 里加目录'}</div></div>`;
    return;
  }
  const rows = filtered.map((it) => {
    const i = catalog.indexOf(it);
    const av = it.avatarRel
      ? `<img class="av" src="${rawUrl(it.root, it.avatarRel)}" loading="lazy" alt="">`
      : `<span class="ph">◈</span>`;
    const sub = [
      it.id !== it.name ? it.id : '',
      `${it.parts} 部件`,
      `${it.canvas[0]}×${it.canvas[1]}`,
      it.physics ? `物理 ${it.physics}` : '',
    ].filter(Boolean).join(' · ');
    const on = current === it ? ' on' : '';
    return `<div class="row${on}" data-i="${i}" title="${esc(it.rel)}">${av}<div class="nwrap"><span class="n">${esc(it.name)}</span><span class="sub">${esc(sub)}</span></div></div>`;
  }).join('');
  box.innerHTML = `<div class="rows">${rows}</div>`;
  box.querySelectorAll('.row').forEach((el) => {
    el.addEventListener('click', () => {
      const it = catalog[Number(el.dataset.i)];
      if (it && it !== current) selectItem(it);
    });
  });
}

/* ---------------- 工具栏 ---------------- */

function setPaused(next) {
  paused = next;
  const b = $('btnPlay');
  b.classList.toggle('on', !paused);
  b.textContent = paused ? '播放' : '暂停';
  if (player) { if (paused) player.pause(); else player.play(); }
}

function setWire(on) {
  wire = on;
  $('btnWire').classList.toggle('on', wire);
  if (player) player.setRenderOptions({ showMeshWireframe: wire });
}

const BG_TEXT = { dark: '暗', light: '浅', checker: '棋盘' };
function setBg(mode) {
  bgMode = mode;
  stage.className = 'stage ' + mode;
  $('btnBg').textContent = '背景：' + BG_TEXT[mode];
  if (player) player.setRenderOptions({ backgroundStyle: mode === 'light' ? 'studio' : 'dark' });
}

function setFollow(on) {
  follow = on;
  $('btnFollow').classList.toggle('on', follow);
  if (player) player.setCursorFollow(follow);
}

function resetView() {
  Object.assign(viewState, VIEW_HOME);
  if (player) player.setView(viewState);
}

function applyView() {
  if (player) player.setView(viewState);
}

/* ---------------- 交互事件 ---------------- */

$('btnPlay').addEventListener('click', () => setPaused(!paused));
$('btnWire').addEventListener('click', () => setWire(!wire));
$('btnReset').addEventListener('click', resetView);
$('btnFollow').addEventListener('click', () => setFollow(!follow));
$('btnBg').addEventListener('click', () => {
  const order = ['dark', 'light', 'checker'];
  setBg(order[(order.indexOf(bgMode) + 1) % order.length]);
});

$('expr').addEventListener('change', (e) => {
  exprId = e.target.value || 'default';
  applyExpr();
});

$('q').addEventListener('input', renderList);
$('roots').addEventListener('change', renderList);

// 滚轮缩放
stage.addEventListener('wheel', (ev) => {
  if (!player) return;
  ev.preventDefault();
  const z = Math.min(4, Math.max(0.25, viewState.zoom * Math.exp(-ev.deltaY * 0.0012)));
  viewState.zoom = Math.round(z * 1000) / 1000;
  applyView();
}, { passive: false });

// 拖动平移（pan 是 clip space 单位：横 2 = 整个画布宽）
let drag = null;
canvas.addEventListener('pointerdown', (ev) => {
  if (!player || ev.button !== 0) return;
  drag = { x: ev.clientX, y: ev.clientY, panX: viewState.panX, panY: viewState.panY, id: ev.pointerId };
  canvas.classList.add('drag');
  try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
});
canvas.addEventListener('pointermove', (ev) => {
  if (!drag || ev.pointerId !== drag.id) return;
  const w = stage.clientWidth || 1;
  const h = stage.clientHeight || 1;
  viewState.panX = Math.max(-2, Math.min(2, drag.panX + ((ev.clientX - drag.x) / w) * 2));
  viewState.panY = Math.max(-2, Math.min(2, drag.panY - ((ev.clientY - drag.y) / h) * 2));
  applyView();
});
function endDrag(ev) {
  if (!drag) return;
  drag = null;
  canvas.classList.remove('drag');
  try { canvas.releasePointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('dblclick', resetView);

window.addEventListener('keydown', (ev) => {
  const t = ev.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  if (ev.key === ' ') { ev.preventDefault(); setPaused(!paused); }
  else if (ev.key === 'w' || ev.key === 'W') setWire(!wire);
  else if (ev.key === 'r' || ev.key === 'R') resetView();
  else if (ev.key === 'b' || ev.key === 'B') {
    const order = ['dark', 'light', 'checker'];
    setBg(order[(order.indexOf(bgMode) + 1) % order.length]);
  } else if (ev.key === 'f' || ev.key === 'F') setFollow(!follow);
});

/* ---------------- 启动 ---------------- */

window.__rig = {
  state: () => ({ current, paused, exprId, bgMode, wire, follow, view: { ...viewState } }),
  get player() { return player; },
  get manifest() { return manifest; },
  get item() { return current; },
  select(root, rel) {
    const it = catalog.find((x) => String(x.root) === String(root) && x.rel === rel);
    if (it) selectItem(it);
    return !!it;
  },
};

async function boot() {
  try {
    const [cat, rts] = await Promise.all([api('/api/rig/catalog'), api('/api/rig/roots')]);
    catalog = cat.items || [];
    roots = rts.roots || [];
    $('count').textContent = `${catalog.length} 套`;

    // 多目录时才显示根目录筛选
    const sel = $('roots');
    if (roots.length > 1) {
      $('rootbox').hidden = false;
      sel.innerHTML = '<option value="">全部目录</option>' + roots.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join('');
    }
    renderList();

    if (!catalog.length) {
      setState('ok', '空');
      return;
    }
    const qs = new URLSearchParams(location.search);
    const wantRoot = qs.get('root');
    const wantRel = qs.get('rel');
    let pick = null;
    if (wantRel) {
      pick = catalog.find((it) => String(it.root) === wantRoot && it.rel === wantRel)
        || catalog.find((it) => it.rel === wantRel)
        || null;
    }
    if (!pick) pick = catalog[0];
    await selectItem(pick);
  } catch (e) {
    console.error('[rig] boot failed', e);
    showMsg('初始化失败：' + ((e && e.message) || e), true);
  }
}

boot();

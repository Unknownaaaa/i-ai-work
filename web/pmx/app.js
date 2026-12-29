import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MMDLoader } from '/static/vendor/mmd/loaders/MMDLoader.js';
import { MMDAnimationHelper } from '/static/vendor/mmd/animation/MMDAnimationHelper.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const viewport = $('viewport');

const DEBUG = location.search.includes('debug');

// 物理固定步长：MMDPhysics 内部按 unitStep=1/65 把 delta 切步，直接把真实帧间隔喂进去时，
// 帧率在 30~60 之间跳会让每帧算 1~3 步不等（33ms 正好撞 maxStepNum 上限被截断），物理实际推进
// 比画面慢，头发/裙摆一直在“追帧”，看起来就是抽搐。改成每帧固定按 1/60 推进、余量累加到下一帧。
const PHYS_STEP = 1 / 60;
const PHYS_MAX_STEPS = 4;   // 单帧最多推 4 步；掉帧/后台回来时不追死，避免物理被拽飞
let physAcc = 0;

// 物理开关要在 Ammo 初始化之前就声明：Ammo 起不来时要把它关掉，而那个 catch 在本行之前的代码里
let physicsOn = true;

/* ---------------- 小工具 ---------------- */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const fmtNum = (n) => Math.round(n).toLocaleString('en-US');
const fmtBytes = (n) => {
  if (!n && n !== 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
};
const fmtT = (s) => {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m > 0 ? `${m}:${r.toFixed(1).padStart(4, '0')}` : `${r.toFixed(2)}s`;
};

// 路径段逐段编码：PMX 目录名常带中文、空格、括号
const encPath = (rel) => rel.split('/').map((s) => encodeURIComponent(s)).join('/');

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
  if (isErr) {
    setState('err', '载入失败');
    $('state').dataset.debug = '';
  }
}

function hideMsg() {
  $('msg').style.display = 'none';
}

/* ---------------- Ammo ---------------- */

// ammo.wasm.js 是 UMD，window.Ammo 是「返回 Promise 的工厂函数」。
// MMDPhysics 里直接 new Ammo.btVector3()，所以必须先初始化，再把它换成实例。
let ammoOk = false;
try {
  const lib = await Ammo({ locateFile: (f) => '/static/vendor/mmd/libs/' + f });
  window.Ammo = lib;
  ammoOk = true;
  setState('ok', '就绪 · 选个模型');
} catch (e) {
  ammoOk = false;
  physicsOn = false;
  const b = $('btnPhysics');
  b.classList.remove('on');
  b.disabled = true;
  setState('err', 'Ammo 初始化失败');
  showMsg('物理引擎（Ammo）没起来，PMX 仍可静态预览，但动作和物理不可用。\n' + (e.message || e), true);
}

/* ---------------- 场景 ---------------- */

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const BG_DARK = 0x0f1115;
const BG_LIGHT = 0xeef1f6;
scene.background = new THREE.Color(BG_DARK);

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 3000);
camera.position.set(2.4, 1.8, 3.4);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true;
controls.autoRotateSpeed = 1.2;
controls.maxPolarAngle = Math.PI * 0.98;

const hemi = new THREE.HemisphereLight(0xffffff, 0x5a6577, 1.15);
const key = new THREE.DirectionalLight(0xffffff, 1.75);
key.position.set(4, 7, 5);
const fill = new THREE.DirectionalLight(0xc6d6ff, 0.55);
fill.position.set(-5, 3, -4);
scene.add(hemi, key, fill);

const grid = new THREE.GridHelper(10, 20, 0x3d4657, 0x262b35);
grid.material.transparent = true;
grid.material.opacity = 0.95;
scene.add(grid);

const axes = new THREE.AxesHelper(1);
scene.add(axes);

const loader = new MMDLoader();

let current = null;      // { mesh, name, size, url }
let helper = null;
let clip = null;
let fit = null;
let seq = 0;
let playing = true;
let speed = 1;
let t = 0;
let seekDragging = false;

/* ---------------- 视图尺寸 ---------------- */

function resize() {
  const w = viewport.clientWidth || 1;
  const h = viewport.clientHeight || 1;
  renderer.setSize(w, h, false);
  renderer.domElement.style.width = w + 'px';
  renderer.domElement.style.height = h + 'px';
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
resize();

/* ---------------- 取景 ---------------- */

function fitView() {
  if (!fit) return;
  const dir = new THREE.Vector3(0.35, 0.18, 0.95).normalize();
  camera.position.copy(fit.center).addScaledVector(dir, fit.dist);
  camera.near = Math.max(fit.dist / 2000, 0.001);
  camera.far = fit.dist * 80;
  camera.updateProjectionMatrix();
  controls.target.copy(fit.center);
  controls.update();
}

/* ---------------- 清理 ---------------- */

function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      for (const k in m) {
        const v = m[k];
        if (v && v.isTexture) v.dispose();
      }
      m.dispose();
    }
  });
}

function clearCurrent() {
  if (helper && current) {
    // 先拿物理引用再 remove：remove 会把 objects 里的条目删掉
    const obj = helper.objects.get(current.mesh);
    try { helper.remove(current.mesh); } catch (e) { /* 已经移除过 */ }
    if (obj && obj.physics) disposePhysics(obj.physics);
  }
  helper = null;
  clip = null;
  if (current) {
    scene.remove(current.mesh);
    disposeTree(current.mesh);
  }
  current = null;
  t = 0;
  physAcc = 0;
  fit = null;
  grid.scale.setScalar(1);
  grid.position.set(0, 0, 0);
  axes.scale.setScalar(1);
  axes.position.set(0, 0, 0);
  $('vmds').value = '';   // 模型换了，动作也跟着清，别让下拉还挂着上一套
  $('physinfo').textContent = '';
  updateTimeUI();
}

// MMDPhysics 没实现 dispose()（只有调试用的 MMDPhysicsHelper 有），换模型后旧 Ammo 世界会一直
// 留在 wasm 堆里，连换几个 500 刚体的模型就能把堆吃满。这里做 best-effort 手动释放：
// 先把约束和刚体从世界里摘掉，再销毁对象和世界本身。中途 new 出来的 btTransform / 碰撞形状
// 拿不到引用，释放不掉，但那部分很小。任何一步失败都只影响释放效果，不抛给调用方。
function disposePhysics(phys) {
  if (!phys || typeof Ammo === 'undefined' || typeof Ammo.destroy !== 'function') return;
  try {
    const world = phys.world;
    const bodies = phys.bodies || [];
    const cons = phys.constraints || [];
    if (world) {
      for (const c of cons) { try { if (c && c.constraint) world.removeConstraint(c.constraint); } catch (e) {} }
      for (const b of bodies) { try { if (b && b.body) world.removeRigidBody(b.body); } catch (e) {} }
    }
    for (const c of cons) { try { if (c && c.constraint) Ammo.destroy(c.constraint); } catch (e) {} }
    for (const b of bodies) { try { if (b && b.body) Ammo.destroy(b.body); } catch (e) {} }
    if (world) Ammo.destroy(world);
  } catch (e) { /* 释放失败就等页面刷新，不影响正常切换 */ }
  phys.bodies = [];
  phys.constraints = [];
  phys.world = null;
}

/* ---------------- 载入 PMX ---------------- */

async function loadPmx(rootIndex, rel, size) {
  const my = ++seq;
  clearCurrent();
  setState('busy', '载入中…');
  showMsg('载入模型… ' + rel.split('/').pop());

  const url = `/api/pmx/raw/${rootIndex}/${encPath(rel)}`;
  try {
    const mesh = await new Promise((res, rej) => loader.load(url, res, undefined, rej));
    if (my !== seq) { disposeTree(mesh); return; }

    mesh.frustumCulled = false;   // 跳舞时骨骼会甩出静止包围盒，避免被误剔除
    scene.add(mesh);
    mesh.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(mesh);
    const sizeV = box.getSize(new THREE.Vector3());
    if (!isFinite(sizeV.x) || sizeV.length() === 0) {
      scene.remove(mesh);
      disposeTree(mesh);
      throw new Error('模型包围盒为空（可能没有网格）');
    }
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(sizeV.x, sizeV.y, sizeV.z) || 1;
    const fov = (camera.fov * Math.PI) / 180;
    fit = { center: center.clone(), dist: (maxDim / 2) / Math.tan(fov / 2) * 1.55 };
    fitView();

    // 地面网格落在模型脚下
    const span = Math.max(sizeV.x, sizeV.z, maxDim * 0.4) * 1.6;
    grid.scale.setScalar(Math.max(span, 0.001) / 10);
    grid.position.set(center.x, box.min.y, center.z);
    axes.scale.setScalar(Math.max(maxDim * 0.35, 0.001));
    axes.position.set(0, 0, 0);

    current = { mesh, name: rel.split('/').pop(), size: size || 0, url };
    $('current').textContent = rel;
    $('current').title = rel;
    markActive(rel);

    applyHelper();
    hideMsg();
    setState('ok', '已载入');
    updateStats(sizeV);
  } catch (e) {
    if (my !== seq) return;
    showMsg(`载入失败：${rel.split('/').pop()}\n${e.message || e}`, true);
  }
}

/* ---------------- 动作 / 物理 ---------------- */

// 换动作**不重建** helper：只替换 objects.mixer。
// 重建 helper 会连带新建一份 Ammo 物理世界（旧的还不释放），切几次就骨骼错位、最后把 wasm 撑爆。
// 新动作没覆盖到的骨骼会保留上一段的姿态，所以换之前先把骨骼复位到初始姿态。
function setClip(nextClip) {
  clip = nextClip;
  const mesh = current && current.mesh;
  const obj = helper && mesh ? helper.objects.get(mesh) : null;

  if (!obj) { t = 0; updateTimeUI(); updateStats(); return; }

  if (obj.mixer) {
    obj.mixer.stopAllAction();
    obj.mixer.uncacheRoot(mesh);
    obj.mixer = null;
  }
  obj.looped = false;

  if (typeof mesh.pose === 'function') mesh.pose();

  // 必须清掉上一帧的骨骼备份：helper 每帧先 _restoreBones 再让 mixer 覆盖，
  // 留着旧备份的话 pose() 会被立刻盖回去，每切一次就把当时的变形固化进物理基准，
  // 越切越歪（实测 3 轮下来骨骼跨度 14 → 44，人摊平了）
  obj.backupBones = undefined;
  mesh.updateMatrixWorld(true);

  if (nextClip) {
    const mixer = new THREE.AnimationMixer(mesh);
    mixer.clipAction(nextClip).play();
    // helper 自带的 loop 监听写在 _setupMeshAnimation 里，我们自建 mixer 绕过了它，
    // 这里补一份：循环回到起点时让 helper 复位物理（configuration.resetPhysicsOnLoop 默认开），
    // 否则长时间循环播放后头发裙子会一点点漂走。只看骨骼轨道，morph 动作不复位。
    mixer.addEventListener('loop', (ev) => {
      const tracks = ev.action && ev.action._clip ? ev.action._clip.tracks : null;
      if (tracks && tracks.length && tracks[0].name.slice(0, 6) === '.bones') obj.looped = true;
    });
    obj.mixer = mixer;
  }

  // 骨骼复位后物理刚体也得跟着归位（reset 是从当前骨骼取变换），否则头发/裙摆被旧位置拽住
  if (obj.physics) obj.physics.reset();

  t = 0;
  physAcc = 0;   // 换动作时清掉残留步长，别把上一段的余量带进来
  updateTimeUI();
  updateStats();
}

// 模型载入时建一次 helper（含物理）。换动作走 setClip、开关物理走 helper.enable，都不重建。
function applyHelper() {
  if (!current) return;
  const mesh = current.mesh;

  if (helper) {
    // 正常路径不会有旧物理（补建物理时才走到这），有的话一并释放，别留孤儿世界
    const old = helper.objects.get(mesh);
    try { helper.remove(mesh); } catch (e) { /* 忽略重复移除 */ }
    if (old && old.physics) disposePhysics(old.physics);
    helper = null;
  }

  helper = new MMDAnimationHelper({ afterglow: 2, sync: false });
  const params = { physics: physicsOn && ammoOk };
  if (clip) params.animation = clip;

  // 建物理前先把骨骼回初始姿态：否则会拿当前变形状态当基准，头发裙子一上来就被拽歪
  if (typeof mesh.pose === 'function') mesh.pose();

  try {
    helper.add(mesh, params);
  } catch (e) {
    showMsg(`动作/物理初始化失败\n${e.message || e}`, true);
    $('physinfo').textContent = '物理未启用';
    return;
  }

  t = 0;
  physAcc = 0;
  const obj = helper.objects.get(mesh);
  if (obj && obj.physics) {
    $('physinfo').textContent = `物理 ${obj.physics.bodies.length} 刚体`;
  } else {
    $('physinfo').textContent = '物理关闭';
  }
  updateTimeUI();
  updateStats();
}

async function loadVmd(path) {
  if (!current) {
    if (path) showMsg('先选一个模型，再挑动作', false);
    return;
  }
  const my = ++seq;
  if (!path) {
    setClip(null);
    return;
  }
  setState('busy', '载入动作…');
  showMsg('载入动作… ' + path.split(/[\\/]/).pop());
  try {
    const url = `/api/pmx/vmd?path=${encodeURIComponent(path)}`;
    const c = await new Promise((res, rej) => loader.loadAnimation(url, current.mesh, res, undefined, rej));
    if (my !== seq) return;
    setClip(c);
    hideMsg();
    setState('ok', '已载入');
  } catch (e) {
    if (my !== seq) return;
    showMsg(`动作载入失败\n${e.message || e}`, true);
  }
}

/* ---------------- 播放循环 ---------------- */

let lastTick = performance.now();

function step() {
  const now = performance.now();
  let dt = (now - lastTick) / 1000;
  lastTick = now;
  if (!isFinite(dt) || dt <= 0) dt = 0;
  if (dt > 0.1) dt = 0.1;    // 掉帧/后台回来时别一步跳太远，物理会炸

  if (current && helper && playing) {
    const d = dt * speed;
    physAcc += d;
    let n = 0;
    try {
      if (physicsOn && ammoOk) {
        // 固定步长推进：物理与帧率解耦，帧率抖动不再变成刚体抖动
        while (physAcc >= PHYS_STEP && n < PHYS_MAX_STEPS) {
          helper.update(PHYS_STEP);
          physAcc -= PHYS_STEP;
          n++;
        }
      } else {
        // 关物理时没有步长敏感问题，按真实间隔走一次就够，省 CPU
        physAcc = 0;
        helper.update(d);
        n = 1;
      }
    } catch (e) {
      playing = false;
      physAcc = 0;
      $('btnPlay').textContent = '播放';
      $('btnPlay').classList.remove('on');
      showMsg(`播放出错\n${e.message || e}`, true);
    }
    if (n >= PHYS_MAX_STEPS) physAcc = 0;   // 攒得太多（后台回来/超低帧）就丢掉，别雪崩
    if (clip) {
      // 时间以 mixer 实际推进为准：物理被截断时，进度条不会跑到画面前面去
      const obj = helper.objects.get(current.mesh);
      if (obj && obj.mixer && clip.duration > 0) t = obj.mixer.time % clip.duration;
      else t += d;
      updateTimeUI();
    }
  }

  controls.update();
  renderer.render(scene, camera);
}

function loop() {
  requestAnimationFrame(loop);
  step();
}
loop();

// 无头/节流环境下 rAF 可能完全不回调，用定时器兜底补帧
setInterval(() => {
  if (performance.now() - lastTick > 400) step();
}, 200);

/* ---------------- 时间轴 ---------------- */

function updateTimeUI() {
  const dur = clip ? clip.duration : 0;
  $('tdur').textContent = dur ? fmtT(dur) : '—';
  $('tcur').textContent = dur ? fmtT(Math.min(t, dur)) : '0.00';
  const seek = $('seek');
  seek.max = String(Math.max(1, Math.round(dur * 1000)));
  if (!seekDragging) seek.value = String(Math.round(Math.min(t, dur) * 1000));
  seek.disabled = !dur;
}

function seekTo(nt) {
  t = nt;
  physAcc = 0;   // 拖进度条后物理已 reset，累加器也归零
  const obj = helper && current ? helper.objects.get(current.mesh) : null;
  if (!obj || !obj.mixer) { updateTimeUI(); return; }
  try {
    obj.mixer.setTime(nt);
    if (obj.physics) obj.physics.reset();
  } catch (e) { /* setTime 对某些轨道可能抛，忽略，保持原姿势 */ }
  updateTimeUI();
}

$('seek').addEventListener('pointerdown', () => { seekDragging = true; });
$('seek').addEventListener('input', () => { seekTo(Number($('seek').value) / 1000); });
$('seek').addEventListener('change', () => { seekDragging = false; });

/* ---------------- 统计 ---------------- */

function updateStats(sizeV) {
  if (!current) { $('stats').innerHTML = ''; return; }
  const mesh = current.mesh;
  const pos = mesh.geometry.attributes.position;
  const idx = mesh.geometry.index;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const obj = helper ? helper.objects.get(mesh) : null;
  const phys = obj && obj.physics ? obj.physics : null;

  let box = sizeV;
  if (!box) {
    const b = new THREE.Box3().setFromObject(mesh);
    box = b.getSize(new THREE.Vector3());
  }
  const lenFmt = (() => {
    const maxDim = Math.max(box.x, box.y, box.z) || 1;
    const dec = maxDim >= 100 ? 1 : maxDim >= 10 ? 2 : 3;
    return (v) => v.toFixed(dec);
  })();

  const chips = [
    ['文件', current.name],
    ['大小', fmtBytes(current.size)],
    ['顶点', fmtNum(pos ? pos.count : 0)],
    ['三角面', fmtNum(idx ? idx.count / 3 : (pos ? pos.count / 3 : 0))],
    ['材质', fmtNum(mats.filter(Boolean).length)],
    ['骨骼', fmtNum(mesh.skeleton ? mesh.skeleton.bones.length : 0)],
    ['物理', phys ? `${fmtNum(phys.bodies.length)} 刚体 / ${fmtNum(phys.constraints.length)} 约束` : '关'],
    ['尺寸', `${lenFmt(box.x)} × ${lenFmt(box.y)} × ${lenFmt(box.z)}`],
    ['动作', clip ? `${clip.name || 'clip'} ${fmtT(clip.duration)}` : '—'],
  ];
  $('stats').innerHTML = chips.map(([k, v]) => `<span class="chip">${esc(k)} <b>${esc(v)}</b></span>`).join('');

  if (DEBUG) {
    $('state').dataset.debug = JSON.stringify({
      size: [box.x, box.y, box.z].map((v) => +v.toFixed(3)),
      verts: pos ? pos.count : 0,
      bones: mesh.skeleton ? mesh.skeleton.bones.length : 0,
      bodies: phys ? phys.bodies.length : 0,
      clipDur: clip ? +clip.duration.toFixed(2) : 0,
      t: +t.toFixed(2),
      calls: renderer.info.render.calls,
      frame: renderer.info.render.frame,
    });
  }
}

/* ---------------- 左侧：模型目录 ---------------- */

const state = { roots: [], root: 0, rel: '' };

function markActive(rel) {
  document.querySelectorAll('#browser .row.file').forEach((el) => {
    el.classList.toggle('on', el.dataset.rel === rel);
  });
}

async function loadRoots() {
  try {
    const j = await api('/api/pmx/roots');
    state.roots = j.roots || [];
    const sel = $('roots');
    sel.innerHTML = state.roots.map((r, i) => `<option value="${i}">${esc(r.name)}${r.exists ? '' : '（不存在）'}</option>`).join('');
    if (!state.roots.length) {
      $('browser').innerHTML = '<div class="rows"><div class="hint">config.json 里没有 pmxview.roots</div></div>';
      return;
    }
    state.root = 0;
    state.rel = '';
    sel.value = '0';
    $('rootstate').textContent = state.roots[0].path;
    await loadDir('');
    loadVmds();
  } catch (e) {
    $('browser').innerHTML = `<div class="rows"><div class="hint">${esc(e.message)}</div></div>`;
  }
}

async function loadDir(rel) {
  const el = $('browser');
  try {
    const j = await api(`/api/pmx/list?root=${state.root}&dir=${encodeURIComponent(rel)}`);
    state.rel = j.rel || '';
    $('crumb').innerHTML = crumbHtml(j);
    const rows = [];
    if (j.parent !== null && j.parent !== undefined) {
      rows.push(`<div class="row dir" data-rel="${esc(j.parent)}"><span class="n">.. 上一级</span></div>`);
    }
    for (const d of j.dirs) {
      rows.push(`<div class="row dir" data-rel="${esc(d.rel)}"><span class="n">${esc(d.name)}/</span></div>`);
    }
    for (const f of j.files) {
      rows.push(`<div class="row file" data-rel="${esc(f.rel)}" data-size="${f.size}" title="${esc(f.rel)}">
        <span class="n">${esc(f.name)}</span><span class="m">${fmtBytes(f.size)}</span></div>`);
    }
    el.innerHTML = '<div class="rows">' + (rows.length ? rows.join('') : '<div class="hint">这个目录里没有子目录或 .pmx</div>') + '</div>';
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
      parts.push(`<a href="#" data-rel="${esc(acc)}">${esc(s)}</a>`);
    }
  }
  return parts.join(' / ');
}

$('roots').addEventListener('change', () => {
  state.root = Number($('roots').value);
  const r = state.roots[state.root];
  $('rootstate').textContent = r ? r.path : '';
  markActive(null);   // 换了根目录，别让另一个根里同名路径还挂着高亮
  loadDir('');
});

$('browser').addEventListener('click', (ev) => {
  const row = ev.target.closest('.row');
  if (!row) return;
  if (row.classList.contains('dir')) { loadDir(row.dataset.rel); return; }
  if (row.classList.contains('file')) { loadPmx(state.root, row.dataset.rel, Number(row.dataset.size)); }
});

$('crumb').addEventListener('click', (ev) => {
  const a = ev.target.closest('a');
  if (!a) return;
  ev.preventDefault();
  loadDir(a.dataset.rel);
});

/* ---------------- 左侧：动作列表 ---------------- */

async function loadVmds() {
  const sel = $('vmds');
  try {
    const j = await api('/api/pmx/vmds');
    const files = j.files || [];
    $('vmdstate').textContent = files.length ? `${files.length} 个` : (j.dir ? '没找到 .vmd' : '未配置目录');
    if (!files.length) return;

    // 按所在目录分组，方便区分「Girls动作」「JNS18 dance」这种批次
    const groups = new Map();
    for (const f of files) {
      const g = f.dir.replace(j.dir, '').replace(/^[\\/]/, '') || '（根目录）';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(f);
    }
    let html = '<option value="">不用动作（A-pose）</option>';
    for (const [g, list] of groups) {
      html += `<optgroup label="${esc(g)}">`;
      for (const f of list) {
        html += `<option value="${esc(f.path)}">${esc(f.name)}</option>`;
      }
      html += '</optgroup>';
    }
    sel.innerHTML = html;
  } catch (e) {
    $('vmdstate').textContent = e.message;
  }
}

$('vmds').addEventListener('change', () => loadVmd($('vmds').value));

/* ---------------- 工具栏 ---------------- */

$('btnPlay').addEventListener('click', () => {
  playing = !playing;
  $('btnPlay').textContent = playing ? '暂停' : '播放';
  $('btnPlay').classList.toggle('on', playing);
});

$('btnPhysics').addEventListener('click', () => {
  if (!ammoOk) { showMsg('Ammo 没初始化成功，物理不可用', true); return; }
  if (!helper || !current) return;
  physicsOn = !physicsOn;
  $('btnPhysics').classList.toggle('on', physicsOn);

  const obj = helper.objects.get(current.mesh);

  if (physicsOn && (!obj || !obj.physics)) {
    // 载入模型时物理是关的，当时根本没建物理对象，这时只能补建一次（之后不再重建）
    applyHelper();
    return;
  }

  // 其余情况只切开关，不重建 helper —— 重建会新开一份 Ammo 世界，旧的释放不掉
  helper.enable('physics', physicsOn);
  if (physicsOn && obj && obj.physics) obj.physics.reset();
  if (obj && obj.physics) {
    $('physinfo').textContent = physicsOn ? `物理 ${obj.physics.bodies.length} 刚体` : '物理关闭';
  } else {
    $('physinfo').textContent = physicsOn ? '物理不可用' : '物理关闭';
  }
  updateStats();
});

$('btnRotate').addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  $('btnRotate').classList.toggle('on', controls.autoRotate);
});

$('btnGrid').addEventListener('click', () => {
  grid.visible = !grid.visible;
  $('btnGrid').classList.toggle('on', grid.visible);
});

$('btnAxes').addEventListener('click', () => {
  axes.visible = !axes.visible;
  $('btnAxes').classList.toggle('on', axes.visible);
});

$('btnLight').addEventListener('click', () => {
  const light = scene.background.getHex() === BG_DARK;
  scene.background = new THREE.Color(light ? BG_LIGHT : BG_DARK);
  $('btnLight').classList.toggle('on', light);
});

$('btnReset').addEventListener('click', () => fitView());

$('speed').addEventListener('change', () => { speed = Number($('speed').value) || 1; });

window.addEventListener('keydown', (ev) => {
  if (ev.target && /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) return;
  if (ev.code === 'Space') { ev.preventDefault(); $('btnPlay').click(); }
  if (ev.key === 'f' || ev.key === 'F') fitView();
  if (ev.key === 'r' || ev.key === 'R') $('btnRotate').click();
});

/* ---------------- 启动 ---------------- */

window.__pmx = { get current() { return current; }, get helper() { return helper; }, get clip() { return clip; } };

loadRoots();
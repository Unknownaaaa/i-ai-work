import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { TGALoader } from '/static/vendor/mmd/loaders/TGALoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const stage = $('stage');

/* ---------------- 基础工具 ---------------- */

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function fmtBytes(n) {
  if (n == null) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(2) + ' MB';
}

const fmtNum = (n) => Math.round(n).toLocaleString('en-US');

// 同一组尺寸统一小数位：大模型给 1 位，小模型给 3 位，去掉尾随 0
function makeLenFmt(maxDim) {
  const dec = maxDim >= 100 ? 1 : 3;
  return (v) => v.toFixed(dec).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

async function api(url, opt) {
  const r = await fetch(url, opt);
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

/* ---------------- 场景 ---------------- */

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const BG_DARK = 0x0f1115;
const BG_LIGHT = 0xeef1f6;
scene.background = new THREE.Color(BG_DARK);

const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
camera.position.set(2.4, 1.8, 3.4);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true;
controls.autoRotateSpeed = 1.2;
controls.maxPolarAngle = Math.PI * 0.98;

const hemi = new THREE.HemisphereLight(0xffffff, 0x5a6577, 1.15);
const key = new THREE.DirectionalLight(0xffffff, 1.85);
key.position.set(4, 7, 5);
const fill = new THREE.DirectionalLight(0xc6d6ff, 0.65);
fill.position.set(-5, 3, -4);
scene.add(hemi, key, fill);

const grid = new THREE.GridHelper(10, 20, 0x3d4657, 0x262b35);
grid.material.transparent = true;
grid.material.opacity = 0.95;
scene.add(grid);

const axes = new THREE.AxesHelper(1);
scene.add(axes);

// 贴图统一走 manager：FBX 的外置贴图会拼成本地绝对路径（C:\...\a.png），
// 浏览器不能直接读，改写成后端 /api/glb/asset。GLB 的内嵌贴图是 blob/data URL，原样放过。
const manager = new THREE.LoadingManager();
manager.setURLModifier((url) => (
  /^[a-zA-Z]:[\\/]/.test(url) ? `/api/glb/asset?path=${encodeURIComponent(url)}` : url
));
// 浏览器解不了 TGA，FBXLoader 会问 manager 要 handler（拿到就用它，拿不到只 warn 然后跳过贴图）
manager.addHandler(/\.tga$/i, new TGALoader(manager));

const gltfLoader = new GLTFLoader(manager);
const fbxLoader = new FBXLoader(manager);

const clock = new THREE.Clock();

let current = null;       // { root }
let mixer = null;
let fit = null;           // { center, dist }
let wire = false;
let opaque = false;       // 强制不透明：把 BLEND 材质按不透明画，判断"透明"是模型自带还是渲染穿透

// 当前模型的材质实例（uuid -> material），以及每个材质的原始透明设置
const matMap = new Map();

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

let lastFrameAt = performance.now();

function tick() {
  lastFrameAt = performance.now();
  requestAnimationFrame(tick);
  const dt = clock.getDelta();
  if (mixer) mixer.update(dt);
  controls.update();
  renderer.render(scene, camera);
  // 帧号只在 ?debug 下写到标题：排查"画面不刷"时看它有没有在涨
  if (DEBUG && renderer.info.render.frame % 30 === 0) {
    document.title = `GLB 预览 · f${renderer.info.render.frame}`;
  }
}

// rAF 在部分环境会整体停摆（无窗口合成、标签被节流、最小化后某些版本不恢复），
// 那时画面会卡在最后一帧。用定时器兜底：超过 400ms 没有 rAF 回调就自己画一帧。
function drawOnce() {
  const dt = clock.getDelta();
  if (mixer) mixer.update(dt);
  controls.update();
  renderer.render(scene, camera);
  lastFrameAt = performance.now();
}
setInterval(() => {
  if (performance.now() - lastFrameAt > 400) drawOnce();
}, 200);

/* ---------------- 载入与信息 ---------------- */

function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      for (const k in m) {
        const v = m[k];
        if (v && v.isTexture) v.dispose();
      }
      if (m.dispose) m.dispose();
    }
  });
}

function clearCurrent() {
  if (mixer) { mixer.stopAllAction(); mixer = null; }
  matMap.clear();
  if (!current) return;
  scene.remove(current.root);
  disposeTree(current.root);
  current = null;
}

// 强制不透明：BLEND 材质在 three 里会关掉深度写入，内层很容易"看穿"；
// 这里把它按不透明画（alphaTest 0.5 保留镂空），方便判断透明到底是模型设定还是渲染问题。
function applyOpaque() {
  for (const m of matMap.values()) {
    const orig = m.userData.__orig;
    if (!orig) continue;
    if (opaque) {
      m.transparent = false;
      m.depthWrite = true;
      m.alphaTest = orig.transparent ? 0.5 : orig.alphaTest;
      m.opacity = 1;
    } else {
      m.transparent = orig.transparent;
      m.alphaTest = orig.alphaTest;
      m.depthWrite = orig.depthWrite;
      m.opacity = orig.opacity;
    }
    m.needsUpdate = true;
  }
}

function applyWire() {
  if (!current) return;
  current.root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m) m.wireframe = wire;
  });
}

function fitView() {
  if (!fit) return;
  const dir = new THREE.Vector3(0.55, 0.35, 0.78).normalize();
  camera.position.copy(fit.center).addScaledVector(dir, fit.dist);
  camera.near = Math.max(fit.dist / 2000, 0.0005);
  camera.far = fit.dist * 80;
  camera.updateProjectionMatrix();
  controls.target.copy(fit.center);
  controls.update();
}

function mount(model, meta) {
  clearCurrent();
  meta = meta || {};

  let root = model.scene || (model.scenes && model.scenes[0]) || null;
  if (!root) throw new Error('文件里没有场景节点');

  // FBX 的单位不统一：这批里 UnitScaleFactor 有 1 也有 100，而 FBXLoader 只把它塞进
  // userData、不做缩放。按包围盒判一次——几十到几千单位的多半是 cm（Maya/Max 默认单位），
  // 包一层 group 缩到米，不动模型自身变换。GLB 一律不碰。
  let unitNote = '';
  if (meta.kind === 'fbx') {
    root.updateMatrixWorld(true);
    const s0 = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
    const max0 = Math.max(s0.x, s0.y, s0.z);
    if (isFinite(max0) && max0 >= 50 && max0 <= 5000) {
      const wrap = new THREE.Group();
      wrap.name = 'fbx-unit-wrap';
      wrap.add(root);
      wrap.scale.setScalar(0.01);
      root = wrap;
      unitNote = `cm → m（原 ${fmtNum(max0)}）`;
    } else if (isFinite(max0) && max0 > 5000) {
      unitNote = `偏大未缩（${fmtNum(max0)} 单位）`;
    } else {
      unitNote = '原样';
    }

    // 这批 Maya 导出的 FBX 每个网格都带一层很暗的顶点色（其实是 AO/烘焙数据：脸均值 0.02、
    // 眼睛全 0、头发 0.17、身体 0.44），FBXLoader 见到 color 属性就无条件 vertexColors=true，
    // 贴图被乘成一片黑/发灰。顶点色在这里没有颜色语义，直接去掉，颜色只由贴图决定。GLB 不碰。
    root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.geometry && o.geometry.getAttribute('color')) o.geometry.deleteAttribute('color');
      const ms = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of ms) {
        if (m && m.vertexColors) { m.vertexColors = false; m.needsUpdate = true; }
      }
    });
  }

  // 先量包围盒再入场景：不合格的模型不该留在 scene 里（否则 clearCurrent 找不到它，会一直挂着）
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  if (!isFinite(size.x) || size.length() === 0) {
    disposeTree(root);
    throw new Error('模型包围盒为空（可能没有可见网格）');
  }
  scene.add(root);

  const stat = { meshes: 0, skinned: 0, verts: 0, tris: 0, bones: 0, nodes: 0, transparent: 0, morph: 0, materials: new Set(), textures: new Set() };
  root.traverse((o) => {
    stat.nodes++;
    if (o.isBone) stat.bones++;
    if (!o.isMesh) return;
    stat.meshes++;
    if (o.isSkinnedMesh) {
      stat.skinned++;
      // 蒙皮网格的 boundingSphere 还是绑定姿态的，摆好姿势后顶点可能跑到球外，
      // 于是被视锥剔除、整个模型不画（FBX 骨骼多的模型特别容易中）。
      // PMX 页也是这么处理的：这些模型量级小，关掉剔除比算动态包围球划算。
      o.frustumCulled = false;
    }
    if (o.morphTargetInfluences) stat.morph += o.morphTargetInfluences.length;
    const g = o.geometry;
    if (g) {
      const pos = g.getAttribute('position');
      if (pos) stat.verts += pos.count;
      if (g.index) stat.tris += g.index.count / 3;
      else if (pos) stat.tris += pos.count / 3;
    }
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      stat.materials.add(m.uuid);
      if (!matMap.has(m.uuid)) {
        matMap.set(m.uuid, m);
        if (!m.userData.__orig) {
          m.userData.__orig = {
            transparent: m.transparent,
            alphaTest: m.alphaTest,
            depthWrite: m.depthWrite,
            opacity: m.opacity,
          };
        }
        if (m.transparent) stat.transparent++;
      }
      for (const k in m) {
        const v = m[k];
        if (v && v.isTexture) stat.textures.add(v.uuid);
      }
    }
  });

  const center = box.getCenter(new THREE.Vector3());

  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const fov = (camera.fov * Math.PI) / 180;
  fit = { center: center.clone(), dist: (maxDim / 2) / Math.tan(fov / 2) * 1.75 };
  fitView();

  // 地面网格按模型体量铺开，落在模型脚下
  const span = Math.max(size.x, size.z, maxDim * 0.5) * 2.4;
  grid.scale.setScalar(Math.max(span, 0.001) / 10);
  grid.position.set(center.x, box.min.y, center.z);
  axes.scale.setScalar(Math.max(maxDim * 0.45, 0.001));
  axes.position.set(0, 0, 0);

  const anims = model.animations || [];
  if (anims.length) {
    mixer = new THREE.AnimationMixer(root);
    for (const clip of anims) mixer.clipAction(clip).play();
  }

  current = { root };
  applyWire();
  applyOpaque();
  grid.visible = $('btnGrid').classList.contains('on');
  axes.visible = $('btnAxes').classList.contains('on');

  const lenFmt = makeLenFmt(maxDim);
  const chips = [
    ['文件', meta.name || '—'],
    ['大小', fmtBytes(meta.size)],
    ['网格', fmtNum(stat.meshes)],
    ['顶点', fmtNum(stat.verts)],
    ['三角面', fmtNum(stat.tris)],
    ['材质', stat.transparent ? `${fmtNum(stat.materials.size)}（${fmtNum(stat.transparent)} 个混合透明）` : fmtNum(stat.materials.size)],
    ['贴图', fmtNum(stat.textures.size)],
    ['骨骼', fmtNum(stat.bones)],
    ['节点', fmtNum(stat.nodes)],
  ];
  if (stat.morph) chips.push(['表情', fmtNum(stat.morph)]);
  if (unitNote) chips.push(['单位', unitNote]);
  chips.push(['尺寸', `${lenFmt(size.x)} × ${lenFmt(size.y)} × ${lenFmt(size.z)}`]);
  chips.push(['动画', anims.length ? anims.map((a) => `${a.name || 'clip'} ${a.duration.toFixed(1)}s`).join('、') : '—']);
  $('stats').innerHTML = chips.map(([k, v]) => `<span class="chip">${esc(k)} <b>${esc(v)}</b></span>`).join('');

  const label = meta.path || meta.name || '';
  $('current').textContent = meta.local ? `${label}（本地文件）` : label;
  $('current').title = label;
  $('state').innerHTML = '<span class="dot ok"></span> 已载入';
  // 排查用：把取景与绘制结果挂到状态胶囊上，DOM 里直接读
  $('state').dataset.debug = JSON.stringify({
    size: [size.x, size.y, size.z].map((v) => +v.toFixed(3)),
    center: center.toArray().map((v) => +v.toFixed(3)),
    cam: camera.position.toArray().map((v) => +v.toFixed(3)),
    dist: +fit.dist.toFixed(3),
    gridScale: +grid.scale.x.toFixed(4),
    tris: Math.round(stat.tris),
    mats: stat.materials.size,
    transparent: stat.transparent,
    calls: renderer.info.render.calls,
    frame: renderer.info.render.frame,
  });
}

/* ---------------- 提示层 ---------------- */

function showMsg(text, isErr, raw) {
  const m = $('msg');
  m.className = 'msg' + (isErr ? ' err' : '');
  m.innerHTML = raw ? text : `<div class="box">${esc(text).replace(/\n/g, '<br>')}</div>`;
  m.style.display = 'grid';
  if (isErr) {
    $('state').innerHTML = '<span class="dot err"></span> 载入失败';
    $('state').dataset.debug = '';
  }
}
function hideMsg() { $('msg').style.display = 'none'; }

/* ---------------- 载入入口 ---------------- */

let seq = 0;
const DEBUG = new URLSearchParams(location.search).has('debug');

const dirOf = (p) => {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return i > 0 ? p.slice(0, i) : '';
};

// ImageLoader 是 `this.path + url` 直接拼的，不带分隔符，所以这里必须补尾斜杠，
// 否则会拼成 `C:\dirCH_x.png`
const resourceDirOf = (p) => {
  const d = dirOf(p);
  return d ? d + '\\' : '';
};

// 贴图缺失只记在控制台：不阻断模型显示，但排查"模型全黑"时先看这里
manager.onError = (url) => { console.warn('[贴图加载失败]', url); };

function loadUrl(path, name, size) {
  const my = ++seq;
  let lastPct = -1;
  let done = false;
  const isFbx = /\.fbx$/i.test(name || path);
  const url = `/api/glb/file?path=${encodeURIComponent(path)}`;
  showMsg(`载入中… ${name}`);

  const onModel = (model) => {
    done = true;
    const obj = model && model.isObject3D ? model : null;
    if (my !== seq) { if (obj) disposeTree(obj); return; }
    try {
      mount(obj ? { scene: obj, animations: obj.animations } : model,
        { name, size, path, kind: isFbx ? 'fbx' : 'glb' });
      hideMsg();
      markActive(path);
      postRecent(path);
    } catch (e) {
      showMsg(`载入失败：${name}\n${e.message || e}`, true);
    }
  };

  const onProgress = (xhr) => {
    // done 之后再来的 100% 进度不能把提示层又打开
    if (done || my !== seq || !xhr.total) return;
    const pct = Math.round((xhr.loaded / xhr.total) * 100);
    if (pct !== lastPct) { lastPct = pct; showMsg(`载入中… ${name} ${pct}%`); }
  };

  const onError = (err) => {
    done = true;
    if (my !== seq) return;
    showMsg(`载入失败：${name}\n${(err && err.message) || err}`, true);
  };

  if (isFbx) {
    fbxLoader.setResourcePath(resourceDirOf(path));   // 贴图按模型所在目录找
    fbxLoader.load(url, onModel, onProgress, onError);
  } else {
    gltfLoader.load(url, onModel, onProgress, onError);
  }
}

async function loadLocalFile(file) {
  const isFbx = /\.fbx$/i.test(file.name);
  if (!isFbx && !/\.glb$/i.test(file.name)) {
    showMsg('支持 .glb / .fbx。.gltf 需要外部 .bin 和贴图，先转成 glb 再拖进来。', true);
    return;
  }
  // 和 loadUrl 共用 seq：拖进来的文件优先，正在下载的远程模型作废
  const my = ++seq;
  showMsg(`载入中… ${file.name}`);
  try {
    const buf = await file.arrayBuffer();
    if (my !== seq) return;
    const onModel = (model) => {
      if (my !== seq) { if (model && model.isObject3D) disposeTree(model); return; }
      try {
        mount(model && model.isObject3D ? { scene: model, animations: model.animations } : model,
          { name: file.name, size: file.size, local: true, kind: isFbx ? 'fbx' : 'glb' });
        hideMsg();
        if (isFbx) console.warn('[FBX 本地拖入] 贴图为相对路径时取不到同级目录，建议从左侧目录打开');
      } catch (e) {
        showMsg(`载入失败：${file.name}\n${e.message || e}`, true);
      }
    };
    const onError = (err) => {
      if (my !== seq) return;
      showMsg(`载入失败：${file.name}\n${(err && err.message) || err}`, true);
    };
    if (isFbx) {
      fbxLoader.setResourcePath('');
      fbxLoader.parse(buf, '', onModel, onError);
      return;
    }
    gltfLoader.parse(buf, '', onModel, onError);
  } catch (e) {
    showMsg(`读文件失败：${file.name}\n${e.message || e}`, true);
  }
}

/* ---------------- 左侧浏览 ---------------- */

const state = { roots: [], root: 0, rel: '' };

function markActive(path) {
  document.querySelectorAll('#browser .row.file').forEach((el) => {
    el.classList.toggle('on', el.dataset.path === path);
  });
}

async function postRecent(path) {
  try {
    await fetch('/api/glb/recent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  } catch (e) { /* 最近打开记不上不影响预览 */ }
  loadRecent();
}

async function loadRecent() {
  const el = $('recent');
  try {
    const j = await api('/api/glb/recent');
    if (!j.items || !j.items.length) { el.innerHTML = '<div class="rows"><div class="hint">还没打开过</div></div>'; return; }
    el.innerHTML = '<div class="rows">' + j.items.map((it) => `
      <div class="row file${it.exists ? '' : ' gone'}" data-path="${esc(it.path)}" data-name="${esc(it.name)}" data-size="${it.size || 0}" title="${esc(it.path)}">
        <span class="n">${esc(it.name)}</span><span class="m">${it.exists ? fmtBytes(it.size) : '已移走'}</span>
      </div>`).join('') + '</div>';
  } catch (e) {
    el.innerHTML = `<div class="rows"><div class="hint">${esc(e.message)}</div></div>`;
  }
}

function crumbHtml(j) {
  const parts = (j.rel || '').split('/').filter(Boolean);
  const out = [`<a href="#" data-rel="">${esc(j.root)}</a>`];
  parts.forEach((p, i) => {
    out.push(`<a href="#" data-rel="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</a>`);
  });
  return out.join(' / ');
}

async function browse() {
  const el = $('browser');
  el.innerHTML = '<div class="rows"><div class="hint">读取中…</div></div>';
  try {
    const j = await api(`/api/glb/list?root=${state.root}&dir=${encodeURIComponent(state.rel)}`);
    $('crumb').innerHTML = crumbHtml(j);

    const rows = [];
    if (j.parent !== null && j.parent !== undefined) {
      rows.push(`<div class="row" data-rel="${esc(j.parent)}"><span class="n">↑ 上一层</span></div>`);
    }
    for (const d of j.dirs) {
      rows.push(`<div class="row" data-rel="${esc(d.rel)}"><span class="n">📁 ${esc(d.name)}</span></div>`);
    }
    for (const f of j.files) {
      rows.push(`<div class="row file" data-path="${esc(f.path)}" data-name="${esc(f.name)}" data-size="${f.size}" title="${esc(f.path)}">
        <span class="n">${esc(f.name)}</span><span class="m">${fmtBytes(f.size)}</span>
      </div>`);
    }
    if (!j.dirs.length && !j.files.length) rows.push('<div class="hint">这个目录里没有子目录或 .glb / .fbx</div>');
    el.innerHTML = '<div class="rows">' + rows.join('') + '</div>';
  } catch (e) {
    $('crumb').innerHTML = '';
    el.innerHTML = `<div class="rows"><div class="hint">${esc(e.message)}</div></div>`;
  }
}

async function initRoots() {
  try {
    const j = await api('/api/glb/roots');
    state.roots = j.roots || [];
    const sel = $('roots');
    sel.innerHTML = state.roots.map((r, i) =>
      `<option value="${i}">${esc(r.name)}${r.exists ? '' : '（不存在）'}</option>`).join('');
    const first = state.roots.findIndex((r) => r.exists);
    if (first >= 0) { state.root = first; sel.value = String(first); }
    sel.onchange = () => { state.root = Number(sel.value); state.rel = ''; browse(); };
    $('rootstate').textContent = state.roots.length ? '' : '没配置根目录';
    if (!state.roots.length) {
      $('browser').innerHTML = '<div class="rows"><div class="hint">config.json 的 glbview.roots 是空的</div></div>';
      return;
    }
    browse();
  } catch (e) {
    $('browser').innerHTML = `<div class="rows"><div class="hint">${esc(e.message)}</div></div>`;
  }
}

/* ---------------- 交互绑定 ---------------- */

$('browser').addEventListener('click', (ev) => {
  const row = ev.target.closest('.row');
  if (!row) return;
  if (row.dataset.path) {
    loadUrl(row.dataset.path, row.dataset.name, Number(row.dataset.size));
  } else if (row.dataset.rel !== undefined) {
    state.rel = row.dataset.rel;
    browse();
  }
});

$('crumb').addEventListener('click', (ev) => {
  const a = ev.target.closest('a');
  if (!a) return;
  ev.preventDefault();
  state.rel = a.dataset.rel;
  browse();
});

$('recent').addEventListener('click', (ev) => {
  const row = ev.target.closest('.row');
  if (!row || row.classList.contains('gone')) return;
  loadUrl(row.dataset.path, row.dataset.name, Number(row.dataset.size));
});

$('btnLocal').onclick = () => $('picker').click();
$('picker').onchange = (ev) => {
  const f = ev.target.files && ev.target.files[0];
  if (f) loadLocalFile(f);
  ev.target.value = '';
};

$('btnRotate').onclick = (ev) => {
  controls.autoRotate = !controls.autoRotate;
  ev.currentTarget.classList.toggle('on', controls.autoRotate);
};
$('btnWire').onclick = (ev) => {
  wire = !wire;
  ev.currentTarget.classList.toggle('on', wire);
  applyWire();
};
$('btnOpaque').onclick = (ev) => {
  opaque = !opaque;
  ev.currentTarget.classList.toggle('on', opaque);
  applyOpaque();
};
$('btnGrid').onclick = (ev) => {
  grid.visible = !grid.visible;
  ev.currentTarget.classList.toggle('on', grid.visible);
};
$('btnAxes').onclick = (ev) => {
  axes.visible = !axes.visible;
  ev.currentTarget.classList.toggle('on', axes.visible);
};
$('btnLight').onclick = (ev) => {
  const on = !ev.currentTarget.classList.contains('on');
  ev.currentTarget.classList.toggle('on', on);
  scene.background = new THREE.Color(on ? BG_LIGHT : BG_DARK);
  grid.material.opacity = on ? 0.55 : 0.95;
};
$('btnReset').onclick = () => fitView();

// 拖拽本地文件
let dragDepth = 0;
stage.addEventListener('dragenter', (ev) => {
  ev.preventDefault();
  dragDepth++;
  $('dropmask').classList.add('on');
});
stage.addEventListener('dragover', (ev) => {
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'copy';
});
stage.addEventListener('dragleave', (ev) => {
  ev.preventDefault();
  // 拖过 canvas / 按钮等子元素时也会触发 dragleave，relatedTarget 还在 stage 内就不算离开
  if (ev.relatedTarget && stage.contains(ev.relatedTarget)) return;
  dragDepth = 0;
  $('dropmask').classList.remove('on');
});
stage.addEventListener('drop', (ev) => {
  ev.preventDefault();
  dragDepth = 0;
  $('dropmask').classList.remove('on');
  const f = ev.dataTransfer.files && ev.dataTransfer.files[0];
  if (f) loadLocalFile(f);
});

// 快捷键：F 重置视角、R 自动旋转、W 线框
window.addEventListener('keydown', (ev) => {
  if (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
  const k = ev.key.toLowerCase();
  if (k === 'f') $('btnReset').click();
  if (k === 'r') $('btnRotate').click();
  if (k === 'w') $('btnWire').click();
});

/* ---------------- 启动 ---------------- */

// 调试句柄：页面出问题（模型看不见、帧不刷）时可在控制台直接查
window.__glb = {
  scene, camera, controls, renderer, grid, axes, fitView, loadUrl,
  get root() { return current && current.root; },
  get fit() { return fit; },
  get stats() { return renderer.info.render; },
};

resize();
tick();
initRoots();
loadRecent();
$('state').innerHTML = '<span class="dot"></span> 就绪 · 选个模型';

// 深链：/glb?path=<模型绝对路径> 直接打开（排障和从别处跳过来都省一次点击）
const autoPath = new URLSearchParams(location.search).get('path');
if (autoPath) loadUrl(autoPath, autoPath.split(/[\\/]/).pop(), null);
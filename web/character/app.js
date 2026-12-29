/* 角色卡固定链路前端：1 读图反推自动同步 → 2 三视图 → 3 角色设定图原型 */
const $ = (id) => document.getElementById(id);

const TURN_MODEL = 'qwen_image_2.1_turbo_int8_convrot.safetensors';
const PARTS_DEFAULT = ['发饰', '领口', '腰封', '袖口', '裙摆', '配饰'];
const FIELD_KEYS = [
  'name', 'world', 'class_name', 'element', 'quote',
  'gender_age', 'hair', 'eyes', 'face', 'outfit', 'accessories', 'weapon',
  'personality', 'background', 'abilities', 'weakness',
];
const FIELD_DEFS = [
  { k: 'name', l: '角色名' },
  { k: 'world', l: '世界 / 作品' },
  { k: 'class_name', l: '职业 / 身份' },
  { k: 'element', l: '属性' },
  { k: 'quote', l: '台词', wide: true },
  { k: 'gender_age', l: '年龄印象 / 体态' },
  { k: 'hair', l: '发型发色' },
  { k: 'eyes', l: '瞳色' },
  { k: 'face', l: '面部特征' },
  { k: 'outfit', l: '服装', wide: true },
  { k: 'accessories', l: '配饰', wide: true },
  { k: 'weapon', l: '武器 / 道具' },
  { k: 'personality', l: '性格', area: true, wide: true },
  { k: 'background', l: '背景', area: true, wide: true },
  { k: 'abilities', l: '能力', area: true, wide: true },
  { k: 'weakness', l: '弱点 / 反差', area: true, wide: true },
];

function defaultFields() {
  return {
    name: '', world: '星陨灵墟', class_name: '', element: '', quote: '',
    gender_age: '', hair: '', eyes: '', face: '', outfit: '', accessories: '',
    weapon: '', personality: '', background: '', abilities: '', weakness: '',
    outfit_parts: PARTS_DEFAULT.slice(),
    palette_names: [],
  };
}

const state = {
  file: null,
  url: '',
  tag: '',
  desc: '',
  tagJob: null,
  descJob: null,
  uploadedImage: '',
  uploadedImagePath: '',
  turnUrl: '',
  turnPath: '',
  turnJob: null,
  analyzeJob: null,
  fields: defaultFields(),
  palette: [],
  paletteNames: [],
  models: null,
  recommended: {},
  modelsReady: false,
  busy: false,
  promptTouched: false,
  promptSrc: 'describe',
  cardSavedId: 0,
};

/* ---------------- 小工具 ---------------- */

async function apiJson(url, opts) {
  const res = await fetch(url, opts);
  let body = null;
  try { body = await res.json(); } catch (e) { /* 非 JSON */ }
  if (!res.ok) {
    const msg = (body && (body.detail || body.error)) || ('HTTP ' + res.status);
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return body;
}

let toastTimer = null;
function toast(msg, isErr) {
  let el = $('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    el.innerHTML = '<span></span><button class="btn" id="toastClose">知道了</button>';
    document.body.appendChild(el);
    el.querySelector('#toastClose').onclick = () => el.remove();
  }
  el.className = 'toast' + (isErr ? ' err' : '');
  el.querySelector('span').textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), isErr ? 9000 : 5500);
}

function setStatus(id, text, cls) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = 'status' + (cls ? ' ' + cls : '');
}

function stripQuote(s) {
  return String(s || '').trim().replace(/^[「『"']+/, '').replace(/[」』"']+$/, '');
}

/* ---------------- 初始化 ---------------- */

async function boot() {
  buildEditors();
  buildBreaks();
  bindEvents();
  renderAll();
  checkHealth();
  loadStats();
  await loadModels();
  updateButtons();
}

async function loadModels() {
  try {
    const j = await apiJson('/api/interrogate/models');
    state.models = j;
    state.recommended = j.recommended || {};
    state.modelsReady = true;
    const tagModel = state.recommended.tag || j.default_model || 'qwen3vl_4b_fp8_scaled.safetensors';
    const descModel = state.recommended.describe || j.default_model || 'qwen3vl_8b_w4a8.safetensors';
    state.tagModel = tagModel;
    state.descModel = descModel;
    $('s1hint').textContent = '模型：标签 4B / 描述 8B';
  } catch (e) {
    // ComfyUI 还没起时先给兜底；等后端在线会自动重试
    state.tagModel = state.tagModel || 'qwen3vl_4b_fp8_scaled.safetensors';
    state.descModel = state.descModel || 'qwen3vl_8b_w4a8.safetensors';
    $('s1hint').textContent = '模型列表暂未取到，ComfyUI 起来后可重试';
    setTimeout(loadModels, 5000);
  }
}

async function loadStats() {
  try {
    const j = await apiJson('/api/interrogate/stats');
    $('libstats').textContent = `标签库 ${j.tags} · 描述库 ${j.descriptions}`;
    $('libstats').title = j.db || '';
  } catch (e) {
    $('libstats').textContent = '库：—';
  }
}

async function checkHealth() {
  const el = $('health');
  try {
    const j = await apiJson('/api/health');
    const c = j.comfy || {};
    if (c.ok) {
      el.innerHTML = '<span class="dot ok"></span> ComfyUI ' + (c.version || '在线');
      el.title = c.url || '';
      return;
    }
    if (c.state === 'starting') {
      el.innerHTML = '<span class="dot warn"></span> ComfyUI 启动中…';
      setTimeout(checkHealth, 5000);
      return;
    }
    el.innerHTML = '<span class="dot err"></span> ComfyUI 未连接';
    el.title = c.error || c.launch_error || '';
  } catch (e) {
    el.innerHTML = '<span class="dot err"></span> 后端未启动';
  }
}

/* ---------------- 编辑器与卡片渲染 ---------------- */

function buildEditors() {
  const grid = $('fieldGrid');
  grid.innerHTML = '';
  FIELD_DEFS.forEach((d) => {
    const lab = document.createElement('label');
    if (d.wide) lab.className = 'wide';
    const span = document.createElement('span');
    span.textContent = d.l;
    lab.appendChild(span);
    const el = document.createElement(d.area ? 'textarea' : 'input');
    if (!d.area) el.type = 'text';
    if (d.area) el.rows = 2;
    el.dataset.field = d.k;
    el.addEventListener('input', () => {
      state.fields[d.k] = el.value;
      renderSheet();
    });
    lab.appendChild(el);
    grid.appendChild(lab);
  });

  const parts = $('partsGrid');
  parts.innerHTML = '';
  for (let i = 0; i < 6; i++) {
    const lab = document.createElement('label');
    const span = document.createElement('span');
    span.textContent = '第 ' + (i + 1) + ' 格';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.dataset.part = String(i);
    inp.value = state.fields.outfit_parts[i] || PARTS_DEFAULT[i];
    inp.addEventListener('input', () => {
      state.fields.outfit_parts[i] = inp.value;
      renderSheet();
    });
    lab.append(span, inp);
    parts.appendChild(lab);
  }
}

function buildBreaks() {
  const wrap = $('breaks');
  wrap.innerHTML = '';
  for (let i = 0; i < 6; i++) {
    const d = document.createElement('div');
    d.className = 'break-card';
    const crop = document.createElement('div');
    crop.className = 'crop c' + i;
    const label = document.createElement('div');
    label.className = 'part-label';
    label.contentEditable = 'true';
    label.spellcheck = false;
    label.dataset.part = String(i);
    label.textContent = state.fields.outfit_parts[i] || PARTS_DEFAULT[i];
    label.addEventListener('input', () => {
      const v = label.textContent.trim();
      state.fields.outfit_parts[i] = v;
      const inp = document.querySelector(`[data-part="${i}"]`);
      if (inp && inp.tagName === 'INPUT') inp.value = v;
    });
    d.append(crop, label);
    wrap.appendChild(d);
  }
}

function syncEditorsFromState() {
  FIELD_DEFS.forEach((d) => {
    const el = document.querySelector(`[data-field="${d.k}"]`);
    if (el) el.value = state.fields[d.k] || '';
  });
  for (let i = 0; i < 6; i++) {
    const inp = document.querySelector(`#partsGrid [data-part="${i}"]`);
    if (inp) inp.value = state.fields.outfit_parts[i] || PARTS_DEFAULT[i];
  }
}

const COLOR_FALLBACK = {
  银白: '#e8e6e8', 白色: '#f5f5f5', 灰色: '#a6a5aa', 黑色: '#252a38',
  冰蓝: '#a8c8e8', 蓝色: '#5b86c8', 深蓝: '#293454', 青色: '#7fc8c8',
  淡紫: '#c8b6dc', 紫色: '#8b6bb0', 粉色: '#e8b6c4', 红色: '#c84a4a',
  橙色: '#d8955a', 棕色: '#6b4a3a', 米黄: '#e6d6b0', 黄色: '#d8c25a', 绿色: '#6ba878',
};

function renderPalette() {
  const wrap = $('shPalette');
  const pal = (state.palette || []).slice(0, 4);
  const names = (state.paletteNames || []).filter(Boolean);
  wrap.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const p = pal[i];
    const sw = document.createElement('div');
    sw.className = 'swatch';
    const nm = p ? (names[i] || p.name || ('色 ' + (i + 1))) : (names[i] || '—');
    const dot = document.createElement('i');
    dot.style.background = p ? p.hex : (COLOR_FALLBACK[nm] || 'rgba(180,190,205,.35)');
    const name = document.createElement('span');
    name.textContent = nm;
    name.title = p ? (p.hex + ' · ' + (p.name || '')) : (COLOR_FALLBACK[nm] || '');
    sw.append(dot, name);
    wrap.appendChild(sw);
  }
}

function renderSheet() {
  const f = state.fields;
  $('shName').textContent = f.name || '未命名角色';
  $('shWorld').textContent = f.world || '—';
  $('shClass').textContent = f.class_name || '职业';
  $('shElement').textContent = f.element || '属性';
  $('shQuote').textContent = f.quote ? '「' + stripQuote(f.quote) + '」' : '「—」';

  const appearance = [f.hair, f.eyes, f.face].filter(Boolean).join('；');
  const outfit = [f.outfit, f.accessories].filter(Boolean).join('；');
  const background = [f.background, f.weakness ? ('弱点：' + f.weakness) : ''].filter(Boolean).join('；');
  $('shAppearance').textContent = appearance || '—';
  $('shOutfit').textContent = outfit || '—';
  $('shPersonality').textContent = f.personality || '—';
  $('shBackground').textContent = background || '—';
  $('shAbilities').textContent = f.abilities || '—';
  $('shWeapon').textContent = f.weapon || '—';
  $('shGender').textContent = f.gender_age || '—';

  const sheet = $('sheet');
  sheet.style.setProperty('--hero', state.url ? `url("${state.url}")` : 'none');
  const hero = $('shHero');
  if (state.url) {
    hero.src = state.url;
    hero.hidden = false;
    $('heroEmpty').hidden = true;
  } else {
    hero.hidden = true;
    $('heroEmpty').hidden = false;
  }

  const tvBg = state.turnUrl ? `url("${state.turnUrl}")` : 'none';
  [1, 2, 3].forEach((n) => { $('tv' + n).style.backgroundImage = tvBg; });

  document.querySelectorAll('.part-label').forEach((el) => {
    const i = Number(el.dataset.part);
    if (document.activeElement !== el) {
      el.textContent = f.outfit_parts[i] || PARTS_DEFAULT[i];
    }
  });
  renderPalette();
}

function renderAll() {
  syncEditorsFromState();
  renderSheet();
}

/* ---------------- 文件与第 1 步 ---------------- */

function bindEvents() {
  $('drop').onclick = () => $('file').click();
  $('repick').onclick = (e) => { e.stopPropagation(); $('file').click(); };
  $('file').onchange = (e) => {
    if (e.target.files && e.target.files[0]) selectFile(e.target.files[0]);
    e.target.value = '';
  };
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
    e.preventDefault(); drop.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
    e.preventDefault(); drop.classList.remove('over');
  }));
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) selectFile(f);
  });

  $('tagText').addEventListener('input', () => {
    state.tag = $('tagText').value;
    if (!state.promptTouched) rebuildPrompt();
  });
  $('descText').addEventListener('input', () => {
    state.desc = $('descText').value;
    if (!state.promptTouched) rebuildPrompt();
  });
  $('turnPrompt').addEventListener('input', () => {
    state.promptTouched = true;
    updateButtons();
  });

  $('promptSrc').querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => {
      state.promptSrc = btn.dataset.src;
      $('promptSrc').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
      rebuildPrompt();
    };
  });

  $('run1').onclick = runStep1;
  $('run2').onclick = runStep2;
  $('run3').onclick = runStep3;
  $('saveCard').onclick = saveCard;
  $('printCard').onclick = () => window.print();
}

function resetForNewImage() {
  state.tag = '';
  state.desc = '';
  state.tagJob = null;
  state.descJob = null;
  state.uploadedImage = '';
  state.uploadedImagePath = '';
  state.turnUrl = '';
  state.turnPath = '';
  state.turnJob = null;
  state.analyzeJob = null;
  state.fields = defaultFields();
  state.palette = [];
  state.paletteNames = [];
  state.promptTouched = false;
  state.cardSavedId = 0;
  $('tagText').value = '';
  $('descText').value = '';
  $('turnPrompt').value = '';
  $('turnPreview').hidden = true;
  $('turnPreview').removeAttribute('src');
  $('s1hint').textContent = '';
  $('s2hint').textContent = '';
  $('s3hint').textContent = '';
  setStatus('s1st', '等待反推');
  setStatus('s2st', '等待第 1 步');
  setStatus('s3st', '等待第 1 步');
  $('cardMeta').textContent = '未保存';
  renderAll();
}

async function selectFile(f) {
  if (!f || !f.type.startsWith('image/')) {
    toast('请选择图片文件', true);
    return;
  }
  if (state.url) URL.revokeObjectURL(state.url);
  state.file = f;
  state.url = URL.createObjectURL(f);
  $('srcRow').hidden = false;
  $('srcThumb').src = state.url;
  $('srcName').textContent = f.name;
  $('srcJobs').textContent = '上传后自动反推…';
  resetForNewImage();
  $('srcThumb').src = state.url;

  const myUrl = state.url;
  extractPaletteFromUrl(myUrl).then((pal) => {
    if (state.url !== myUrl) return;
    state.palette = pal;
    renderPalette();
  });
  await runStep1();
}

function rebuildPrompt() {
  const tag = (state.tag || '').trim();
  const desc = (state.desc || '').trim();
  let text = '';
  if (state.promptSrc === 'tag') text = tag;
  else if (state.promptSrc === 'both') text = [desc, tag].filter(Boolean).join(', ');
  else text = desc || tag;
  $('turnPrompt').value = text;
  state.promptTouched = false;
  updateButtons();
}

async function interrogateOnce(mode, file, model) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('model', model || '');
  fd.append('mode', mode);
  fd.append('max_length', '512');
  return apiJson('/api/interrogate/one', { method: 'POST', body: fd });
}

async function syncInterrogate(mode, file, res, model) {
  if (!res || !(res.text || '').trim()) return null;
  return apiJson('/api/interrogate/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode,
      items: [{
        file: file.name,
        text: res.text.trim(),
        model: res.model || model,
        seconds: res.seconds,
      }],
    }),
  });
}

async function runStep1() {
  if (state.busy || !state.file) {
    if (!state.file) toast('先上传一张角色立绘', true);
    return;
  }
  if (!state.modelsReady) await loadModels();
  state.busy = true;
  updateButtons();
  setStatus('s1st', '反推中…', 'running');
  $('s1hint').textContent = '先跑标签（4B）…';
  renderAll();

  let tagRes = null;
  let descRes = null;
  let tagErr = '';
  let descErr = '';
  let syncMsg = [];

  try {
    try {
      tagRes = await interrogateOnce('tag', state.file, state.tagModel);
      state.tag = tagRes.text || '';
      $('tagText').value = state.tag;
      state.tagJob = tagRes;
      try {
        const sy = await syncInterrogate('tag', state.file, tagRes, state.tagModel);
        if (sy) syncMsg.push(`标签 +${sy.added} / 跳过 ${sy.skipped}`);
      } catch (e) { syncMsg.push('标签同步失败：' + e.message); }
    } catch (e) {
      tagErr = e.message;
    }

    $('s1hint').textContent = '再跑描述（8B）…';
    try {
      descRes = await interrogateOnce('describe', state.file, state.descModel);
      state.desc = descRes.text || '';
      $('descText').value = state.desc;
      state.descJob = descRes;
      try {
        const sy = await syncInterrogate('describe', state.file, descRes, state.descModel);
        if (sy) syncMsg.push(`描述 +${sy.added} / 跳过 ${sy.skipped}`);
      } catch (e) { syncMsg.push('描述同步失败：' + e.message); }
    } catch (e) {
      descErr = e.message;
    }

    const okJob = descRes || tagRes;
    if (okJob) {
      state.uploadedImage = okJob.image || '';
      state.uploadedImagePath = okJob.image_path || '';
      if (!state.promptTouched) rebuildPrompt();
      const codes = [tagRes && tagRes.code, descRes && descRes.code].filter(Boolean).join(' / ');
      $('srcJobs').textContent = '反推任务 ' + codes + (syncMsg.length ? ' · ' + syncMsg.join(' · ') : '');
      setStatus('s1st', descRes && tagRes ? '已完成' : '部分完成', descRes && tagRes ? 'done' : 'error');
      setStatus('s2st', '可生成三视图');
      setStatus('s3st', '可读图补设定');
      $('s1hint').textContent = (descRes && tagRes ? '标签 + 描述已自动同步' : '有一项失败，可点「开始反推」重试');
      toast('反推完成' + (syncMsg.length ? '：' + syncMsg.join('；') : ''), !!(tagErr || descErr));
      if (tagErr || descErr) {
        $('s1hint').textContent += '（' + [tagErr && ('标签：' + tagErr), descErr && ('描述：' + descErr)].filter(Boolean).join('；') + '）';
      }
      loadStats();
    } else {
      setStatus('s1st', '失败', 'error');
      $('s1hint').textContent = [tagErr && ('标签：' + tagErr), descErr && ('描述：' + descErr)].filter(Boolean).join('；');
      toast('反推失败：' + $('s1hint').textContent, true);
    }
  } finally {
    state.busy = false;
    updateButtons();
  }
}

/* ---------------- 第 2 步：三视图 ---------------- */

async function runStep2() {
  if (state.busy) return;
  const prompt = ($('turnPrompt').value || '').trim();
  if (!prompt) {
    toast('提示词是空的：先完成第 1 步或手填角色描述', true);
    return;
  }
  state.busy = true;
  updateButtons();
  setStatus('s2st', '生成中…', 'running');
  $('s2hint').textContent = 'Qwen-Image 2.1 · 1536×640 · 约 15s';
  try {
    const j = await apiJson('/api/txt2img/one', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        preset: 'turnaround',
        model: TURN_MODEL,
        width: 1536,
        height: 640,
        steps: 8,
        cfg: 1.0,
        guidance: -1,
        sampler: 'euler',
        scheduler: 'simple',
        seed: -1,
        negative: '',
        upscale: 'none',
        source: 'character',
        source_items: [state.tagJob && state.tagJob.code, state.descJob && state.descJob.code].filter(Boolean),
      }),
    });
    state.turnJob = j;
    state.turnUrl = j.url || ('/api/txt2img/image/' + j.job_id);
    state.turnPath = j.image_path || '';
    $('turnPreview').src = state.turnUrl;
    $('turnPreview').hidden = false;
    $('s2hint').textContent = `完成 · ${j.seconds}s · ${j.code}`;
    setStatus('s2st', '已完成', 'done');
    setStatus('s3st', '可读图补设定');
    renderSheet();
    toast(`三视图完成（${j.code}，${j.seconds}s）`);
  } catch (e) {
    setStatus('s2st', '失败', 'error');
    $('s2hint').textContent = e.message;
    toast('三视图失败：' + e.message, true);
  } finally {
    state.busy = false;
    updateButtons();
  }
}

/* ---------------- 第 3 步：读图补设定 ---------------- */

function applyAnalyzeFields(fields) {
  if (!fields || typeof fields !== 'object') return;
  FIELD_KEYS.forEach((k) => {
    const v = fields[k];
    if (typeof v === 'string' && v.trim()) state.fields[k] = v.trim();
  });
  if (Array.isArray(fields.outfit_parts) && fields.outfit_parts.length) {
    const parts = fields.outfit_parts.map((x) => String(x).trim()).filter(Boolean);
    for (let i = 0; i < 6; i++) {
      if (parts[i]) state.fields.outfit_parts[i] = parts[i];
    }
  }
  if (Array.isArray(fields.palette_names) && fields.palette_names.length) {
    state.paletteNames = fields.palette_names.map((x) => String(x).trim()).filter(Boolean);
  } else if (!state.paletteNames.length) {
    state.paletteNames = [];
  }
}

async function runStep3() {
  if (state.busy) return;
  if (!state.uploadedImage) {
    toast('先完成第 1 步上传并反推，才有原图给读图模型', true);
    return;
  }
  state.busy = true;
  updateButtons();
  setStatus('s3st', '读图补设定中…', 'running');
  $('s3hint').textContent = 'Qwen3-VL 8B 读原图，约 10–20s';
  try {
    const j = await apiJson('/api/character/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: state.uploadedImage,
        image_path: state.uploadedImagePath,
        model: state.descModel || '',
      }),
    });
    state.analyzeJob = j;
    applyAnalyzeFields(j.fields);
    if (Array.isArray(j.palette) && j.palette.length) state.palette = j.palette;
    syncEditorsFromState();
    renderSheet();
    setStatus('s3st', '已完成', 'done');
    $('s3hint').textContent = `完成 · ${j.seconds}s · ${j.code}` +
      (j.parsed ? ' · 已解析为结构化字段' : ' · 模型未返回严格 JSON，原文在任务记录里，可手动改字段');
    toast(`角色卡字段已生成（${j.code}，${j.seconds}s）`);
  } catch (e) {
    setStatus('s3st', '失败', 'error');
    $('s3hint').textContent = e.message;
    toast('读图补设定失败：' + e.message, true);
  } finally {
    state.busy = false;
    updateButtons();
  }
}

/* ---------------- 保存 / 配色提取 ---------------- */

async function saveCard() {
  if (state.busy) return;
  state.busy = true;
  updateButtons();
  try {
    const payload = {
      fields: Object.assign({}, state.fields, { palette_names: state.paletteNames }),
      palette: state.palette,
      source_image: state.uploadedImage,
      source_path: state.uploadedImagePath,
      turnaround_path: state.turnPath,
    };
    const j = await apiJson('/api/character/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.cardSavedId = j.card && j.card.id || 0;
    $('cardMeta').textContent = '已保存 #' + state.cardSavedId;
    toast('角色卡已保存到库（#' + state.cardSavedId + '）');
  } catch (e) {
    toast('保存失败：' + e.message, true);
  } finally {
    state.busy = false;
    updateButtons();
  }
}

function colorName(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const v = max / 255, s = max === 0 ? 0 : (max - min) / max;
  let h = 0;
  if (max !== min) {
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    h = (h * 60 + 360) % 360;
  }
  if (v < 0.16) return '黑色';
  if (s < 0.10) return v > 0.86 ? '银白' : (v > 0.52 ? '灰色' : '深灰');
  if (h < 15 || h >= 345) return s < 0.42 ? '粉色' : '红色';
  if (h < 40) return v < 0.52 ? '棕色' : '橙色';
  if (h < 70) return s < 0.35 ? '米黄' : '黄色';
  if (h < 160) return '绿色';
  if (h < 200) return '青色';
  if (h < 255) {
    if (v < 0.38) return '深蓝';
    if (v > 0.72 && s < 0.38) return '冰蓝';
    return s < 0.55 ? '冰蓝' : '蓝色';
  }
  return s < 0.42 ? '淡紫' : '紫色';
}

function extractPaletteFromUrl(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const S = 96;
        const cv = document.createElement('canvas');
        cv.width = S; cv.height = S;
        const ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, S, S);
        const data = ctx.getImageData(0, 0, S, S).data;
        const bg = [data[0], data[1], data[2]];
        const buckets = new Map();
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 120) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          if (Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) < 30) continue;
          const key = (r >> 4) + ',' + (g >> 4) + ',' + (b >> 4);
          let cur = buckets.get(key);
          if (!cur) { cur = { r: 0, g: 0, b: 0, n: 0 }; buckets.set(key, cur); }
          cur.r += r; cur.g += g; cur.b += b; cur.n += 1;
        }
        const rows = Array.from(buckets.values()).sort((a, b) => b.n - a.n);
        const out = [];
        for (let pass = 0; pass < 2 && out.length < 4; pass++) {
          for (const c of rows) {
            if (!c.n) continue;
            const r = Math.round(c.r / c.n), g = Math.round(c.g / c.n), b = Math.round(c.b / c.n);
            const gap = pass === 0 ? 130 : 30;
            if (out.some((x) => Math.abs(x.rgb[0] - r) + Math.abs(x.rgb[1] - g) + Math.abs(x.rgb[2] - b) < gap)) continue;
            if (pass === 0 && Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) < 30) continue;
            out.push({
              hex: '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''),
              rgb: [r, g, b],
              name: colorName(r, g, b),
            });
            if (out.length >= 4) break;
          }
        }
        resolve(out);
      } catch (e) {
        resolve([]);
      }
    };
    img.onerror = () => resolve([]);
    img.src = url;
  });
}

/* ---------------- 按钮状态 ---------------- */

function updateButtons() {
  const busy = state.busy;
  if ($('run1')) {
    $('run1').disabled = busy || !state.file;
    $('run1').textContent = busy ? '处理中…' : (state.uploadedImage ? '重新反推（自动同步）' : '开始反推（自动同步）');
  }
  if ($('run2')) $('run2').disabled = busy || !($('turnPrompt').value || '').trim();
  if ($('run3')) $('run3').disabled = busy || !state.uploadedImage;
  if ($('saveCard')) $('saveCard').disabled = busy;
  if ($('printCard')) $('printCard').disabled = false;
}

boot();
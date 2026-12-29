/* 图生图页：1–3 张参考图 + 一句指令，调本地 FLUX3 Klein 改图。
   多图时提示词里用 image 1 / image 2 指代（图 1 是主图，画布尺寸跟它走）。
   结果卡片左边是喂进去的那几张参考图、右边是产出图。 */

const $ = (id) => document.getElementById(id);

/* 指令库：句子存在库里（后端 img2img_prompts 表），类型是 config 里固定的 13 类。
   每条带 need_images —— 参考图不够时 chip 置灰，避免点了出废图。 */
let LIB = { types: [], items: [] };
let LIB_EDIT = 0;        // 正在改的库条目 id，0 = 新增
let CAND = [];           // 当前这轮候选指令
let SUGGING = false;

let OPT = null;          // /api/img2img/options
let SRCS = [];           // [{ file, url, name, w, h }]，[0] 是主图
let MAXI = 3;
let BUSY = false;
let T0 = 0;
let TIMER = null;
const ITEMS = [];        // 由近到远

// ---------- 小工具 ----------

function fmtSec(s) {
  if (s === null || s === undefined) return '—';
  return s >= 60 ? `${(s / 60).toFixed(1)} 分钟` : `${s.toFixed(1)} 秒`;
}

function esc(s) {
  return String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function setNote(id, key) {
  const el = $(id);
  if (!el) return;
  el.textContent = ((OPT && OPT.param_notes) || {})[key] || '';
}

function openLightbox(src) {
  $('lightimg').src = src;
  $('lightbox').classList.add('on');
}
$('lightbox').addEventListener('click', () => $('lightbox').classList.remove('on'));

// ---------- 初始化 ----------

async function loadOptions() {
  OPT = await (await fetch('/api/img2img/options')).json();
  MAXI = OPT.max_images || 3;

  const models = OPT.models || [];
  $('model').innerHTML = models.map((m) =>
    `<option value="${esc(m.id)}"${m.id === OPT.default_model ? ' selected' : ''}>${m.recommend ? '★ ' : ''}${esc(m.label || m.id)}</option>`
  ).join('');
  $('sampler').innerHTML = (OPT.samplers || []).map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
  $('scheduler').innerHTML = (OPT.schedulers || []).map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');

  $('srcHint').textContent = `拖进来或点一下选 · 最多 ${MAXI} 张`;
  $('dropNote').textContent = `支持 png · jpg · webp · bmp，单张 ≤ ${OPT.max_upload_mb || 30}MB`;
  applyModel();
}

// ---------- 指令库 ----------

function typeOf(kind) {
  return (LIB.types || []).find((t) => t.id === kind) || {};
}

async function loadPrompts() {
  try {
    LIB = await (await fetch('/api/img2img/prompts')).json();
  } catch (e) {
    LIB = { types: [], items: [] };
  }
  renderTips();
  renderLibList();
}

function renderTips() {
  // 还没放图时按「放一张就能用」的口径先铺出来，让用户知道有这些句子
  const n = Math.max(1, SRCS.length);
  // 每个类型只铺一条代表句，否则 27 条挤成一坨；想换别的句子去「指令库」面板点。
  const seen = new Set();
  const picks = [];
  (LIB.items || []).forEach((it) => {
    if (it.enabled === 0 || seen.has(it.kind)) return;
    seen.add(it.kind);
    if (n < (it.need_images || 1)) return;      // 图不够就不显示，省得点了没用
    picks.push(it);
  });
  $('tips').innerHTML = picks.map((it) =>
    `<span class="t" data-lib="${it.id}" title="${esc(it.note || typeOf(it.kind).rule || '')}">${esc(it.label || it.kind)}</span>`
  ).join('');
  $('tips').querySelectorAll('.t').forEach((el) => {
    el.addEventListener('click', () => {
      const it = picks.find((x) => x.id === +el.dataset.lib);
      if (!it) return;
      $('ins').value = it.text;
      $('ins').focus();
      $('status').textContent = `已填入「${it.label}」这句，改成你要的再跑`;
    });
  });
}

function renderLibList() {
  const box = $('liblist');
  const items = LIB.items || [];
  if (!items.length) {
    box.innerHTML = '<div class="hint">库里还没有句子</div>';
  } else {
    box.innerHTML = items.map((it) => `
      <div class="libitem">
        <span class="k">${esc(it.label || it.kind)}${it.need_images > 1 ? ' · ' + it.need_images + '图' : ''}</span>
        <span class="t2">${esc(it.text)}</span>
        <button class="btn" data-edit="${it.id}">改</button>
        <button class="btn" data-del="${it.id}">删</button>
      </div>`).join('');
    box.querySelectorAll('button[data-edit]').forEach((b) => {
      b.addEventListener('click', () => fillLibForm(items.find((x) => x.id === +b.dataset.edit)));
    });
    box.querySelectorAll('button[data-del]').forEach((b) => {
      b.addEventListener('click', () => removeLibItem(+b.dataset.del));
    });
  }

  const sel = $('libKind');
  if (!sel.options.length) {
    sel.innerHTML = (LIB.types || []).map((t) =>
      `<option value="${esc(t.id)}">${esc(t.label)}${t.need_images > 1 ? '（' + t.need_images + ' 图）' : ''}</option>`).join('');
  }
}

function fillLibForm(it) {
  if (!it) return;
  LIB_EDIT = it.id;
  $('libKind').value = it.kind || '';
  $('libLabel').value = it.label || '';
  $('libNeed').value = it.need_images || 1;
  $('libText').value = it.text || '';
  $('libNote').value = it.note || '';
  $('libText').focus();
}

function clearLibForm() {
  LIB_EDIT = 0;
  $('libLabel').value = '';
  $('libNeed').value = 1;
  $('libText').value = '';
  $('libNote').value = '';
}

async function saveLibItem() {
  const text = $('libText').value.trim();
  if (!text) { alert('指令原文不能空'); return; }
  const body = {
    id: LIB_EDIT || undefined,
    kind: $('libKind').value,
    label: $('libLabel').value.trim() || typeOf($('libKind').value).label || '',
    text,
    need_images: +$('libNeed').value || 1,
    note: $('libNote').value.trim(),
    enabled: 1,
  };
  const r = await fetch('/api/img2img/prompts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) { alert(typeof j.detail === 'string' ? j.detail : '存不进去'); return; }
  clearLibForm();
  await loadPrompts();
  $('status').textContent = '指令已存';
}

async function removeLibItem(id) {
  const it = (LIB.items || []).find((x) => x.id === id);
  if (!it) return;
  if (!confirm(`删掉这条？\n\n${it.text}`)) return;
  const r = await fetch(`/api/img2img/prompts/${id}`, { method: 'DELETE' });
  if (!r.ok) { alert('删不掉，看后端日志'); return; }
  if (LIB_EDIT === id) clearLibForm();
  await loadPrompts();
}

$('libBtn').addEventListener('click', () => { renderLibList(); $('lib').showModal(); });
$('libClose').addEventListener('click', () => $('lib').close());
$('libClear').addEventListener('click', clearLibForm);
$('libSave').addEventListener('click', saveLibItem);

// ---------- 让模型出候选 ----------

function renderCands() {
  const box = $('cands');
  if (!CAND.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = 'flex';
  box.innerHTML = CAND.map((c, i) =>
    `<div class="cand" data-c="${i}"><span class="k">${esc(c.label || '通用')}</span><p>${esc(c.text)}</p></div>`).join('');
  box.querySelectorAll('.cand').forEach((el) => {
    el.addEventListener('click', () => {
      $('ins').value = CAND[+el.dataset.c].text;
      $('ins').focus();
    });
  });
}

async function suggest() {
  if (SUGGING) return;
  if (!SRCS.length) { alert('先放至少一张参考图'); return; }
  SUGGING = true;
  $('sugBtn').disabled = true;
  $('sugTip').style.display = 'block';
  $('sugTip').textContent = '正在按这几张图想候选（本地 4B，约 6–12 秒）…';

  const fd = new FormData();
  SRCS.forEach((s, i) => fd.append('files', s.file, s.file.name || `image${i + 1}.png`));
  try {
    const r = await fetch('/api/img2img/suggest', { method: 'POST', body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : JSON.stringify(j));
    CAND = j.items || [];
    renderCands();
    $('sugTip').className = 'hint';       // 上一次失败留的红色要清掉
    $('sugTip').textContent = CAND.length
      ? `${CAND.length} 条候选 · ${fmtSec(j.seconds)} · 点一条就填进上面`
      : '模型这次没给出能用的句子，再点一次试试';
  } catch (e) {
    $('sugTip').textContent = '出候选失败：' + e.message;
    $('sugTip').className = 'err-msg';
  } finally {
    SUGGING = false;
    $('sugBtn').disabled = false;
  }
}

$('sugBtn').addEventListener('click', suggest);

function curModel() {
  const id = $('model').value;
  return (OPT.models || []).find((m) => m.id === id) || {};
}

function applyModel() {
  const mc = curModel();
  const sizes = mc.sizes || [];
  const def = mc.default_size || (sizes[0] && sizes[0].id);
  $('size').innerHTML = sizes.map((s) =>
    `<option value="${esc(s.id)}"${s.id === def ? ' selected' : ''}>${esc(s.label)}</option>`).join('');
  const d = mc.defaults || {};
  $('steps').value = d.steps || 8;
  $('sampler').value = d.sampler || 'euler';
  $('scheduler').value = d.scheduler || 'simple';
  applySize();
  setNote('noteModel', 'model');
  // 模型自己的说明优先（参数区那句通用文案只是兜底）；推荐档标在句首
  const mc2 = curModel();
  if (mc2) {
    const base = ((OPT && OPT.param_notes) || {}).model || '';
    const tag = mc2.recommend ? `【${mc2.tier_label || '推荐'}】` : '';
    $('noteModel').textContent = tag + (mc2.note || base);
  }
  setNote('noteSteps', 'steps');
  setNote('noteSeed', 'seed');
  setNote('noteSampler', 'sampler');
  setNote('noteScheduler', 'scheduler');
}

function applySize() {
  const s = (curModel().sizes || []).find((x) => x.id === $('size').value) || {};
  $('noteSize').textContent = s.note || '';
}

$('model').addEventListener('change', applyModel);
$('size').addEventListener('change', applySize);

// ---------- 参考图（1–3 张） ----------

function renderSrcs() {
  const box = $('srcs');
  box.innerHTML = SRCS.map((s, i) => `
    <div class="src${i === 0 ? ' main' : ''}">
      <div class="pic"><img src="${s.url}" alt="图 ${i + 1}" data-zoom="${i}"></div>
      <div class="bar">
        <span class="tag">图 ${i + 1}${i === 0 ? ' · 主图' : ''}</span>
        <span class="name">${esc(s.name)}</span>
        <span data-dims="${i}">${s.w ? `${s.w}×${s.h}` : ''}</span>
        <button class="btn" data-del="${i}">删掉</button>
      </div>
    </div>`).join('');

  box.querySelectorAll('img[data-zoom]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.src));
    img.addEventListener('load', () => {
      const i = +img.dataset.zoom;
      if (SRCS[i] && !SRCS[i].w) {
        SRCS[i].w = img.naturalWidth;
        SRCS[i].h = img.naturalHeight;
        const span = box.querySelector(`[data-dims="${i}"]`);
        if (span) span.textContent = `${SRCS[i].w}×${SRCS[i].h}`;
      }
    });
  });
  box.querySelectorAll('button[data-del]').forEach((btn) => {
    btn.addEventListener('click', () => removeSrc(+btn.dataset.del));
  });

  $('drop').style.display = SRCS.length >= MAXI ? 'none' : 'block';
  $('srcHint').textContent = SRCS.length
    ? `已选 ${SRCS.length} 张 · 最多 ${MAXI} 张`
    : `拖进来或点一下选 · 最多 ${MAXI} 张`;
  updateHint();
  renderTips();          // 图数变了，可用的指令句子也跟着变
}

function updateHint() {
  const el = $('srchint');
  if (SRCS.length <= 1) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.innerHTML = `现在有 <b>${SRCS.length}</b> 张参考图。指令里要指名哪样东西来自哪张：`
    + `<b>image 1</b> 是主图（画布尺寸跟它走）`
    + SRCS.slice(1).map((_, i) => `，<b>image ${i + 2}</b>`).join('')
    + `。例如 <code>the girl from image 1 wearing the hat from image 2</code>`;
}

function addFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  let skipped = 0;
  for (const file of files) {
    if (SRCS.length >= MAXI) { skipped++; continue; }
    if (!/\.(png|jpe?g|webp|bmp)$/i.test(file.name || '')) { skipped++; continue; }
    if (file.size > (OPT.max_upload_mb || 30) * 1024 * 1024) { skipped++; continue; }
    SRCS.push({ file, url: URL.createObjectURL(file), name: file.name, w: 0, h: 0 });
  }
  $('file').value = '';
  renderSrcs();
  if (skipped) {
    $('status').textContent = `跳过了 ${skipped} 个文件（超数量 / 格式不支持 / 太大）`;
  }
}

function removeSrc(i) {
  const s = SRCS[i];
  if (s && s.url && s.url.startsWith('blob:')) URL.revokeObjectURL(s.url);
  SRCS.splice(i, 1);
  renderSrcs();
}

function clearSrcs() {
  SRCS.forEach((s) => { if (s.url && s.url.startsWith('blob:')) URL.revokeObjectURL(s.url); });
  SRCS = [];
  $('file').value = '';
  renderSrcs();
}

$('drop').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => addFiles(e.target.files));

['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => {
  if (e.target.closest && e.target.closest('#drop')) { e.preventDefault(); $('drop').classList.add('over'); }
}));
['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
  if (e.target.closest && e.target.closest('#drop')) { e.preventDefault(); $('drop').classList.remove('over'); }
}));
document.addEventListener('drop', (e) => {
  if (e.target.closest && e.target.closest('#drop')) {
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  }
});

// ---------- 生成 ----------

function tick() {
  $('speed').textContent = `已跑 ${((Date.now() - T0) / 1000).toFixed(0)}s`;
}

async function start() {
  if (BUSY) return;
  if (!SRCS.length) { alert('先选至少一张参考图'); return; }
  const ins = $('ins').value.trim();
  if (!ins) { alert('写一句要改什么，比如 change the shirt to bright red'); return; }

  BUSY = true;
  $('start').disabled = true;
  $('status').textContent = '跑着…';
  $('status').className = 'hint';
  T0 = Date.now();
  TIMER = setInterval(tick, 400);

  const fd = new FormData();
  SRCS.forEach((s, i) => fd.append('files', s.file, s.file.name || `image${i + 1}.png`));
  fd.append('prompt', ins);
  fd.append('model', $('model').value);
  fd.append('size', $('size').value);
  fd.append('steps', $('steps').value);
  fd.append('seed', $('seed').value);
  fd.append('sampler', $('sampler').value);
  fd.append('scheduler', $('scheduler').value);

  try {
    const r = await fetch('/api/img2img/one', { method: 'POST', body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : JSON.stringify(j));
    $('status').textContent = `好了，${fmtSec(j.seconds)}`;
    ITEMS.unshift({
      id: j.job_id, code: j.code, state: 'done',
      image: j.image, image_path: j.image_path,
      prompt: j.instruction, params: j.params, seconds: j.seconds,
      source_urls: j.source_urls || [j.source_url],
    });
    render();
  } catch (e) {
    $('status').textContent = '失败：' + e.message;
    $('status').className = 'err-msg';
  } finally {
    BUSY = false;
    $('start').disabled = false;
    clearInterval(TIMER);
    $('speed').textContent = '';
  }
}

$('start').addEventListener('click', start);
$('ins').addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') start();
});

// ---------- 结果列表 ----------

function render() {
  const box = $('list');
  if (!ITEMS.length) {
    box.innerHTML = '<div class="empty">还没有改过图</div>';
    return;
  }
  box.innerHTML = ITEMS.map((it) => {
    // 缩略图地址可能已经带 query（source/35?i=0），加防缓存参数时要用 & 而不是 ?
    const bust = (u) => `${u}${u.includes('?') ? '&' : '?'}t=${it.id}`;
    const thumb = it.state === 'done' && it.image_path
      ? `<div class="pic"><img src="${bust(`/api/img2img/image/${it.id}`)}" alt=""></div>`
      : '<div class="pic"></div>';
    const urls = it.source_urls || (it.source_url ? [it.source_url] : []);
    const srcs = urls.length
      ? `<div class="imgs">${urls.map((u, i) =>
          `<div class="mini"><img src="${bust(u)}" alt="图 ${i + 1}"><i>图 ${i + 1}</i></div>`).join('')}</div>`
      : '';
    return `
      <div class="res" data-id="${it.id}">
        <div class="col">
          <div class="lb">参考图${urls.length > 1 ? `（${urls.length} 张）` : ''}</div>
          ${srcs}
        </div>
        <div class="col">
          <div class="lb">改完</div>
          ${thumb}
        </div>
        <div>
          <div class="meta">
            <span class="code">${esc(it.code)}</span>
            <span class="st ${it.state}">${it.state === 'done' ? '完成' : it.state === 'error' ? '失败' : '跑着'}</span>
            <span>${fmtSec(it.seconds)}</span>
            <span>· ${esc(it.params && it.params.steps ? it.params.steps + ' 步' : '')}</span>
            <span>· ${esc(it.params && it.params.size ? it.params.size : '')}</span>
          </div>
          <p class="txt">${esc(it.prompt)}</p>
          <div class="acts">
            ${it.state === 'done' ? `<button class="btn" data-act="again" data-id="${it.id}">拿这张继续改</button>` : ''}
            ${it.state === 'done' ? `<button class="btn" data-act="zoom" data-id="${it.id}">看大图</button>` : ''}
            ${it.image_path ? `<button class="btn" data-act="path" data-id="${it.id}">复制路径</button>` : ''}
            ${it.params && it.params.seed !== undefined ? `<button class="btn" data-act="seed" data-id="${it.id}">回填参数</button>` : ''}
          </div>
        </div>
      </div>`;
  }).join('');

  box.querySelectorAll('img').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.src));
  });
  box.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => act(btn.dataset.act, +btn.dataset.id));
  });
}

async function act(kind, id) {
  const it = ITEMS.find((x) => x.id === id);
  if (!it) return;
  if (kind === 'zoom') { openLightbox(`/api/img2img/image/${id}`); return; }
  if (kind === 'path') {
    try { await navigator.clipboard.writeText(it.image_path || ''); $('status').textContent = '路径已复制'; }
    catch (e) { alert(it.image_path || ''); }
    return;
  }
  if (kind === 'seed') {
    const p = it.params || {};
    if (p.steps) $('steps').value = p.steps;
    if (p.seed !== undefined && p.seed !== null) $('seed').value = p.seed;
    if (p.sampler) $('sampler').value = p.sampler;
    if (p.scheduler) $('scheduler').value = p.scheduler;
    if (p.size_id) { $('size').value = p.size_id; applySize(); }
    $('ins').value = it.prompt || '';
    $('status').textContent = '参数已回填（参考图没动）';
    return;
  }
  if (kind === 'again') {
    // 把这张产出加进参考图位；已经满 3 张就替换最后一张
    const r = await fetch(`/api/img2img/image/${id}`);
    const blob = await r.blob();
    const f = new File([blob], `edit_${it.code}.png`, { type: blob.type || 'image/png' });
    const item = { file: f, url: URL.createObjectURL(blob), name: f.name, w: 0, h: 0 };
    if (SRCS.length >= MAXI) removeSrc(SRCS.length - 1);
    SRCS.push(item);
    renderSrcs();
    $('ins').value = '';
    $('ins').focus();
    $('status').textContent = SRCS.length > 1
      ? `已加到图 ${SRCS.length}，写指令时用它`
      : '已把它设为参考图，写下一句改什么';
  }
}

async function loadResults() {
  try {
    const j = await (await fetch('/api/img2img/results?limit=30')).json();
    (j.items || []).forEach((row) => {
      let params = {};
      try { params = JSON.parse(row.params || '{}'); } catch (e) { params = {}; }
      const paths = params.input_paths || (params.input_image_path ? [params.input_image_path] : []);
      ITEMS.push({
        id: row.id, code: row.code, state: row.state,
        image: row.image, image_path: row.image_path,
        prompt: params.instruction || row.result || '',
        params, seconds: row.seconds,
        source_urls: row.state === 'done'
          ? paths.map((_, i) => `/api/img2img/source/${row.id}?i=${i}`)
          : [],
      });
    });
    render();
  } catch (e) {
    $('list').innerHTML = `<div class="empty">历史读不出来：${esc(e.message)}</div>`;
  }
}

// ---------- 健康 ----------

async function check() {
  const el = $('health');
  try {
    const j = await (await fetch('/api/health')).json();
    if (j.comfy && j.comfy.ok) {
      el.innerHTML = `<span class="dot ok"></span> ComfyUI 在线 · ${Math.round((j.comfy.vram_free_mb || 0) / 1024)}G 空闲显存`;
    } else {
      el.innerHTML = '<span class="dot err"></span> ComfyUI 未连接';
    }
  } catch (e) {
    el.innerHTML = '<span class="dot err"></span> 后端未启动';
  }
}

(async function init() {
  await loadOptions();
  await loadPrompts();
  renderSrcs();
  await loadResults();
  check();
})();
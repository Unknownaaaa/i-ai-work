/* 文生图页：提示词只从标签库 / 描述库里挑，不手填；参数由后端注册表驱动。 */
const $ = (id) => document.getElementById(id);

const state = {
  cfg: null,          // /api/txt2img/models 的返回
  model: null,        // 当前模型配置对象
  preset: null,       // 当前出图规格对象（plain / turnaround / alpha）
  tab: 'tags',        // tags | describe
  tags: [],
  tagsTotal: 0,       // 全库条数
  tagsMatched: 0,     // 当前搜索命中条数
  descs: [],
  descsTotal: 0,
  libSeq: 0,          // 标签搜索请求序号，丢掉过期响应
  searchTimer: null,
  picked: [],         // [{kind:'tag'|'desc'|'reuse', text}]
  items: [],          // 结果列表，旧 → 新
  running: false,
  keyword: '',
};

/* ---------- 小工具 ---------- */

async function api(url, opts) {
  const res = await fetch(url, opts);
  let body = null;
  try { body = await res.json(); } catch (e) { /* 非 JSON */ }
  if (!res.ok) {
    const msg = (body && (body.detail || body.error)) || ('HTTP ' + res.status);
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return body;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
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
  toastTimer = setTimeout(() => el.remove(), isErr ? 9000 : 5000);
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/* ---------- 加载 ---------- */

const FAMILY_LABELS = {
  anima: 'Anima 系 · 二次元',
  qwen: 'Qwen-Image · 细节最强',
  zimage: 'Z-Image 系',
  flux: 'FLUX 系 · 快且写实',
  krea: 'Krea 系',
  sdxl: 'SDXL 系',
  sd15: 'SD1.5 系 · 最快',
};

function buildModelSelect(models, defaultId) {
  const groups = [];
  const seen = {};
  for (const m of models) {
    const f = m.family || 'other';
    if (!seen[f]) { seen[f] = { f, items: [] }; groups.push(seen[f]); }
    seen[f].items.push(m);
  }
  return groups.map((g) => {
    const label = FAMILY_LABELS[g.f] || g.f;
    const opts = g.items.map((m) =>
      // ★ 是推荐档（档位细分为「快 / 细节」，写在下面的说明里）
      `<option value="${esc(m.id)}"${m.id === defaultId ? ' selected' : ''}>${m.recommend ? '★ ' : ''}${esc(m.label)}</option>`
    ).join('');
    return `<optgroup label="${esc(label)}">${opts}</optgroup>`;
  }).join('');
}

async function loadConfig() {
  const cfg = await api('/api/txt2img/models');
  state.cfg = cfg;
  const presets = cfg.presets || [];
  $('preset').innerHTML = presets.map((p) =>
    `<option value="${esc(p.id)}">${esc(p.label)}</option>`
  ).join('');
  $('model').innerHTML = buildModelSelect(cfg.models || [], cfg.default_model);
  $('sampler').innerHTML = cfg.samplers.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
  $('scheduler').innerHTML = cfg.schedulers.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
  $('upscale').innerHTML = (cfg.upscalers || [{ id: 'none', label: '不放大（原尺寸）' }])
    .map((u) => `<option value="${esc(u.id)}">${esc(u.label)}</option>`).join('');
  $('negative').value = cfg.common_negative || '';
  $('count').max = cfg.max_count || 8;

  const notes = cfg.param_notes || {};
  bindNote('noteModel', notes.model);
  bindNote('noteSize', notes.size);
  bindNote('noteSteps', notes.steps);
  bindNote('noteCfg', notes.cfg);
  bindNote('noteSampler', notes.sampler);
  bindNote('noteScheduler', notes.scheduler);
  bindNote('noteSeed', notes.seed);
  bindNote('noteCount', notes.count);
  bindNote('noteNegative', notes.negative);
  bindNote('noteGuidance', notes.guidance);
  bindNote('noteUpscale', notes.upscale);

  applyPreset(cfg.presets && cfg.presets.length ? cfg.presets[0].id : 'plain');
  renderLibStats(cfg.libraries);
}

function bindNote(id, text) {
  const el = $(id);
  el.textContent = text || '';
  el.title = text || '';
}

function applyPreset(presetId) {
  const presets = state.cfg.presets || [];
  const p = presets.find((x) => x.id === presetId) || presets[0] || { id: 'plain' };
  state.preset = p;
  const note = $('notePreset');
  note.textContent = p.note || '';
  note.title = p.note || '';

  // 规格可以锁模型（三视图 / 透明底只放 Qwen），也可以放开全部
  const allowed = p.models || [];
  const list = allowed.length
    ? (state.cfg.models || []).filter((m) => allowed.indexOf(m.id) >= 0)
    : (state.cfg.models || []);
  const cur = $('model').value;
  const keep = list.some((m) => m.id === cur) ? cur : (list[0] || {}).id;
  $('model').innerHTML = buildModelSelect(list, keep);

  // 透明底不能放大：超分只处理 RGB，会冲掉 alpha
  const noUp = !!(p.rgba || p.id === 'alpha');
  const upSel = $('upscale');
  upSel.disabled = noUp;
  if (noUp) upSel.value = 'none';
  bindNote('noteUpscale', noUp
    ? '透明底素材不能放大：超分会把透明通道冲掉。要放大就换「常规单图」。'
    : (state.cfg.param_notes || {}).upscale);

  applyModel(keep);
  renderPicked();
}

function applyModel(modelId) {
  const m = (state.cfg.models || []).find((x) => x.id === modelId) || (state.cfg.models || [])[0];
  if (!m) return;
  state.model = m;
  // 规格如果规定了尺寸（三视图固定 12:5 横幅），就用规格的，覆盖模型自己的尺寸表
  const presetSizes = (state.preset && state.preset.sizes && state.preset.sizes.length) ? state.preset.sizes : null;
  const size = $('size');
  const pool = presetSizes || m.sizes || [];
  const dflt = presetSizes ? presetSizes[0] : (m.default_size || pool[0] || { w: 832, h: 1216 });
  size.innerHTML = pool.map((s) => {
    const on = s.w === dflt.w && s.h === dflt.h ? ' selected' : '';
    return `<option value="${s.w}x${s.h}"${on}>${s.w}×${s.h}　${esc(s.label || '')}</option>`;
  }).join('');
  const d = m.defaults || {};
  $('steps').value = d.steps || 28;
  $('cfg').value = d.cfg || 5;
  const lim = m.limits || {};
  if (lim.steps) { $('steps').min = lim.steps[0]; $('steps').max = lim.steps[1]; }
  if (lim.cfg) { $('cfg').min = lim.cfg[0]; $('cfg').max = lim.cfg[1]; }
  $('sampler').value = d.sampler || 'dpmpp_2m';
  $('scheduler').value = d.scheduler || 'karras';
  // guidance 只有 FLUX 系用得上：该模型声明了才显示，其他模型藏起来
  const g = m.guidance || 0;
  $('fieldGuidance').style.display = g > 0 ? '' : 'none';
  $('guidance').value = g > 0 ? g : 3.5;
  $('noteModel').title = [m.note, m.measured].filter(Boolean).join(' · ');
  // 模型说明：推荐档标在句首，后面接这个模型自己的白话说明
  const baseNote = (state.cfg.param_notes || {}).model || '';
  $('noteModel').textContent = (m.recommend ? `【${m.tier_label || '推荐'}】` : '') + (m.note || baseNote);
  $('noteSize').title = (state.cfg.param_notes || {}).size + '（' + (m.measured || '') + '）';
}

function renderLibStats(lib) {
  if (lib) {
    $('libstats').textContent = `标签库 ${lib.tags} · 描述库 ${lib.descriptions}`;
  }
}

const TAG_PAGE = 200;

async function loadLib() {
  await Promise.all([loadTags(state.keyword, false), loadDescs()]);
}

async function loadTags(q, append) {
  const seq = ++state.libSeq;
  const kw = (q || '').trim();
  const offset = append ? state.tags.length : 0;
  const r = await api(`/api/interrogate/tags?limit=${TAG_PAGE}&offset=${offset}&q=${encodeURIComponent(kw)}`);
  if (seq !== state.libSeq) return; // 已经有更新的搜索请求发出，这次结果作废
  const items = r.items || [];
  state.tagsTotal = r.total || 0;
  state.tagsMatched = (r.matched != null) ? r.matched : state.tagsTotal;
  if (append) {
    const seen = new Set(state.tags.map((t) => t.tag));
    state.tags = state.tags.concat(items.filter((t) => !seen.has(t.tag)));
  } else {
    state.tags = items;
  }
  renderLibStats({ tags: state.tagsTotal, descriptions: state.descsTotal });
  if (state.tab === 'tags') renderLib();
}

async function loadDescs() {
  const descs = await api('/api/interrogate/descriptions?limit=300');
  state.descs = descs.items || [];
  state.descsTotal = descs.total || 0;
  renderLibStats({ tags: state.tagsTotal, descriptions: state.descsTotal });
  if (state.tab === 'describe') renderLib();
}

async function checkHealth() {
  const el = $('health');
  try {
    const j = await api('/api/health');
    if (j.comfy && j.comfy.ok) {
      el.innerHTML = `<span class="dot ok"></span> ComfyUI ${esc(j.comfy.version || '')}`;
    } else {
      el.innerHTML = '<span class="dot warn"></span> ComfyUI 未就绪';
    }
  } catch (e) {
    el.innerHTML = '<span class="dot err"></span> 后端未连上';
  }
}

async function loadHistory() {
  try {
    const r = await api('/api/jobs?tool=txt2img&limit=40');
    state.items = (r.items || [])
      .filter((j) => j.state !== 'running')
      .map(jobToItem)
      .reverse();
    render();
  } catch (e) {
    console.warn('history failed', e);
  }
}

function jobToItem(job) {
  let params = {};
  try { params = job.params ? JSON.parse(job.params) : {}; } catch (e) { params = {}; }
  return {
    fromHistory: true,
    jobId: job.id,
    code: job.code,
    state: job.state,
    seconds: job.seconds,
    params,
    prompt: job.result || '',
    error: job.error,
    model: job.model,
    imgUrl: `/api/txt2img/image/${job.id}`,
  };
}

/* ---------- 左栏：挑提示词 ---------- */

function setTab(tab) {
  state.tab = tab;
  $('tabTags').classList.toggle('on', tab === 'tags');
  $('tabDesc').classList.toggle('on', tab === 'describe');
  $('search').style.display = tab === 'tags' ? '' : 'none';
  $('search').placeholder = '搜标签…';
  renderLib();
}

function renderLib() {
  const box = $('lib');
  if (state.tab === 'tags') {
    const kw = state.keyword.trim();
    const list = state.tags;
    if (!list.length) {
      box.innerHTML = `<div class="empty">${kw ? '没有匹配的标签' : '标签库还是空的：先去「读图反推提示词」跑几张图，再点「同步标签」'}</div>`;
      return;
    }
    const chosen = new Set(state.picked.filter((p) => p.kind === 'tag').map((p) => p.text.toLowerCase()));
    const rows = list.map((t) => {
      const on = chosen.has((t.tag || '').toLowerCase()) ? ' on' : '';
      // 展示：有中文映射就显示中文，没有就显示英文原文；回填提示词始终用英文键 t.tag
      const shown = t.zh || t.display || t.tag;
      return `<div class="lib-row${on}" data-tag="${esc(t.tag)}" title="${esc(t.tag)}">
        <span class="t">${esc(shown)}</span>
      </div>`;
    });
    if (list.length < state.tagsMatched) {
      rows.push(`<div class="lib-row more" id="tagsMore"><span class="t">加载更多（已显示 ${list.length} / ${state.tagsMatched}）</span></div>`);
    }
    box.innerHTML = rows.join('');
    box.querySelectorAll('.lib-row[data-tag]').forEach((row) => {
      row.onclick = () => toggleTag(row.dataset.tag);
    });
    const more = $('tagsMore');
    if (more) {
      more.onclick = () => {
        loadTags(state.keyword, true).catch((e) => toast('加载失败：' + e.message, true));
      };
    }
  } else {
    if (!state.descs.length) {
      box.innerHTML = '<div class="empty">描述库还是空的：去反推页用「描述模式」跑几张图，再点「同步描述」</div>';
      return;
    }
    const cur = state.picked.find((p) => p.kind === 'desc');
    box.innerHTML = state.descs.map((d, i) => {
      const on = cur && cur.text === d.text ? ' on' : '';
      // 展示中文映射（有则优先），回填提示词仍用英文整句 d.text
      const shown = d.zh || d.text;
      return `<div class="lib-row desc${on}" data-i="${i}" title="${esc(d.text)}">
        <span class="t">${esc(shown)}</span>
      </div>`;
    }).join('');
    box.querySelectorAll('.lib-row').forEach((row) => {
      row.onclick = () => pickDesc(Number(row.dataset.i));
    });
  }
}

function toggleTag(tag) {
  const key = tag.toLowerCase();
  const idx = state.picked.findIndex((p) => p.kind === 'tag' && p.text.toLowerCase() === key);
  if (idx >= 0) state.picked.splice(idx, 1);
  else state.picked.push({ kind: 'tag', text: tag });
  afterPick();
}

function pickDesc(i) {
  const d = state.descs[i];
  if (!d) return;
  const cur = state.picked.find((p) => p.kind === 'desc');
  if (cur && cur.text === d.text) {
    state.picked = state.picked.filter((p) => p.kind !== 'desc');
  } else {
    state.picked = state.picked.filter((p) => p.kind !== 'desc');
    state.picked.push({ kind: 'desc', text: d.text });
  }
  afterPick();
}

function afterPick() {
  // 只更新高亮，不重建列表：整表重建会让点击中的行被换掉，事件会丢
  syncLibHighlight();
  renderPicked();
}

function syncLibHighlight() {
  const rows = document.querySelectorAll('.lib-row');
  if (state.tab === 'tags') {
    const chosen = new Set(state.picked.filter((p) => p.kind === 'tag').map((p) => p.text.toLowerCase()));
    rows.forEach((row) => row.classList.toggle('on', chosen.has((row.dataset.tag || '').toLowerCase())));
  } else {
    const cur = state.picked.find((p) => p.kind === 'desc');
    rows.forEach((row) => {
      const d = state.descs[Number(row.dataset.i)];
      row.classList.toggle('on', !!(cur && d && cur.text === d.text));
    });
  }
}

function renderPicked() {
  const chips = $('chips');
  chips.innerHTML = state.picked.map((p, i) => `
    <span class="chip"><b>${i + 1}</b>${esc(p.text.length > 42 ? p.text.slice(0, 42) + '…' : p.text)}
      <span data-i="${i}" title="移除">×</span></span>
  `).join('');
  chips.querySelectorAll('span[data-i]').forEach((x) => {
    x.onclick = () => {
      state.picked.splice(Number(x.dataset.i), 1);
      afterPick();
    };
  });
  const text = promptText();
  const full = effectivePrompt();
  $('prompt').value = full;
  $('promptLen').textContent = full.length + ' 字符'
    + (full !== text ? '（含规格骨架）' : '');
  $('pickcount').textContent = state.picked.length
    ? `已选 ${state.picked.length} 项`
    : '还没选';
}

function promptText() {
  return state.picked.map((p) => p.text).join(', ').replace(/\s+/g, ' ').trim();
}

/* 规格骨架 + 库里挑的内容：预览走这个，后端也用同一套拼法 */
function effectivePrompt() {
  const base = promptText();
  if (!base) return '';
  const p = state.preset || {};
  const pre = (p.prompt_prefix || '').trim().replace(/,\s*$/, '');
  const suf = (p.prompt_suffix || '').trim().replace(/^,\s*/, '');
  if (!pre && !suf) return base;
  return [pre, base, suf].filter(Boolean).join(', ').replace(/\s+/g, ' ').trim();
}

/* ---------- 右栏：生成 ---------- */

async function run() {
  if (state.running) return;
  const prompt = promptText();
  if (!prompt) { toast('先从标签库或描述库里挑内容，提示词不手填', true); return; }
  if (!state.model) { toast('模型还没加载好', true); return; }

  const [w, h] = ($('size').value || '').split('x').map(Number);
  const body = {
    prompt,
    preset: (state.preset && state.preset.id) || 'plain',
    upscale: $('upscale').value || 'none',
    model: $('model').value,
    width: w,
    height: h,
    steps: num($('steps').value, 28),
    cfg: num($('cfg').value, 5),
    guidance: (state.model && state.model.guidance > 0)
      ? num($('guidance').value, state.model.guidance) : -1,
    sampler: $('sampler').value,
    scheduler: $('scheduler').value,
    seed: num($('seed').value, -1),
    negative: $('negative').value,
    source: state.tab,
    source_items: state.picked.map((p) => p.text),
  };

  const maxCount = (state.cfg && state.cfg.max_count) || 8;
  const n = Math.min(Math.max(1, num($('count').value, 1)), maxCount);
  state.running = true;
  $('start').disabled = true;

  for (let i = 0; i < n; i++) {
    $('status').textContent = n > 1 ? `生成中 ${i + 1}/${n}…` : '生成中…';
    const pending = {
      fromHistory: false, pending: true, state: 'running', code: '排队中',
      prompt, params: { size: `${w}×${h}`, steps: body.steps, cfg: body.cfg,
                        guidance: body.guidance > 0 ? body.guidance : 0,
                        sampler: body.sampler, scheduler: body.scheduler, seed: body.seed },
    };
    state.items.push(pending);
    render();
    try {
      const r = await api('/api/txt2img/one', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      Object.assign(pending, {
        pending: false, state: 'done', jobId: r.job_id, code: r.code,
        seconds: r.seconds, params: r.params, prompt: r.prompt,
        imgUrl: `/api/txt2img/image/${r.job_id}`, model: r.model,
      });
      $('speed').textContent = `上一张 ${r.seconds}s · ${r.params.size}`;
    } catch (e) {
      Object.assign(pending, { pending: false, state: 'error', error: e.message, code: pending.code });
      toast('生成失败：' + e.message, true);
    }
    render();
  }

  state.running = false;
  $('start').disabled = false;
  $('status').textContent = '';
  if (state.items.some((it) => it.state === 'done')) toast('出图完成');
}

/* ---------- 渲染结果 ---------- */

function render() {
  const list = $('list');
  if (!state.items.length) {
    list.innerHTML = '<div class="empty">还没有生成过图</div>';
    return;
  }
  const arr = state.items.slice().reverse(); // 最新的在最上面
  list.innerHTML = arr.map((it, idx) => {
    const realIdx = state.items.length - 1 - idx;
    const p = it.params || {};
    const presetTag = (p.preset && p.preset !== 'plain') ? presetLabelOf(p.preset) : '';
    const upTag = (p.upscale && p.upscale !== 'none')
      ? `2×超分${p.out_size ? ' → ' + p.out_size : ''}` : '';
    const meta = [
      presetTag,
      upTag,
      it.seconds != null ? `${it.seconds}s` : '',
      p.size || '', p.steps ? `${p.steps}步` : '',
      p.cfg ? `CFG ${p.cfg}` : '',
      p.guidance > 0 ? `G ${p.guidance}` : '',
      p.sampler ? `${p.sampler}/${p.scheduler || ''}` : '',
      p.seed != null ? `seed ${p.seed}` : '',
    ].filter(Boolean).join(' · ');
    const stText = it.state === 'done' ? '完成' : (it.state === 'error' ? '失败' : '生成中');
    const pic = it.imgUrl
      ? `<img src="${it.imgUrl}" alt="${esc(it.code)}">`
      : `<div style="color:var(--muted);font-size:12px;padding:20px;text-align:center">${it.state === 'error' ? '没有图' : '生成中…'}</div>`;
    const acts = [];
    if (it.imgUrl) {
      acts.push(`<a class="btn" href="${it.imgUrl}" target="_blank" rel="noopener">打开原图</a>`);
      acts.push(`<button class="btn" data-copy="${realIdx}">复制提示词</button>`);
      acts.push(`<button class="btn" data-reuse="${realIdx}">复用参数</button>`);
    }
    return `<div class="res">
      <div class="pic${isAlphaPreset(p.preset) ? ' alpha' : ''}">${pic}</div>
      <div>
        <div class="meta">
          <span class="code" title="存于 data/iwork.db 的 jobs 表">${esc(it.code || '—')}</span>
          <span class="st ${esc(it.state)}">${stText}</span>
          <span>${esc(meta)}</span>
        </div>
        ${it.error ? `<div class="err-msg" title="${esc(it.error)}">${esc(String(it.error).slice(0, 300))}</div>` : ''}
        <p class="txt">${esc(it.prompt || '')}</p>
        <div class="acts">${acts.join('')}</div>
      </div>
    </div>`;
  }).join('');

  list.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = async () => {
      const it = state.items[Number(b.dataset.copy)];
      try {
        await navigator.clipboard.writeText(it.prompt || '');
        toast('提示词已复制');
      } catch (e) { toast('复制失败，手动选一下吧', true); }
    };
  });
  list.querySelectorAll('[data-reuse]').forEach((b) => {
    b.onclick = () => reuse(state.items[Number(b.dataset.reuse)]);
  });
}

function presetLabelOf(id) {
  const p = ((state.cfg && state.cfg.presets) || []).find((x) => x.id === id);
  return p ? p.label : id;
}

// 透明底规格（提示词硬要的 alpha 档，和模型自己预测 alpha 的原生档）共用棋盘衬底
function isAlphaPreset(id) {
  if (!id) return false;
  if (id === 'alpha') return true;
  const p = ((state.cfg && state.cfg.presets) || []).find((x) => x.id === id);
  return !!(p && p.rgba);
}

function reuse(it) {
  const p = it.params || {};
  // 规格先恢复：它会重置可用模型与尺寸池
  if (p.preset) {
    $('preset').value = p.preset;
    applyPreset(p.preset);
  }
  const base = p.base_prompt || it.prompt || '';
  if (base) state.picked = [{ kind: 'reuse', text: base }];
  if (it.model) { $('model').value = it.model; applyModel(it.model); }
  afterPick();
  if (p.size) {
    const v = p.size.replace('×', 'x');
    if ([...$('size').options].some((o) => o.value === v)) $('size').value = v;
  }
  // 放大档位要在规格恢复之后设（透明底会把这项禁用掉）
  if (p.upscale && !$('upscale').disabled) {
    if ([...$('upscale').options].some((o) => o.value === p.upscale)) $('upscale').value = p.upscale;
  }
  if (p.steps) $('steps').value = p.steps;
  if (p.cfg) $('cfg').value = p.cfg;
  if (p.guidance > 0 && state.model && state.model.guidance > 0) $('guidance').value = p.guidance;
  if (p.sampler) $('sampler').value = p.sampler;
  if (p.scheduler) $('scheduler').value = p.scheduler;
  if (p.seed != null) $('seed').value = p.seed;
  toast('已把这条的参数和提示词填回来，改完直接点生成');
}

/* ---------- 绑定 ---------- */

function bind() {
  $('tabTags').onclick = () => setTab('tags');
  $('tabDesc').onclick = () => setTab('describe');
  $('search').oninput = (e) => {
    state.keyword = e.target.value;
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      loadTags(state.keyword, false).catch((err) => toast('标签搜索失败：' + err.message, true));
    }, 220);
  };
  $('clearPick').onclick = () => { state.picked = []; afterPick(); };
  $('preset').onchange = (e) => applyPreset(e.target.value);
  $('model').onchange = (e) => applyModel(e.target.value);
  $('start').onclick = run;
}

async function boot() {
  bind();
  setTab('tags');
  renderPicked();
  checkHealth();
  try {
    await loadConfig();
  } catch (e) {
    toast('参数加载失败：' + e.message, true);
  }
  try {
    await loadLib();
  } catch (e) {
    toast('库加载失败：' + e.message, true);
  }
  await loadHistory();
}

boot();
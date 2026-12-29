/* 音频工坊 /audio
 *
 * 两个模式各对应一个 Stable Audio 3 Small 权重：
 *   sfx   -> stable_audio_3_small_sfx.safetensors
 *   music -> stable_audio_3_small_music.safetensors
 * 后端串行提交 ComfyUI，每个候选一条 jobs 记录。
 */
const $ = (id) => document.getElementById(id);

const state = { opt: null, mode: 'sfx', model: null, busy: false };

const PRESET_LABELS = {
  sfx: ['剑击 slash', '爆炸 impact', '施法 magic', '脚步 stone', '开门 creak', '金币 coin'],
  music: ['奇幻村庄', '安静钢琴', '英雄战斗', '神秘地牢', '酒馆 loop'],
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function setStatus(text, isErr) {
  const el = $('status');
  el.textContent = text || '';
  el.style.color = isErr ? 'var(--err)' : 'var(--muted)';
}

function modelForMode(mode) {
  const models = (state.opt && state.opt.models) || [];
  return models.find((m) => m.mode === mode)
    || models.find((m) => (m.id || '').includes(mode === 'music' ? 'music' : 'sfx'))
    || models.find((m) => m.id === (state.opt && state.opt.default_model))
    || models[0] || null;
}

function modeLabel(mode) {
  return mode === 'music' ? '短 BGM' : '音效';
}

function renderPresets() {
  const box = $('presets');
  box.innerHTML = '';
  const list = (state.opt && state.opt.presets && state.opt.presets[state.mode]) || [];
  const labels = PRESET_LABELS[state.mode] || [];
  list.forEach((text, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = labels[i] || (text.length > 18 ? text.slice(0, 18) + '…' : text);
    b.title = text;
    b.onclick = () => {
      $('prompt').value = text;
      $('prompt').focus();
      box.querySelectorAll('.chip').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
    };
    box.appendChild(b);
  });
}

function applyMode(resetSeconds) {
  if (!state.opt) return;
  const m = modelForMode(state.mode);
  state.model = m;
  document.querySelectorAll('#modes .mode').forEach((b) => {
    b.classList.toggle('on', b.dataset.mode === state.mode);
  });
  $('modelPill').textContent = m ? m.id : '未找到模型';
  $('noteMode').textContent = state.opt.param_notes.mode || '';
  $('notePrompt').textContent = state.opt.param_notes.prompt || '';
  $('noteSeconds').textContent = state.opt.param_notes.seconds || '';

  const dmin = Number(state.opt.duration_min || 1);
  const dmax = Number(state.opt.duration_max || 120);
  const sec = $('seconds');
  sec.min = String(dmin);
  sec.max = String(dmax);
  if (resetSeconds || !sec.value) {
    sec.value = String((m && m.default_seconds) || (state.mode === 'music' ? 30 : 2));
  }

  const maxCount = Number(state.opt.max_count || 4);
  const sel = $('count');
  const prev = sel.value;
  sel.innerHTML = '';
  for (let i = 1; i <= maxCount; i++) {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = String(i);
    sel.appendChild(o);
  }
  sel.value = prev && Number(prev) <= maxCount ? prev : '1';
  $('countHint').textContent = `最多 ${maxCount}`;

  $('heroIcon').textContent = state.mode === 'music' ? '🎵' : '💥';
  $('heroTitle').textContent = state.mode === 'music' ? '短 BGM' : '游戏音效';
  $('heroDesc').textContent = m
    ? `${m.id} · 最长 ${dmax} 秒`
    : `最长 ${dmax} 秒`;
  $('prompt').placeholder = state.mode === 'music'
    ? 'upbeat fantasy village background music, warm acoustic guitar, light percussion, loopable instrumental'
    : 'punchy sword slash, sharp metal whoosh, game sound effect';
  renderPresets();
}

async function loadOptions() {
  try {
    const r = await fetch('/api/audio/options');
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || r.status);
    state.opt = j;
    applyMode(true);
  } catch (e) {
    $('modelPill').textContent = '选项读取失败';
    $('noteMode').textContent = '选项读不出来：' + e.message;
  }
}

/* ---------- 结果卡片 ---------- */

function normalizeParams(p) {
  if (!p) return {};
  if (typeof p === 'string') {
    try { return JSON.parse(p); } catch (_) { return {}; }
  }
  return p;
}

function resultCard(it) {
  const p = normalizeParams(it.params || it.params_obj);
  const realMode = p.mode || (String(p.model || it.model || '').includes('music') ? 'music' : 'sfx');
  const card = document.createElement('div');
  card.className = 'res';

  const head = document.createElement('div');
  head.className = 'head';
  head.innerHTML = `<span class="code">${esc(it.code || '')}</span>`
    + `<span class="badge ${realMode === 'music' ? 'music' : 'sfx'}">${realMode === 'music' ? '短 BGM' : '音效'}</span>`;
  const spacer = document.createElement('span');
  spacer.className = 'spacer';
  head.appendChild(spacer);
  const audio = document.createElement('audio');
  audio.controls = true;
  audio.preload = 'none';
  audio.src = it.url || `/api/audio/audio/${it.job_id}`;
  card.appendChild(head);

  const prompt = document.createElement('div');
  prompt.className = 'prompt';
  prompt.textContent = p.prompt || it.prompt || '';
  card.appendChild(prompt);
  card.appendChild(audio);

  const foot = document.createElement('div');
  foot.className = 'foot';
  const meta = [];
  if (p.seconds != null) meta.push(`${p.seconds}s`);
  if (p.seed != null) meta.push(`seed ${p.seed}`);
  if (p.steps != null) meta.push(`${p.steps} 步`);
  if (it.elapsed != null) meta.push(`生成 ${Number(it.elapsed).toFixed(1)}s`);
  else if (it.seconds != null) meta.push(`生成 ${Number(it.seconds).toFixed(1)}s`);
  const span = document.createElement('span');
  span.textContent = meta.join(' · ');
  foot.appendChild(span);
  const sp2 = document.createElement('span');
  sp2.className = 'spacer';
  foot.appendChild(sp2);
  const dl = document.createElement('a');
  dl.className = 'btn';
  dl.href = audio.src;
  dl.download = it.audio || (it.code ? `${it.code}.mp3` : 'audio.mp3');
  dl.textContent = '下载';
  foot.appendChild(dl);
  card.appendChild(foot);
  return card;
}

function prependItems(items) {
  if (!items || !items.length) return;
  const box = $('results');
  const empty = box.querySelector('.note');
  if (empty && !box.querySelector('.res')) box.innerHTML = '';
  const frag = document.createDocumentFragment();
  items.forEach((it) => frag.appendChild(resultCard(it)));
  box.insertBefore(frag, box.firstChild);
  $('resHint').textContent = `共 ${box.querySelectorAll('.res').length} 条`;
}

async function loadHistory() {
  try {
    const r = await fetch('/api/audio/results?limit=30');
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || r.status);
    const box = $('results');
    box.innerHTML = '';
    const done = (j.items || []).filter((it) => it.state === 'done' && it.image_path);
    if (!done.length) {
      box.innerHTML = '<div class="note">还没有记录</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    done.forEach((it) => {
      frag.appendChild(resultCard({
        code: it.code, job_id: it.id, url: it.url, audio: it.image,
        params: it.params_obj, elapsed: it.seconds, model: it.model,
      }));
    });
    box.appendChild(frag);
    $('resHint').textContent = `共 ${done.length} 条`;
  } catch (e) {
    $('resHint').textContent = '历史读取失败：' + e.message;
  }
}

/* ---------- 生成 ---------- */

async function go() {
  if (state.busy) return;
  if (!state.opt) { setStatus('选项还没载入好', true); return; }
  const prompt = $('prompt').value.trim();
  if (!prompt) {
    setStatus('先写一句声音描述（英文效果更稳）', true);
    $('prompt').focus();
    return;
  }
  const seconds = parseFloat($('seconds').value);
  const count = parseInt($('count').value, 10) || 1;
  const seedRaw = parseInt(String($('seed').value).trim(), 10);
  const seed = Number.isFinite(seedRaw) ? seedRaw : -1;
  const payload = {
    prompt,
    mode: state.mode,
    model: state.model ? state.model.id : '',
    seconds: Number.isFinite(seconds) ? seconds : undefined,
    count,
    seed,
  };

  state.busy = true;
  const btn = $('btnGo');
  btn.disabled = true;
  setStatus(count > 1 ? `生成中（${count} 条串行）…` : '生成中…');
  try {
    const r = await fetch('/api/audio/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : '生成失败');
    const items = j.items || [];
    const total = items.reduce((a, b) => a + Number(b.elapsed || 0), 0);
    setStatus(`${items.length} 条完成 · ${total.toFixed(1)}s`);
    prependItems(items);
  } catch (e) {
    setStatus('失败：' + e.message, true);
  } finally {
    state.busy = false;
    btn.disabled = false;
  }
}

/* ---------- 绑定 ---------- */

document.querySelectorAll('#modes .mode').forEach((b) => {
  b.addEventListener('click', () => {
    if (state.mode === b.dataset.mode) return;
    state.mode = b.dataset.mode;
    applyMode(true);
  });
});
$('btnGo').addEventListener('click', go);
$('prompt').addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') go();
});

loadOptions().then(loadHistory);

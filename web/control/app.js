/* 结构控制 /control
 *
 * 参考图 → 控制方式（轮廓 / 线稿 / 深度 / 姿态）→ 提示词 → 出图。
 * 控制图由后端在出图时生成并随任务存下（map_image），结果卡片左「控制图」右「出图」对照。
 */
const $ = (id) => document.getElementById(id);

const state = {
  opt: null,
  src: null,          // { blob, w, h, name, url }
  mode: null,         // 当前控制方式配置对象
};

/* ---------- 小工具 ---------- */

function num(v, dflt) {
  const n = parseInt(String(v).trim(), 10);
  return Number.isFinite(n) ? n : dflt;
}

function shortMode(label) {
  return String(label || '').split('（')[0].trim();
}

function fmtParams(p) {
  if (!p) return '';
  const bits = [];
  if (p.mode_label) bits.push(shortMode(p.mode_label));
  if (p.strength != null) bits.push(`强度 ${Number(p.strength).toFixed(2)}`);
  if (p.steps) bits.push(`${p.steps} 步`);
  if (p.cfg) bits.push(`cfg ${p.cfg}`);
  if (p.canvas_size) bits.push(p.canvas_size);
  return bits.join(' · ');
}

function setStatus(text, isErr) {
  const el = $('status');
  el.textContent = text || '';
  el.style.color = isErr ? 'var(--err)' : 'var(--muted)';
}

/* ---------- 载入参考图 ---------- */

function loadAsSource(blob, name) {
  const url = URL.createObjectURL(blob);
  const probe = new Image();
  probe.onload = () => {
    if (state.src && state.src.url) URL.revokeObjectURL(state.src.url);
    state.src = { blob, w: probe.naturalWidth, h: probe.naturalHeight, name: name || 'source.png', url };
    $('srcName').textContent = `${name || 'source'} · ${probe.naturalWidth}×${probe.naturalHeight}`;
    $('srcbar').style.display = 'flex';
    renderPreview();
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

function renderPreview() {
  const box = $('canvasbox');
  const img = $('prevImg');
  const hint = $('canvasHint');
  if (!state.src) {
    box.classList.add('empty');
    hint.textContent = '先选一张参考图';
    return;
  }
  box.classList.remove('empty');
  if (img.getAttribute('src') !== state.src.url) img.src = state.src.url;
  const c = (state.opt && state.opt.canvas) || 1024;
  hint.textContent = `参考图 ${state.src.w}×${state.src.h} → 生成 ${c}×${c}`;
}

/* ---------- 选项 ---------- */

function applyModel() {
  const id = $('model').value;
  const m = (state.opt.models || []).find((x) => x.id === id);
  if (!m) return;
  const d = m.defaults || {};
  const lim = m.limits || {};
  if (d.steps != null) $('steps').value = d.steps;
  if (d.cfg != null) $('cfg').value = d.cfg;
  if (lim.steps) { $('steps').min = lim.steps[0]; $('steps').max = lim.steps[1]; }
  if (lim.cfg) { $('cfg').min = lim.cfg[0]; $('cfg').max = lim.cfg[1]; }
  const tag = m.recommend ? `【${m.tier_label || '推荐'}】` : '';
  $('noteModel').textContent = tag + (m.note || '');
}

function applyMode() {
  const id = $('mode').value;
  const md = (state.opt.modes || []).find((x) => x.id === id);
  state.mode = md || null;
  if (!md) return;
  const rng = md.strength || [0.3, 2];
  const st = $('strength');
  st.min = rng[0];
  st.max = rng[1];
  const dv = md.default_strength != null ? md.default_strength : 1;
  st.value = dv;
  $('strengthV').textContent = Number(dv).toFixed(2);
  st.disabled = rng[0] === rng[1];
  const bits = [];
  if (md.measured) bits.push(`实测：${md.measured}`);
  bits.push(md.note || '');
  $('noteMode').textContent = bits.join(' · ');
  const notes = state.opt.param_notes || {};
  $('noteStrength').textContent = notes.strength || '';
  // 姿态骨架风格只在姿态方式里出现
  const isPose = md.kind === 'pose_adapter';
  $('rowPoseStyle').style.display = isPose ? 'flex' : 'none';
  if (isPose) {
    const sel = $('poseStyle');
    sel.innerHTML = '';
    (md.pose_styles || []).forEach(([v, label]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      sel.appendChild(o);
    });
    sel.value = md.pose_style || (md.pose_styles && md.pose_styles[0] ? md.pose_styles[0][0] : 'R0_thin');
  }
  const pill = $('modePill');
  pill.textContent = `控制方式：${shortMode(md.label)}`;
  pill.style.color = 'var(--accent)';
}

async function loadOptions() {
  try {
    const r = await fetch('/api/control/options');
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

    const ms = $('mode');
    ms.innerHTML = '';
    (j.modes || []).forEach((md) => {
      const o = document.createElement('option');
      o.value = md.id;
      o.textContent = md.label;
      ms.appendChild(o);
    });
    ms.value = j.default_mode || (j.modes[0] || {}).id || '';
    ms.onchange = applyMode;
    applyMode();

    const notes = j.param_notes || {};
    $('noteImage').textContent = notes.image || '';
    $('notePrompt').textContent = notes.prompt || '';
    renderPreview();
  } catch (e) {
    $('noteModel').textContent = '选项读不出来：' + e.message;
  }
}

/* ---------- 出图 ---------- */

async function go() {
  if (!state.src) {
    setStatus('先选一张参考图', true);
    return;
  }
  const prompt = $('prompt').value.trim();
  if (!prompt) {
    setStatus('写一句要生成的画面内容（人物 / 服饰 / 场景 / 光影）', true);
    $('prompt').focus();
    return;
  }
  const md = state.mode || {};
  const fd = new FormData();
  fd.append('image', state.src.blob, state.src.name || 'source.png');
  fd.append('prompt', prompt);
  fd.append('negative', $('negative').value.trim());
  fd.append('model', $('model').value);
  fd.append('mode', $('mode').value);
  fd.append('strength', String(parseFloat($('strength').value)));
  fd.append('steps', String(num($('steps').value, 8)));
  fd.append('cfg', String(parseFloat($('cfg').value) || 1));
  fd.append('seed', String(num($('seed').value, -1)));
  if (md.kind === 'pose_adapter') fd.append('pose_style', $('poseStyle').value);

  const btn = $('btnGo');
  btn.disabled = true;
  const t0 = performance.now();
  setStatus('出图中…');
  try {
    const r = await fetch('/api/control', { method: 'POST', body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : '出图失败');
    const secs = j.seconds || ((performance.now() - t0) / 1000);
    setStatus(`${j.code} 完成 · ${secs}s`);
    prependResult({
      code: j.code, id: j.job_id, url: j.url, source_url: j.source_url,
      map_url: j.map_url || '', seconds: secs, params: j.params,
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
  const mapSrc = it.map_url || it.source_url;
  el.innerHTML = `
    <div class="side">
      <div class="cap">控制图</div>
      <img src="${mapSrc}" alt="控制图" data-zoom="1">
    </div>
    <div class="side">
      <div class="cap">出图</div>
      <img src="${it.url}" alt="出图" data-zoom="1">
    </div>
    <div class="foot">
      <span class="code">${it.code || ''}</span>
      <span>${fmtParams(p)}</span>
      ${it.seconds ? `<span>${it.seconds}s</span>` : ''}
      <span class="spacer"></span>
      <button class="btn" data-continue="1">拿这张出图当参考图</button>
    </div>`;
  el.querySelector('[data-continue]').addEventListener('click', async () => {
    try {
      const b = await (await fetch(it.url)).blob();
      loadAsSource(b, `${it.code || 'result'}.png`);
      setStatus('已换成新的参考图');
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
    const r = await fetch('/api/control/results?limit=30');
    const j = await r.json();
    const items = (j.items || []).map((x) => {
      let p = {};
      try { p = JSON.parse(x.params || '{}'); } catch (e) { p = {}; }
      return {
        code: x.code, id: x.id, seconds: x.seconds,
        url: `/api/control/image/${x.id}`,
        source_url: `/api/control/source/${x.id}`,
        map_url: p.map_image ? `/api/control/map/${x.id}` : '',
        params: p,
      };
    });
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

  $('strength').addEventListener('input', () => {
    $('strengthV').textContent = Number($('strength').value).toFixed(2);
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
const $ = (id) => document.getElementById(id);

const state = {
  items: [],
  running: false,
  modelsReady: false,
  recommended: {},
};

const isDescribe = () => $('mode').value === 'describe';
const syncLabel = () => (isDescribe() ? '同步描述' : '同步标签');

/* ---------------- 初始化 ---------------- */

async function boot() {
  checkHealth();
  loadStats();
  await loadModels(0);
  await loadHistory();
  render();
}

/* 打开页面先把历史任务读回来——列表区域本身就是任务记录 */
async function loadHistory() {
  try {
    const j = await (await fetch('/api/jobs?tool=interrogate&limit=50')).json();
    const hist = (j.items || [])
      // running 是没跑完就断了的残留，done / error 都算正经记录，都要显示
      .filter((job) => job.state !== 'running' && (job.result || job.error))
      // 接口按新→旧给，这里翻成旧→新；渲染时整体倒序，最新的永远在最上面
      .reverse()
      .map((job) => ({
        id: 'job-' + job.id,
        jobId: job.id,
        code: job.code,
        file: { name: job.original || job.image },
        url: '/api/interrogate/image/' + job.id,
        status: job.state === 'error' ? 'error' : 'done',
        text: job.result || '',
        error: job.error || '',
        seconds: job.seconds,
        mode: job.mode,
        imagePath: job.image_path || '',
        fromHistory: true,
      }));
    state.items = hist.concat(state.items);
  } catch (e) {
    toast('历史任务加载失败：' + e.message, true);
  }
}

async function loadStats() {
  try {
    const j = await (await fetch('/api/interrogate/stats')).json();
    $('libstats').textContent = `标签库 ${j.tags} · 描述库 ${j.descriptions}`;
    $('libstats').title = j.db || '';
  } catch (e) {
    $('libstats').textContent = '库：—';
  }
}

async function loadModels(retry) {
  try {
    const r = await fetch('/api/interrogate/models');
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || r.status);

    const ms = $('model');
    ms.innerHTML = '';
    (j.items || []).forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = (m.recommend ? '★ ' : '') + m.label;
      o.title = m.tier_label || '';
      if (m.default) o.selected = true;
      ms.appendChild(o);
    });
    if (!ms.options.length) ms.innerHTML = '<option value="">没有可用的 qwen3vl 权重</option>';

    // 模型说明：推荐档标在句首，后面接这个模型自己的白话说明
    const applyNote = () => {
      const m = (j.items || []).find((x) => x.id === ms.value);
      const el = $('noteModel');
      if (!el) return;
      if (!m) { el.textContent = ''; return; }
      el.title = [m.note, m.measured].filter(Boolean).join(' · ');
      el.textContent = (m.recommend ? `【${m.tier_label || '推荐'}】` : '') +
        (m.note || '本机跑得动的最小一档，先出草稿再换大的。');
    };
    ms.onchange = applyNote;
    applyNote();

    const mode = $('mode');
    mode.innerHTML = '';
    (j.modes || []).forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.label;
      if (m.id === j.default_mode) mode.appendChild(o);
      else mode.appendChild(o);
    });
    mode.value = j.default_mode || 'tag';

    state.modelsReady = true;
    state.recommended = j.recommended || {};
    $('sync').textContent = syncLabel();

    // 切模式时带上推荐模型：tag 走 4B（快且准），describe 走 8B（细节多）
    mode.onchange = () => {
      const rec = state.recommended[mode.value];
      if (rec && [...ms.options].some((o) => o.value === rec)) ms.value = rec;
      applyNote();
      $('sync').textContent = syncLabel();
    };
  } catch (e) {
    $('model').innerHTML = '<option>等待 ComfyUI 启动…</option>';
    if (retry < 60) {
      setTimeout(() => loadModels(retry + 1), 5000);
    } else {
      toast('模型列表加载失败：' + e.message, true);
    }
  }
}

async function checkHealth() {
  const el = $('health');
  try {
    const j = await (await fetch('/api/health')).json();
    const c = j.comfy || {};
    if (c.ok) {
      el.innerHTML = '<span class="dot ok"></span> ComfyUI ' + (c.version || '在线');
      el.title = c.url || '';
      return;
    }
    if (c.state === 'starting') {
      el.innerHTML = '<span class="dot warn"></span> ComfyUI 启动中…';
      el.title = '后端已自动拉起 ComfyUI，冷启动约 1-2 分钟';
      setTimeout(checkHealth, 5000);
      return;
    }
    if (c.launch_error) {
      el.innerHTML = '<span class="dot err"></span> ComfyUI 启动失败';
      el.title = c.launch_error;
      return;
    }
    el.innerHTML = '<span class="dot err"></span> ComfyUI 未连接';
    el.title = c.error || '';
  } catch (e) {
    el.innerHTML = '<span class="dot err"></span> 后端未启动';
  }
}

/* ---------------- 文件入列 ---------------- */

function addFiles(fileList) {
  let added = 0;
  for (const f of fileList) {
    if (!f.type.startsWith('image/')) continue;
    state.items.push({
      id: crypto.randomUUID(),
      file: f,
      url: URL.createObjectURL(f),
      status: 'pending',
      text: '',
      seconds: null,
      error: '',
    });
    added++;
  }
  if (added) render();
}

$('pick').onclick = () => $('file').click();
$('file').onchange = (e) => {
  addFiles(e.target.files);
  e.target.value = '';
};

const drop = $('drop');
['dragenter', 'dragover'].forEach((ev) =>
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  })
);
['dragleave', 'drop'].forEach((ev) =>
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.remove('over');
  })
);
drop.addEventListener('drop', (e) => {
  if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
});

/* ---------------- 运行 ---------------- */

$('start').onclick = run;
$('clear').onclick = () => {
  if (state.running) return;
  state.items.forEach((it) => URL.revokeObjectURL(it.url));
  state.items = [];
  render();
};

async function run() {
  if (state.running || !state.items.length) return;
  if (!state.modelsReady) {
    toast('模型列表没加载成功，先等 ComfyUI 起来', true);
    return;
  }
  state.running = true;
  updateButtons();

  const model = $('model').value;
  const mode = $('mode').value;
  const maxlen = $('maxlen').value || '512';

  for (const it of state.items) {
    if (it.status === 'done') continue;
    it.status = 'running';
    it.error = '';
    render();
    const fd = new FormData();
    fd.append('file', it.file);
    fd.append('model', model);
    fd.append('mode', mode);
    fd.append('max_length', maxlen);
    try {
      const r = await fetch('/api/interrogate/one', { method: 'POST', body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail || 'HTTP ' + r.status);
      it.status = 'done';
      it.text = j.text;
      it.seconds = j.seconds;
      it.mode = mode; // 记住这条结果是哪个模式跑的，同步时只同步同模式的
      it.code = j.code; // 任务编号（jobs 表里的 code）
      it.jobId = j.job_id;
      it.imagePath = j.image_path || '';
    } catch (e) {
      it.status = 'error';
      it.error = e.message;
    }
    render();
  }

  state.running = false;
  updateButtons();
  render();
}

function updateButtons() {
  $('start').disabled = state.running;
  $('clear').disabled = state.running;
  $('start').textContent = state.running ? '反推中…' : '开始反推';
}

/* ---------------- 渲染 ---------------- */

function statusText(it) {
  const tag = it.mode === 'describe' ? ' · 描述' : it.mode === 'tag' ? ' · 标签' : '';
  switch (it.status) {
    case 'pending': return '等待';
    case 'running': return '运行中';
    case 'done': return '完成 ' + (it.seconds ? it.seconds + 's' : '') + tag;
    case 'error': return '失败' + tag;
    default: return it.status;
  }
}

function render() {
  const list = $('list');
  if (!state.items.length) {
    list.innerHTML = '<div class="empty">还没有图片</div>';
    return;
  }
  list.innerHTML = '';
  // 倒序渲染：数组内部保持时间正序，屏幕上最新一条在最上面
  state.items.slice().reverse().forEach((it) => {
    const wrap = document.createElement('div');
    wrap.className = 'item';

    const img = document.createElement('img');
    img.className = 'thumb';
    img.src = it.url;
    wrap.appendChild(img);

    const body = document.createElement('div');

    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = it.file.name;
    if (it.imagePath) name.title = it.imagePath;
    const st = document.createElement('span');
    st.className = 'st ' + it.status;
    st.textContent = statusText(it);
    if (it.code) {
      const cd = document.createElement('span');
      cd.className = 'code';
      cd.textContent = it.code;
      cd.title = '任务编号（存于 data/iwork.db 的 jobs 表，可按号追溯）';
      meta.append(name, cd, st);
    } else {
      meta.append(name, st);
    }
    body.appendChild(meta);

    const ta = document.createElement('textarea');
    ta.placeholder = it.status === 'error' ? '出错了' : '结果会出现在这里，可以直接改';
    ta.value = it.text;
    ta.addEventListener('input', () => { it.text = ta.value; });
    body.appendChild(ta);

    if (it.error) {
      const em = document.createElement('div');
      em.className = 'err-msg';
      // ComfyUI 的报错可能几千字，列表里先截断，全文放 title
      em.textContent = it.error.length > 300 ? it.error.slice(0, 300) + ' …（悬停看全文）' : it.error;
      em.title = it.error;
      body.appendChild(em);
    }

    const acts = document.createElement('div');
    acts.className = 'acts';

    const copy = document.createElement('button');
    copy.className = 'btn';
    copy.textContent = '复制';
    copy.disabled = !it.text;
    copy.onclick = async () => {
      await navigator.clipboard.writeText(it.text);
      copy.textContent = '已复制';
      setTimeout(() => (copy.textContent = '复制'), 1200);
    };

    const again = document.createElement('button');
    again.className = 'btn';
    again.textContent = '重跑';
    again.disabled = state.running || !!it.fromHistory;
    if (it.fromHistory) again.title = '历史任务没有本地原文件，要重跑请重新选择图片';
    again.onclick = () => {
      it.status = 'pending';
      it.error = '';
      render();
    };

    acts.append(copy, again);
    body.appendChild(acts);
    wrap.appendChild(body);
    list.appendChild(wrap);
  });
}

/* ---------------- 批量操作 ---------------- */

$('copyAll').onclick = async () => {
  const done = state.items.filter((it) => it.text.trim());
  if (!done.length) return;
  const text = done.map((it) => it.text.trim()).join('\n\n');
  await navigator.clipboard.writeText(text);
  $('copyAll').textContent = '已复制 ' + done.length + ' 条';
  setTimeout(() => ($('copyAll').textContent = '全部复制'), 1500);
};

/* 同步即入库：只同步当前输出模式跑出来的结果，写后端数据库表，重复的跳过 */
$('sync').onclick = async () => {
  const mode = $('mode').value;
  // 只同步本次新跑出来的结果；历史记录早就入过库了，再同步只会把 count 刷虚
  const fresh = state.items.filter((it) => !it.fromHistory);
  const done = fresh.filter((it) => it.text.trim() && it.mode === mode);
  const others = fresh.filter((it) => it.text.trim() && it.mode && it.mode !== mode);
  if (!done.length) {
    toast(
      others.length
        ? `这一批结果是${others[0].mode === 'describe' ? '描述' : '标签'}模式跑的，切到对应模式再同步`
        : state.items.some((it) => it.text.trim())
          ? '列表里只有历史记录，已经入过库了；要同步先跑新图'
          : isDescribe() ? '还没有可同步的描述' : '还没有可同步的标签',
      true,
    );
    return;
  }
  const btn = $('sync');
  btn.disabled = true;
  btn.textContent = '同步中…';
  try {
    const r = await fetch('/api/interrogate/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode,
        items: done.map((it) => ({
          file: it.file.name,
          text: it.text.trim(),
          model: $('model').value,
          seconds: it.seconds,
        })),
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || 'HTTP ' + r.status);

    const unit = mode === 'describe' ? '条描述' : '个标签';
    toast(`新增 ${j.added} ${unit}，${j.skipped} 个重复已跳过，库内共 ${j.total} ${unit}`);
    loadStats();
  } catch (e) {
    toast('同步失败：' + e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = syncLabel();
  }
};

function toast(msg, isError) {
  const d = document.createElement('div');
  d.className = 'toast' + (isError ? ' err' : '');
  const span = document.createElement('span');
  span.textContent = msg;
  d.appendChild(span);
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 9000);
}

boot();
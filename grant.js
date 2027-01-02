(function () {
  var __mods = {};
  var __cache = {};
  function __req(id) {
    if (__cache[id]) return __cache[id].exports;
    var m = { exports: {} }; __cache[id] = m;
    __mods[id](m, m.exports, __req);
    return m.exports;
  }
  __mods["core/config.js"] = function (module, exports, require) {
'use strict';
/* Shared catalog for Tank Studio (Douyin native mini program prototype).
 * Mirrors backend/mecha_tank_model.py PARAMS / PRESETS / MATERIALS and showroom metadata.
 */

const PARAM_ORDER = [
  'hull_len', 'hull_w', 'hull_h', 'armor_thick', 'bevel',
  'track_h', 'wheel_count', 'skirt',
  'turret_scale', 'wedge_taper', 'dome_bulge', 'dome_mg',
  'barrel_len', 'missile_pod', 'dozer',
];

const PARAMS = {
  hull_len:     { group: 'hull',    label: '车体长',     min: 5.00, max: 11.00, step: 0.10,  def: 7.60, unit: 'm', digits: 2 },
  hull_w:       { group: 'hull',    label: '车体宽',     min: 2.80, max: 5.00,  step: 0.05,  def: 3.40, unit: 'm', digits: 2 },
  hull_h:       { group: 'hull',    label: '车体高',     min: 1.00, max: 2.20,  step: 0.05,  def: 1.50, unit: 'm', digits: 2 },
  armor_thick:  { group: 'hull',    label: '装甲厚度',   min: 0.04, max: 0.20,  step: 0.005, def: 0.10, unit: 'm', digits: 3 },
  bevel:        { group: 'hull',    label: '倒角 / 折边', min: 0.008, max: 0.055, step: 0.002, def: 0.024, unit: 'm', digits: 3 },
  track_h:      { group: 'running', label: '履带高',     min: 0.70, max: 1.50,  step: 0.05,  def: 1.05, unit: 'm', digits: 2 },
  wheel_count:  { group: 'running', label: '负重轮数',   min: 5,    max: 8,     step: 1,     def: 6,    unit: '个', digits: 0 },
  skirt:        { group: 'running', label: '侧裙甲覆盖', min: 0.00, max: 1.00,  step: 0.05,  def: 0.80, unit: '', digits: 2 },
  turret_scale: { group: 'turret',  label: '炮塔大小',   min: 0.70, max: 1.40,  step: 0.02,  def: 1.00, unit: '×', digits: 2 },
  wedge_taper:  { group: 'turret',  label: '炮塔顶收窄', min: 0.64, max: 0.94,  step: 0.02,  def: 0.78, unit: '×', digits: 2, slot: 'turret', option: 'wedge' },
  dome_bulge:   { group: 'turret',  label: '圆顶鼓度',   min: 0.45, max: 0.60,  step: 0.005, def: 0.525, unit: '×', digits: 3, slot: 'turret', option: 'dome' },
  dome_mg:      { group: 'turret',  label: '车长高射机枪', min: 0.00, max: 1.00, step: 0.05,  def: 1.00, unit: '', digits: 2, slot: 'turret', option: 'dome' },
  barrel_len:   { group: 'turret',  label: '主炮长度',   min: 2.60, max: 6.80,  step: 0.10,  def: 4.40, unit: 'm', digits: 2 },
  missile_pod:  { group: 'turret',  label: '炮塔导弹巢', min: 0.00, max: 1.00,  step: 0.05,  def: 0.65, unit: '', digits: 2 },
  dozer:        { group: 'turret',  label: '前推土铲',   min: 0.00, max: 1.00,  step: 0.05,  def: 0.45, unit: '', digits: 2 },
};

const DEFAULT_PARAMS = {};
for (const k of PARAM_ORDER) DEFAULT_PARAMS[k] = PARAMS[k].def;

const PRESETS = {
  battle: {
    label: '主战坦克 · 基准',
    short: '主战',
    note: '均衡履带主战坦克：标准车体、六负重轮、侧裙甲、主炮、小导弹巢与半收推土铲。',
    values: {},
  },
  light: {
    label: '轻坦突击型',
    short: '轻坦',
    note: '短车身、窄车宽、薄甲小炮塔与短炮，五负重轮，去掉导弹巢与推土铲。',
    values: {
      hull_len: 6.40, hull_w: 2.90, hull_h: 1.25,
      armor_thick: 0.065, bevel: 0.016,
      track_h: 0.85, wheel_count: 5, skirt: 0.25,
      turret_scale: 0.82, barrel_len: 3.60,
      missile_pod: 0.0, dozer: 0.0,
    },
  },
  siege: {
    label: '重装攻城型',
    short: '重装',
    note: '加长加宽重甲车体、八负重轮与全高裙甲，大炮塔 + 长主炮，满导弹巢与全尺寸推土铲。',
    values: {
      hull_len: 9.40, hull_w: 4.30, hull_h: 1.90,
      armor_thick: 0.16, bevel: 0.034,
      track_h: 1.30, wheel_count: 8, skirt: 1.0,
      turret_scale: 1.32, barrel_len: 6.00,
      missile_pod: 1.0, dozer: 1.0,
    },
  },
};

const MATERIALS = {
  armor:   { label: '主装甲 · 浅钢', rgb: [212, 220, 230], metallic: 0.42, roughness: 0.42 },
  armor2:  { label: '副装甲 · 藏蓝', rgb: [48, 68, 94],    metallic: 0.55, roughness: 0.38 },
  frame:   { label: '内构 · 深灰',   rgb: [40, 45, 55],    metallic: 0.72, roughness: 0.38 },
  metal:   { label: '金属关节',      rgb: [148, 158, 172], metallic: 0.86, roughness: 0.28 },
  accent:  { label: '警示 · 琥珀',   rgb: [236, 152, 46],  metallic: 0.40, roughness: 0.36 },
  accent2: { label: '涂装 · 朱红',   rgb: [188, 56, 50],   metallic: 0.35, roughness: 0.42 },
  glow:    { label: '传感 · 冷光',   rgb: [86, 214, 245],  metallic: 0.10, roughness: 0.22, glow: true },
};

const MAT_ORDER = ['armor', 'armor2', 'frame', 'metal', 'accent', 'accent2', 'glow'];

const PARAM_GROUPS = [
  { id: 'hull', label: '车体 / 装甲' },
  { id: 'running', label: '履带 / 行走' },
  { id: 'turret', label: '炮塔 / 武装' },
];

const MODULE_SLOTS = {
  turret: {
    label: '炮塔底模',
    default: 'wedge',
    options: [
      { id: 'wedge', label: '楔形炮塔', module: 'turret_wedge' },
      { id: 'dome', label: '圆顶炮塔', module: 'turret_dome' },
    ],
  },
};

const MAIN_PARTS = {
  hull:    { label: '车体 · 装甲', short: '车体' },
  running: { label: '行走系统 · 履带', short: '行走' },
  turret:  { label: '炮塔', short: '炮塔' },
  gun:     { label: '主炮', short: '主炮' },
  addons:  { label: '附件', short: '附件' },
};

const LABEL_DEFS = [
  { key: 'hull', main: 'hull', label: '车体 · 装甲', gid: 'hull', frac: 0.58, off: [0, 0.05, 0] },
  { key: 'running', main: 'running', label: '行走系统 · 履带', gid: ['running.skirt.R', 'running.fender.R', 'running.track.R', 'running.wheel.R'], frac: 0.5, off: [0.04, 0.03, 0] },
  { key: 'turret', main: 'turret', label: '炮塔', gid: ['turret.roof', 'turret'], frac: 1.0, off: [0, 0.08, 0] },
  { key: 'gun', main: 'gun', label: '主炮', gid: ['gun.barrel', 'gun', 'gun.mantlet'], frac: 0.55, off: [0, 0.08, 0] },
  { key: 'addon.missile', main: 'addons', label: '导弹巢', gid: 'addon.missile', frac: 0.78, off: [0, 0.07, 0] },
  { key: 'addon.dozer', main: 'addons', label: '推土铲', gid: 'addon.dozer', frac: 0.55, off: [0, 0, 0] },
];

const VIEW_DIRS = {
  front: [0, 0.015, 1],
  side: [1, 0.015, 0],
  tq: [0.70, 0.26, 0.88],
  top: [0, 1, 0.025],
};

const EXPLODE_VEC = {
  'running.track.': (sg) => [sg * 0.98, 0, 0],
  'running.wheel.': (sg) => [sg * 0.62, 0, 0],
  'running.idler.': (sg) => [sg * 0.68, 0.02, 0.15],
  'running.sprocket.': (sg) => [sg * 0.68, 0.02, -0.15],
  'running.roller.': (sg) => [sg * 0.46, 0.10, 0],
  'running.skirt.': (sg) => [sg * 1.30, 0.05, 0],
  'running.fender.': (sg) => [sg * 1.30, 0.05, 0],
  'hull.side.': (sg) => [sg * 0.58, 0.22, 0],
  'turret.cheek.': (sg) => [sg * 0.42, 1.05, 0.06],
  'hull': () => [0, 0, 0],
  'hull.glacis': () => [0, 0.38, 1.05],
  'hull.engine': () => [0, 0.85, -0.48],
  'hull.rear': () => [0, 0.05, -0.70],
  'turret': () => [0, 1.05, -0.08],
  'turret.roof': () => [0, 1.57, -0.05],
  'turret.bustle': () => [0, 1.05, -0.52],
  'gun': () => [0, 1.05, 0.35],
  'gun.mantlet': () => [0, 1.05, 0.35],
  'gun.barrel': () => [0, 1.20, 1.70],
  'addon.missile': () => [-0.42, 1.62, -0.22],
  'addon.dozer': () => [0, 0.06, 1.55],
};

function explodeVec(gid) {
  const sg = gid.endsWith('.R') ? 1 : (gid.endsWith('.L') ? -1 : 0);
  if (gid.startsWith('running.track.')) return [sg * 0.98, 0, 0];
  if (gid.startsWith('running.wheel.')) return [sg * 0.62, 0, 0];
  if (gid.startsWith('running.idler.')) return [sg * 0.68, 0.02, 0.15];
  if (gid.startsWith('running.sprocket.')) return [sg * 0.68, 0.02, -0.15];
  if (gid.startsWith('running.roller.')) return [sg * 0.46, 0.10, 0];
  if (gid.startsWith('running.skirt.') || gid.startsWith('running.fender.')) return [sg * 1.30, 0.05, 0];
  if (gid === 'hull') return [0, 0, 0];
  if (gid === 'hull.glacis') return [0, 0.38, 1.05];
  if (gid.startsWith('hull.side.')) return [sg * 0.58, 0.22, 0];
  if (gid === 'hull.engine') return [0, 0.85, -0.48];
  if (gid === 'hull.rear') return [0, 0.05, -0.70];
  if (gid === 'turret') return [0, 1.05, -0.08];
  if (gid === 'turret.roof') return [0, 1.57, -0.05];
  if (gid.startsWith('turret.cheek.')) return [sg * 0.42, 1.05, 0.06];
  if (gid === 'turret.bustle') return [0, 1.05, -0.52];
  if (gid === 'gun' || gid === 'gun.mantlet') return [0, 1.05, 0.35];
  if (gid === 'gun.barrel') return [0, 1.20, 1.70];
  if (gid === 'addon.missile') return [-0.42, 1.62, -0.22];
  if (gid === 'addon.dozer') return [0, 0.06, 1.55];
  return [0, 0, 0];
}

function mainPartOfGroup(g) {
  if (!g) return null;
  if (g === 'hull' || g.startsWith('hull.')) return 'hull';
  if (g === 'turret' || g.startsWith('turret.')) return 'turret';
  if (g === 'gun' || g.startsWith('gun.')) return 'gun';
  if (g.startsWith('running')) return 'running';
  if (g.startsWith('addon')) return 'addons';
  return 'other';
}

function roundTo(v, digits) {
  const m = Math.pow(10, digits || 0);
  return Math.round((v + Number.EPSILON) * m) / m;
}

function normalizeParams(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const key of PARAM_ORDER) {
    const spec = PARAMS[key];
    let val = parseFloat(raw[key]);
    if (!isFinite(val)) val = spec.def;
    val = Math.max(spec.min, Math.min(spec.max, val));
    out[key] = roundTo(val, spec.digits);
  }
  return out;
}

function presetParams(id) {
  const p = PRESETS[id] || PRESETS.battle;
  return normalizeParams(Object.assign({}, DEFAULT_PARAMS, p.values || {}));
}

function detectPreset(params, turretOption) {
  if (turretOption && turretOption !== 'wedge') return 'custom';
  const norm = normalizeParams(params);
  for (const pid of Object.keys(PRESETS)) {
    const vals = presetParams(pid);
    let same = true;
    for (const k of PARAM_ORDER) { if (vals[k] !== norm[k]) { same = false; break; } }
    if (same) return pid;
  }
  return 'custom';
}

function visibleParamKeys(turretOption) {
  return PARAM_ORDER.filter((k) => {
    const spec = PARAMS[k];
    return !spec.slot || spec.option === turretOption;
  });
}

module.exports = {
  PARAM_ORDER, PARAMS, DEFAULT_PARAMS, PRESETS, MATERIALS, MAT_ORDER,
  PARAM_GROUPS, MODULE_SLOTS, MAIN_PARTS, LABEL_DEFS, VIEW_DIRS, EXPLODE_VEC,
  explodeVec, mainPartOfGroup, normalizeParams, presetParams, detectPreset,
  visibleParamKeys, roundTo,
};

  };
  __mods["core/paint.js"] = function (module, exports, require) {
'use strict';
/* Shared paint / recolor state for the Douyin miniapp, H5 exporter and dev preview.
 * Same palette, presets and resolution order as the Web /mecha-tank tool:
 *   part override > group(+material) override > material slot > preset > default.
 * Stored state is plain JSON so it can be persisted locally and signed into export grants.
 */
const cfg = require("core/config.js");

function rgbToHex(rgb) {
  const list = rgb || [160, 160, 160];
  return '#' + list.slice(0, 3).map((v) => {
    const c = Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
    return (c < 16 ? '0' : '') + c.toString(16);
  }).join('');
}

const MAT_SHORT = {
  armor: '主装甲',
  armor2: '副装甲',
  frame: '内构',
  metal: '金属',
  accent: '警示',
  accent2: '涂装',
  glow: '传感',
};

const DEFAULT_HEX = {};
const MAT_SLOTS = [];
for (const k of cfg.MAT_ORDER) {
  const spec = cfg.MATERIALS[k] || { rgb: [160, 160, 160], label: k };
  DEFAULT_HEX[k] = rgbToHex(spec.rgb);
  MAT_SLOTS.push({
    id: k,
    label: spec.label || k,
    short: MAT_SHORT[k] || k,
    defaultHex: DEFAULT_HEX[k],
  });
}

const COLOR_PRESETS = [
  { id: 'default', label: '默认 · 钢甲藏蓝', colors: {} },
  {
    id: 'desert', label: '沙漠迷彩',
    colors: {
      armor: '#d6c39a', armor2: '#8c744f', frame: '#4c4437',
      metal: '#b4a78d', accent: '#e09a32', accent2: '#a24c2e', glow: '#ffd27a',
    },
  },
  {
    id: 'forest', label: '丛林迷彩',
    colors: {
      armor: '#8a9a70', armor2: '#3f5238', frame: '#2a3127',
      metal: '#8f9b84', accent: '#d9a53c', accent2: '#a54633', glow: '#9df08a',
    },
  },
  {
    id: 'winter', label: '雪地数码',
    colors: {
      armor: '#e9eef4', armor2: '#9fb1c4', frame: '#4f5a67',
      metal: '#c4ccd6', accent: '#e6a43a', accent2: '#b74a44', glow: '#7fe0ff',
    },
  },
  {
    id: 'night', label: '夜色突击',
    colors: {
      armor: '#4d5866', armor2: '#202b38', frame: '#11161d',
      metal: '#6f7a88', accent: '#f2a035', accent2: '#b5382f', glow: '#67e8f9',
    },
  },
  {
    id: 'parade', label: '仪仗红金',
    colors: {
      armor: '#d8cbb4', armor2: '#8f2f27', frame: '#3a2a22',
      metal: '#c2a35a', accent: '#f0b640', accent2: '#c93a2e', glow: '#ffcf7a',
    },
  },
];

const SWATCHES = [
  '#d4dce6', '#9aa9bc', '#46566b', '#1f2630',
  '#30445e', '#d6c39a', '#8c744f', '#3f5238',
  '#6f8a5a', '#ec982e', '#bc3832', '#e05a47',
  '#e6c15a', '#3468d6', '#56d6f5', '#8e6cd6',
];

const PRESET_BY_ID = {};
for (const p of COLOR_PRESETS) PRESET_BY_ID[p.id] = p;

function normHex(v) {
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase();
  if (!s) return null;
  if (s.charAt(0) !== '#') s = '#' + s;
  if (!/^#[0-9a-f]{6}$/.test(s)) return null;
  return s;
}

function hexNoHash(v) {
  const h = normHex(v);
  return h ? h.slice(1) : '';
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function defaultPaint() {
  return { paletteId: 'default', materialColors: {}, groupColors: [], partColors: {} };
}

function getPreset(id) {
  return PRESET_BY_ID[id] || COLOR_PRESETS[0];
}

function presetColors(id) {
  return getPreset(id).colors || {};
}

function normalizePaint(raw) {
  const out = defaultPaint();
  if (!raw || typeof raw !== 'object') return out;
  const pid = raw.paletteId !== undefined ? raw.paletteId : raw.pal;
  if (PRESET_BY_ID[pid]) out.paletteId = pid;
  const mats = raw.materialColors && typeof raw.materialColors === 'object' ? raw.materialColors : (raw.mat && typeof raw.mat === 'object' ? raw.mat : null);
  if (mats) {
    for (const k of cfg.MAT_ORDER) {
      const h = normHex(mats[k]);
      if (h) out.materialColors[k] = h;
    }
  }
  const grp = Array.isArray(raw.groupColors) ? raw.groupColors : (Array.isArray(raw.grp) ? raw.grp : []);
  const seen = {};
  for (const item of grp) {
    if (out.groupColors.length >= 96) break;
    if (!item) continue;
    let g, m, h;
    if (Array.isArray(item)) { g = item[0]; m = item[1]; h = item[2]; }
    else { g = item.g; m = item.m; h = item.h !== undefined ? item.h : item.hex; }
    if (typeof g !== 'string' || !g || g.length > 64) continue;
    if (!cfg.MATERIALS[m]) continue;
    h = normHex(h);
    if (!h) continue;
    const key = g + '\u0001' + m;
    if (seen[key] !== undefined) { out.groupColors[seen[key]].h = h; continue; }
    seen[key] = out.groupColors.length;
    out.groupColors.push({ g: g, m: m, h: h });
  }
  const pc = raw.partColors && typeof raw.partColors === 'object' ? raw.partColors : (raw.part && typeof raw.part === 'object' ? raw.part : null);
  if (pc) {
    const entries = Array.isArray(pc) ? pc : Object.keys(pc).map((k) => ({ id: k, h: pc[k] }));
    let count = 0;
    for (const it of entries) {
      if (count >= 400) break;
      let id, h;
      if (Array.isArray(it)) { id = it[0]; h = it[1]; }
      else if (it && typeof it === 'object') { id = it.id; h = it.h !== undefined ? it.h : it.hex; }
      else continue;
      id = String(id);
      if (!/^\d{1,6}$/.test(id)) continue;
      h = normHex(h);
      if (!h) continue;
      out.partColors[id] = h;
      count++;
    }
  }
  return out;
}

function hasBlockOverrides(p) {
  if (!p) return false;
  return !!((p.groupColors && p.groupColors.length) || (p.partColors && Object.keys(p.partColors).length));
}

function clearBlockOverrides(p) {
  const n = normalizePaint(p);
  n.groupColors = [];
  n.partColors = {};
  return n;
}

function isDirty(p) {
  const n = normalizePaint(p);
  return n.paletteId !== 'default' || Object.keys(n.materialColors).length > 0 || hasBlockOverrides(n);
}

function effectiveMatHex(p, matKey) {
  const n = p || defaultPaint();
  if (n.materialColors && n.materialColors[matKey]) return n.materialColors[matKey];
  const preset = presetColors(n.paletteId);
  const ph = normHex(preset[matKey]);
  if (ph) return ph;
  return DEFAULT_HEX[matKey] || '#888888';
}

function findGroupRule(p, part) {
  if (!p || !p.groupColors) return null;
  for (let i = p.groupColors.length - 1; i >= 0; i--) {
    const r = p.groupColors[i];
    if (r.g === part.group && r.m === part.mat) return r.h;
  }
  return null;
}

function effectivePartHex(p, part) {
  if (!part) return '#888888';
  const n = p || defaultPaint();
  const k = String(part.id);
  if (n.partColors && n.partColors[k]) return n.partColors[k];
  const gh = findGroupRule(n, part);
  if (gh) return gh;
  return effectiveMatHex(n, part.mat);
}

function choosePalette(p, id) {
  const pid = PRESET_BY_ID[id] ? id : 'default';
  return { paletteId: pid, materialColors: {}, groupColors: [], partColors: {} };
}

function setMaterialColorSlot(p, matKey, hex, partsMeta) {
  const h = normHex(hex);
  const n = normalizePaint(p);
  if (!cfg.MATERIALS[matKey] || !h) return n;
  n.materialColors[matKey] = h;
  n.groupColors = n.groupColors.filter((r) => r.m !== matKey);
  if (Array.isArray(partsMeta) && partsMeta.length) {
    const ids = {};
    for (const prt of partsMeta) if (prt.mat === matKey) ids[String(prt.id)] = true;
    for (const id of Object.keys(n.partColors)) if (ids[id]) delete n.partColors[id];
  }
  return n;
}

function applyPartColor(p, part, scope, hex, partsMeta) {
  const h = normHex(hex);
  const n = normalizePaint(p);
  if (!part || !h) return n;
  const id = String(part.id);
  if (scope === 'mat') return setMaterialColorSlot(n, part.mat, h, partsMeta);
  if (scope === 'group') {
    if (Array.isArray(partsMeta) && partsMeta.length) {
      for (const prt of partsMeta) {
        if (prt.group === part.group && prt.mat === part.mat) delete n.partColors[String(prt.id)];
      }
    } else {
      delete n.partColors[id];
    }
    n.groupColors = n.groupColors.filter((r) => !(r.g === part.group && r.m === part.mat));
    n.groupColors.push({ g: part.group, m: part.mat, h: h });
    return n;
  }
  n.partColors[id] = h;
  return n;
}

function serializePayload(p) {
  const n = normalizePaint(p);
  const c = {};
  if (n.paletteId !== 'default') c.pal = n.paletteId;
  const mat = {};
  let anyMat = false;
  for (const k of Object.keys(n.materialColors)) {
    mat[k] = hexNoHash(n.materialColors[k]);
    anyMat = true;
  }
  if (anyMat) c.mat = mat;
  if (n.groupColors.length) c.grp = n.groupColors.map((r) => [r.g, r.m, hexNoHash(r.h)]);
  const partIds = Object.keys(n.partColors);
  if (partIds.length) {
    const pm = {};
    for (const id of partIds) pm[id] = hexNoHash(n.partColors[id]);
    c.part = pm;
  }
  if (!c.pal && !c.mat && !c.grp && !c.part) return null;
  return c;
}

function fromPayload(c) {
  if (!c || typeof c !== 'object') return defaultPaint();
  return normalizePaint({ paletteId: c.pal, materialColors: c.mat, groupColors: c.grp, partColors: c.part });
}

function serializeLocal(p) {
  const n = normalizePaint(p);
  return { paletteId: n.paletteId, materialColors: n.materialColors };
}

function pushUndo(undoList, p) {
  undoList.push(clone(normalizePaint(p)));
  if (undoList.length > 40) undoList.shift();
}

module.exports = {
  MAT_SLOTS,
  MAT_SHORT,
  DEFAULT_HEX,
  COLOR_PRESETS,
  SWATCHES,
  normHex,
  hexNoHash,
  clone,
  defaultPaint,
  getPreset,
  presetColors,
  normalizePaint,
  hasBlockOverrides,
  clearBlockOverrides,
  isDirty,
  effectiveMatHex,
  effectivePartHex,
  choosePalette,
  setMaterialColorSlot,
  applyPartColor,
  serializePayload,
  fromPayload,
  serializeLocal,
  pushUndo,
};

  };
  __mods["core/export_grant.js"] = function (module, exports, require) {
'use strict';
/* Export grant codec + lightweight anti-abuse limits, shared by the Douyin miniapp and the
 * static GitHub Pages export page. No backend is involved: the signature here stops casual
 * link editing, and the quotas/cooldowns/one-time claims are local defensive limits.
 * They are not a substitute for server-side risk control.
 */
const cfg = require("core/config.js");
const paintLib = require("core/paint.js");

const EXPORT_PAGE_URL = 'https://unknownaaaa.github.io/i-ai-work/';

const EXPORT_LIMITS = {
  dailyLimit: 3,          // miniapp local day: max unlocked exports per device
  cooldownMs: 30 * 1000,  // miniapp: min gap between two unlocked exports
  grantTtlMs: 10 * 60 * 1000, // export link lifetime
  h5DailyLimit: 10,       // static page: max downloads per browser per local day
  h5CooldownMs: 10 * 1000, // static page: min gap between two downloads
};

const GRANT_VERSION = 1;
// Embedded key: deters casual tampering only. Anyone can read the public static bundle.
const GRANT_SECRET = 'tank-studio/export-grant/v1|8f2c1a7d41e6b9035f7a2c9d';

// ---------------------------------------------------------------- SHA-256 (pure JS, sync)
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

function bytesToUtf8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const c = bytes[i++];
    if (c < 0x80) out += String.fromCharCode(c);
    else if (c < 0xe0) out += String.fromCharCode(((c & 31) << 6) | (bytes[i++] & 63));
    else if (c < 0xf0) {
      const c2 = bytes[i++], c3 = bytes[i++];
      out += String.fromCharCode(((c & 15) << 12) | ((c2 & 63) << 6) | (c3 & 63));
    } else {
      const c2 = bytes[i++], c3 = bytes[i++], c4 = bytes[i++];
      const cp = (((c & 7) << 18) | ((c2 & 63) << 12) | ((c3 & 63) << 6) | (c4 & 63)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
    }
  }
  return out;
}

function sha256Bytes(bytes) {
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const l = bytes.length;
  const bitLen = l * 8;
  const withPad = bytes.slice();
  withPad.push(0x80);
  while ((withPad.length % 64) !== 56) withPad.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  withPad.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  withPad.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  const w = new Array(64);
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((withPad[j] << 24) | (withPad[j + 1] << 16) | (withPad[j + 2] << 8) | withPad[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  let hex = '';
  for (let i = 0; i < 8; i++) hex += ('00000000' + H[i].toString(16)).slice(-8);
  return hex;
}

function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
function sha256Utf8(str) { return sha256Bytes(utf8Bytes(str)); }

// ---------------------------------------------------------------- base64url helpers (ASCII payload)
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = {};
for (let i = 0; i < B64_ALPHABET.length; i++) B64_LOOKUP[B64_ALPHABET[i]] = i;

function b64uEncodeBytes(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] & 255;
    const b1 = i + 1 < bytes.length ? bytes[i + 1] & 255 : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] & 255 : 0;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += B64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += B64_ALPHABET[b2 & 63];
  }
  return out;
}

function b64uDecodeBytes(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('bad base64url');
  const out = [];
  for (let i = 0; i < str.length; i += 4) {
    const n = Math.min(4, str.length - i);
    const c0 = B64_LOOKUP[str[i]];
    const c1 = B64_LOOKUP[str[i + 1]];
    const c2 = n > 2 ? B64_LOOKUP[str[i + 2]] : 0;
    const c3 = n > 3 ? B64_LOOKUP[str[i + 3]] : 0;
    if (c0 === undefined || c1 === undefined) throw new Error('bad base64url');
    out.push(((c0 << 2) | (c1 >> 4)) & 255);
    if (n > 2) {
      if (c2 === undefined) throw new Error('bad base64url');
      out.push(((c1 & 15) << 4) | (c2 >> 2));
    }
    if (n > 3) {
      if (c3 === undefined) throw new Error('bad base64url');
      out.push(((c2 & 3) << 6) | c3);
    }
  }
  return out;
}

function b64uEncodeUtf8(str) { return b64uEncodeBytes(utf8Bytes(str)); }
function b64uDecodeUtf8(str) { return bytesToUtf8(b64uDecodeBytes(str)); }

function signPayloadB64(b64) {
  return sha256Utf8(GRANT_SECRET + '.' + b64);
}

function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function localDayKey(ms) {
  const d = new Date(Number(ms));
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return y + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
}

function randomId(now) {
  const t = Math.floor(Number(now) || Date.now()).toString(36);
  let r = '';
  for (let i = 0; i < 3; i++) r += Math.floor(Math.random() * 0x100000000).toString(36).padStart(6, '0');
  return (t + r).replace(/[^a-z0-9]/g, '').slice(0, 24);
}

function fail(reason, extra) {
  return Object.assign({ ok: false, reason: reason }, extra || {});
}

function createGrant(opts) {
  opts = opts || {};
  const now = Number(opts.now);
  if (!isFinite(now)) return fail('invalid');
  const limits = opts.limits || EXPORT_LIMITS;
  const ttlMs = Math.max(1000, Number(opts.ttlMs || limits.grantTtlMs));
  const params = cfg.normalizeParams(opts.params);
  const turret = opts.turret === 'dome' ? 'dome' : 'wedge';
  const jti = opts.jti || randomId(now);
  const payload = {
    v: GRANT_VERSION,
    p: cfg.PARAM_ORDER.map((k) => params[k]),
    t: turret === 'dome' ? 'd' : 'w',
    iat: now,
    exp: now + ttlMs,
    jti: jti,
  };
  const paint = paintLib.normalizePaint(opts.paint);
  const compactPaint = paintLib.serializePayload(paint);
  if (compactPaint) payload.c = compactPaint;
  const b64 = b64uEncodeUtf8(JSON.stringify(payload));
  const token = b64 + '.' + signPayloadB64(b64);
  return {
    ok: true,
    token: token,
    exp: payload.exp,
    jti: jti,
    ttlMs: ttlMs,
    params: params,
    turret: turret,
    paint: paint,
  };
}

function verifyToken(token, now) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 16384) return fail('format');
  const parts = token.split('.');
  if (parts.length !== 2) return fail('format');
  const b64 = parts[0], sig = parts[1];
  if (!/^[A-Za-z0-9_-]+$/.test(b64) || !/^[0-9a-f]{64}$/.test(sig)) return fail('format');
  const expected = signPayloadB64(b64);
  if (!timingSafeEqualHex(sig, expected)) return fail('signature');
  let payload;
  try { payload = JSON.parse(b64uDecodeUtf8(b64)); } catch (err) { return fail('format'); }
  if (!payload || typeof payload !== 'object') return fail('invalid');
  if (payload.v !== GRANT_VERSION) return fail('invalid');
  if (!Array.isArray(payload.p) || payload.p.length !== cfg.PARAM_ORDER.length) return fail('invalid');
  for (let i = 0; i < payload.p.length; i++) {
    if (typeof payload.p[i] !== 'number' || !isFinite(payload.p[i])) return fail('invalid');
  }
  if (payload.t !== 'w' && payload.t !== 'd') return fail('invalid');
  const exp = Number(payload.exp);
  const issuedAt = Number(payload.iat);
  const nowMs = Number(now);
  if (!isFinite(exp) || !isFinite(issuedAt) || !isFinite(nowMs)) return fail('invalid');
  if (typeof payload.jti !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(payload.jti)) return fail('invalid');
  if (payload.c !== undefined && (!payload.c || typeof payload.c !== 'object' || Array.isArray(payload.c))) return fail('invalid');
  if (nowMs >= exp) return fail('expired', { exp: exp });
  // Signed grants are short-lived. Reject an implausibly long lifetime outright.
  if (issuedAt > nowMs + 5 * 60 * 1000 || exp - issuedAt > 24 * 3600 * 1000) return fail('invalid');
  const raw = {};
  for (let i = 0; i < cfg.PARAM_ORDER.length; i++) raw[cfg.PARAM_ORDER[i]] = payload.p[i];
  return {
    ok: true,
    version: payload.v,
    params: cfg.normalizeParams(raw),
    turret: payload.t === 'd' ? 'dome' : 'wedge',
    exp: exp,
    issuedAt: issuedAt,
    jti: payload.jti,
    paint: paintLib.fromPayload(payload.c),
  };
}

function buildExportUrl(token) {
  // Keep the grant in the URL fragment so it is never sent to GitHub Pages / CDN access logs.
  return EXPORT_PAGE_URL + '#g=' + encodeURIComponent(token);
}

// ---------------------------------------------------------------- H5 local single-use / browser caps
function clone(obj) {
  if (obj === null || obj === undefined) return null;
  try { return JSON.parse(JSON.stringify(obj)); } catch (err) { return null; }
}

function normalizeH5State(raw, now) {
  const nowMs = Number(now);
  const today = localDayKey(nowMs);
  const src = raw && typeof raw === 'object' ? raw : {};
  const used = {};
  if (src.used && typeof src.used === 'object') {
    const keys = Object.keys(src.used);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const t = Number(src.used[k]);
      if (!k || !isFinite(t)) continue;
      // Keep entries for 3 days so a link reused tomorrow is still blocked locally.
      if (t <= nowMs + 5 * 60 * 1000 && nowMs - t < 3 * 24 * 3600 * 1000) used[k] = t;
    }
  }
  let count = 0;
  let lastAt = 0;
  if (src.date === today) {
    count = Math.max(0, Math.floor(Number(src.count) || 0));
    const l = Number(src.lastAt);
    if (isFinite(l) && l <= nowMs + 5 * 60 * 1000) lastAt = l;
  }
  return { date: today, count: count, lastAt: lastAt, used: used };
}

function h5Status(raw, jti, now, limits) {
  limits = limits || EXPORT_LIMITS;
  const st = normalizeH5State(raw, now);
  if (!jti || st.used[jti]) return { ok: false, reason: 'USED', state: st };
  if (st.count >= limits.h5DailyLimit) return { ok: false, reason: 'H5_DAILY_LIMIT', state: st, dailyLimit: limits.h5DailyLimit };
  const waitMs = st.lastAt ? Math.max(0, st.lastAt + limits.h5CooldownMs - Number(now)) : 0;
  if (waitMs > 0) return { ok: false, reason: 'COOLDOWN', state: st, waitMs: waitMs, cooldownMs: limits.h5CooldownMs };
  return { ok: true, reason: 'OK', state: st };
}

/* Claim the token before GLB generation. On failure, restore the returned prev snapshot. */
function claimH5Download(raw, jti, now, limits) {
  limits = limits || EXPORT_LIMITS;
  const status = h5Status(raw, jti, now, limits);
  if (!status.ok) return status;
  const st = status.state;
  const next = {
    date: st.date,
    count: st.count + 1,
    lastAt: Number(now),
    used: Object.assign({}, st.used),
  };
  next.used[jti] = Number(now);
  return { ok: true, state: next, prev: clone(raw) };
}

module.exports = {
  EXPORT_PAGE_URL, EXPORT_LIMITS, GRANT_VERSION,
  utf8Bytes, bytesToUtf8, sha256Bytes, sha256Utf8,
  b64uEncodeBytes, b64uDecodeBytes, b64uEncodeUtf8, b64uDecodeUtf8,
  localDayKey, randomId,
  createGrant, verifyToken, buildExportUrl,
  normalizeH5State, h5Status, claimH5Download,
};

  };
  window.TankGrant = { cfg: __req('core/config.js'), paint: __req('core/paint.js'), grant: __req('core/export_grant.js') };
})();
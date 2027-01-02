import * as THREE from './vendor/three.module.min.js';
import { GLTFExporter } from './vendor/GLTFExporter.js';

(function () {
  'use strict';

  var H5_KEY = 'tank_export_h5_v1';
  var info = window.__TANK_EXPORT__;
  var grantApi = window.TankGrant && window.TankGrant.grant;
  var bundle = window.TankBundle;
  var cfg = window.TankGrant && window.TankGrant.cfg;
  var paintLib = (window.TankBundle && window.TankBundle.paint) || (window.TankGrant && window.TankGrant.paint) || null;

  function $(id) { return document.getElementById(id); }
  function fmtInt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function setStatus(text, cls) {
    var el = $('status');
    if (!el) return;
    el.textContent = text;
    el.className = 'status' + (cls ? ' ' + cls : '');
  }
  function setButton(text, disabled) {
    var btn = $('btnDownload');
    if (!btn) return;
    btn.textContent = text;
    btn.disabled = !!disabled;
  }
  function setPageState(state, extra) {
    window.__tankExportPage = Object.assign({ state: state }, window.__tankExportPage || {}, extra || {});
    window.__tankExportPage.state = state;
  }

  function showFatal(title, desc) {
    var loading = $('loadingCard');
    var stage = $('stage');
    var errorCard = $('errorCard');
    if (loading) loading.classList.add('hidden');
    if (stage) stage.classList.add('hidden');
    if (errorCard) errorCard.classList.remove('hidden');
    if ($('errTitle')) $('errTitle').textContent = title;
    if ($('errDesc')) $('errDesc').textContent = desc;
    if ($('errReload')) $('errReload').classList.toggle('hidden', false);
    setPageState('error', { code: title });
  }

  function readRaw() {
    try {
      if (window.localStorage) {
        var s = window.localStorage.getItem(H5_KEY);
        if (s) return JSON.parse(s);
      }
    } catch (err) { /* fall through to memory */ }
    return window.__tankH5Memory || null;
  }
  function writeRaw(v) {
    window.__tankH5Memory = v;
    try { if (window.localStorage) window.localStorage.setItem(H5_KEY, JSON.stringify(v)); } catch (err) { /* ignore */ }
  }
  function clearRaw() {
    window.__tankH5Memory = null;
    try { if (window.localStorage) window.localStorage.removeItem(H5_KEY); } catch (err) { /* ignore */ }
  }

  if (!info || !grantApi || !bundle || !cfg) {
    showFatal('页面初始化失败', '页面参数缺失，请回抖音小程序「坦克工坊」重新导出。');
    return;
  }

  // ------------------------------------------------------------ geometry (same pure-JS core as the miniapp)
  var result;
  try {
    result = bundle.core.buildTank(info.params, { turret: info.turret });
  } catch (err) {
    console.error('[tank-export] buildTank failed', err);
    showFatal('模型生成失败', '参数解析失败，请回抖音小程序「坦克工坊」重新导出。');
    return;
  }

  var paintState = paintLib ? paintLib.normalizePaint(info.paint) : null;
  var paintDirty = !!(paintLib && paintLib.isDirty(paintState));
  var partsById = {};
  if (result.partsMeta) {
    for (var pi = 0; pi < result.partsMeta.length; pi++) partsById[String(result.partsMeta[pi].id)] = result.partsMeta[pi];
  }

  // ------------------------------------------------------------ GLB builder
  function buildGlb(res) {
    var root = new THREE.Group();
    root.name = 'TankStudio';
    root.userData = {
      generator: 'Tank Studio (Douyin miniapp)',
      params: res.params,
      turret: res.slots && res.slots.turret ? res.slots.turret : 'wedge',
      triangles: res.tris,
      parts: res.parts,
      groups: res.groups,
    };
    if (paintDirty && paintLib) root.userData.paint = paintLib.serializePayload(paintState);
    var groupNodes = new Map();
    var materialNodes = new Map();
    var meshGroups = new Map();
    function defaultHexOf(matKey) {
      if (paintLib && paintLib.DEFAULT_HEX && paintLib.DEFAULT_HEX[matKey]) return paintLib.DEFAULT_HEX[matKey];
      var spec = cfg.MATERIALS[matKey] || { rgb: [160, 160, 160] };
      var rgb = spec.rgb || [160, 160, 160];
      return '#' + rgb.slice(0, 3).map(function (v) {
        var c = Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
        return (c < 16 ? '0' : '') + c.toString(16);
      }).join('');
    }
    function materialFor(matKey, hex) {
      var useHex = paintLib ? paintLib.normHex(hex) : null;
      if (!useHex) useHex = defaultHexOf(matKey);
      var key = matKey + '|' + useHex;
      if (materialNodes.has(key)) return materialNodes.get(key);
      var spec = cfg.MATERIALS[matKey] || { rgb: [160, 160, 160], metallic: 0.35, roughness: 0.55 };
      var colorHex = parseInt(useHex.slice(1), 16);
      var matOpts = {
        color: colorHex,
        metalness: spec.metallic === undefined ? 0.35 : spec.metallic,
        roughness: spec.roughness === undefined ? 0.55 : spec.roughness,
      };
      if (spec.glow) {
        matOpts.emissive = colorHex;
        matOpts.emissiveIntensity = 0.85;
      }
      var mat = new THREE.MeshStandardMaterial(matOpts);
      mat.name = paintDirty ? (matKey + '_' + useHex.slice(1)) : matKey;
      materialNodes.set(key, mat);
      return mat;
    }
    for (var i = 0; i < res.meshes.length; i++) {
      var md = res.meshes[i];
      var ranges = md.ranges || [{ id: null, name: '', triStart: 0, tris: md.tris }];
      for (var ri = 0; ri < ranges.length; ri++) {
        var r = ranges[ri];
        var meta = r.id !== null && r.id !== undefined ? partsById[String(r.id)] : null;
        var hex = paintLib
          ? (meta ? paintLib.effectivePartHex(paintState, meta) : paintLib.effectiveMatHex(paintState, md.mat))
          : defaultHexOf(md.mat);
        var gkey = md.group + '\u0001' + md.mat + '\u0001' + hex;
        var entry = meshGroups.get(gkey);
        if (!entry) {
          entry = { group: md.group, mat: md.mat, hex: hex, posChunks: [], nrmChunks: [], tris: 0 };
          meshGroups.set(gkey, entry);
        }
        var a0 = r.triStart * 9;
        var a1 = (r.triStart + r.tris) * 9;
        entry.posChunks.push(md.pos.subarray(a0, a1));
        entry.nrmChunks.push(md.normals.subarray(a0, a1));
        entry.tris += r.tris;
      }
    }
    meshGroups.forEach(function (e) {
      var gnode = groupNodes.get(e.group);
      if (!gnode) {
        gnode = new THREE.Group();
        gnode.name = e.group;
        root.add(gnode);
        groupNodes.set(e.group, gnode);
      }
      var total = 0;
      for (var ci = 0; ci < e.posChunks.length; ci++) total += e.posChunks[ci].length;
      var pos = new Float32Array(total);
      var nrm = new Float32Array(total);
      var off = 0;
      for (var cj = 0; cj < e.posChunks.length; cj++) {
        pos.set(e.posChunks[cj], off);
        nrm.set(e.nrmChunks[cj], off);
        off += e.posChunks[cj].length;
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      var mat = materialFor(e.mat, e.hex);
      var mesh = new THREE.Mesh(geo, mat);
      var colorTag = paintDirty && paintLib ? paintLib.hexNoHash(e.hex) : '';
      mesh.name = colorTag ? (e.group + '__' + e.mat + '__' + colorTag) : (e.group + '__' + e.mat);
      mesh.userData = { group: e.group, materialKey: e.mat, triangles: e.tris };
      if (colorTag) mesh.userData.color = e.hex;
      gnode.add(mesh);
    });
    var exporter = new GLTFExporter();
    return exporter.parseAsync(root, { binary: true }).then(function (out) {
      if (!out || !out.byteLength) throw new Error('空的 GLB 输出');
      return out;
    });
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      try { URL.revokeObjectURL(url); } catch (err) { /* ignore */ }
    }, 30000);
  }

  // ------------------------------------------------------------ DOM / stats
  var stage = $('stage');
  var loadingCard = $('loadingCard');
  if (loadingCard) loadingCard.classList.add('hidden');
  if (stage) stage.classList.remove('hidden');

  var presetId = cfg.detectPreset(result.params, result.slots.turret);
  var presetName = presetId === 'custom' ? '自定义坦克' : (cfg.PRESETS[presetId].short + '坦克');
  if ($('modelName')) $('modelName').textContent = presetName;
  if ($('turretChip')) $('turretChip').textContent = result.turretLabel;
  if ($('modelSpec')) {
    $('modelSpec').textContent = presetId === 'custom'
      ? '参数化自定义 · 纯代码硬边生成'
      : (cfg.PRESETS[presetId].label + ' · 纯代码硬边生成');
  }
  if ($('stTris')) $('stTris').textContent = fmtInt(result.tris);
  if ($('stParts')) $('stParts').textContent = String(result.parts);
  if ($('stSize')) {
    $('stSize').textContent = result.size.x.toFixed(1) + '×' + result.size.y.toFixed(1) + '×' + result.size.z.toFixed(1);
  }

  // ------------------------------------------------------------ 3D preview (optional; download still works without WebGL)
  var preview = null;
  function initPreview() {
    var canvas = $('gl');
    var viewer = $('viewer');
    if (!canvas || !viewer) return null;
    try {
      var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
      var measure = function () {
        var r = viewer.getBoundingClientRect();
        return { w: Math.max(1, Math.round(r.width || 320)), h: Math.max(1, Math.round(r.height || 300)) };
      };
      var sz = measure();
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var scene = bundle.scene.createShowroom(THREE, renderer, {
        width: sz.w,
        height: sz.h,
        dpr: dpr,
        labelMargins: { top: 12, bottom: 12, side: 12 },
      });
      scene.state.labelsOn = false;
      scene.setModel(result, paintState || undefined);
      scene.setView('tq');
      renderer.setAnimationLoop(function () { scene.tick(Date.now()); });
      return { renderer: renderer, scene: scene, viewer: viewer, measure: measure };
    } catch (err) {
      console.warn('[tank-export] preview unavailable', err);
      if ($('previewFallback')) $('previewFallback').classList.remove('hidden');
      if ($('gl')) $('gl').classList.add('hidden');
      if ($('viewerHint')) $('viewerHint').classList.add('hidden');
      return null;
    }
  }
  preview = initPreview();

  if (preview) {
    var canvas = $('gl');
    var viewer = preview.viewer;
    var hint = $('viewerHint');
    var hideHint = function () { if (hint) hint.classList.add('fade'); };
    setTimeout(hideHint, 5200);
    if (window.matchMedia && window.matchMedia('(pointer: fine)').matches && hint) {
      hint.textContent = '拖动旋转 · 滚轮缩放';
    }

    var pointers = new Map();
    var drag = null;
    canvas.addEventListener('pointerdown', function (ev) {
      hideHint();
      try { if (canvas.setPointerCapture) canvas.setPointerCapture(ev.pointerId); } catch (err) { /* ignore */ }
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pointers.size === 1) {
        drag = { lx: ev.clientX, ly: ev.clientY };
      } else if (pointers.size === 2) {
        var pts = Array.from(pointers.values());
        drag = { pinch: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) };
      }
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (!pointers.has(ev.pointerId)) return;
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pointers.size === 1 && drag && drag.lx !== undefined) {
        var dx = ev.clientX - drag.lx;
        var dy = ev.clientY - drag.ly;
        drag.lx = ev.clientX;
        drag.ly = ev.clientY;
        preview.scene.rotateBy(dx, dy);
      } else if (pointers.size === 2 && drag && drag.pinch) {
        var pts = Array.from(pointers.values());
        var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (d > 4 && drag.pinch > 4) preview.scene.zoomBy(drag.pinch / d);
        drag.pinch = d;
      }
    });
    var endPointer = function (ev) {
      if (!pointers.has(ev.pointerId)) return;
      pointers.delete(ev.pointerId);
      if (pointers.size === 0) {
        drag = null;
      } else if (pointers.size === 1) {
        var left = Array.from(pointers.values())[0];
        drag = { lx: left.x, ly: left.y };
      }
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      preview.scene.zoomBy(ev.deltaY > 0 ? 1.08 : 0.926);
    }, { passive: false });

    var resizeRaf = 0;
    var onResize = function () {
      if (!preview) return;
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(function () {
        resizeRaf = 0;
        if (!preview) return;
        var sz = preview.measure();
        preview.scene.resize(sz.w, sz.h, Math.min(2, window.devicePixelRatio || 1));
      });
    };
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) {
      try { new ResizeObserver(onResize).observe(viewer); } catch (err) { /* ignore */ }
    }
  }

  // ------------------------------------------------------------ download (token re-check + local one-time claim)
  var btn = $('btnDownload');
  var busy = false;
  var done = false;
  var autoTried = false;
  var manualRetry = false;
  var lastBlob = null;
  var lastFilename = '';

  var initial = grantApi.h5Status(readRaw(), info.jti, Date.now());
  if (initial.ok === false && initial.reason === 'COOLDOWN') {
    setStatus('操作太快，请 ' + Math.max(1, Math.ceil(initial.waitMs / 1000)) + ' 秒后再下载。', 'warn');
  }

  async function startDownload(isAuto) {
    if (busy || done) return;
    var now = Date.now();
    var g = grantApi.verifyToken(info.token, now);
    if (!g.ok) {
      done = true;
      if (g.reason === 'expired') {
        setButton('链接已过期', true);
        setStatus('链接已过期，请回抖音小程序「坦克工坊」重新导出。', 'warn');
        setPageState('expired');
      } else {
        setButton('链接无效', true);
        setStatus('链接无效，请回抖音小程序「坦克工坊」重新导出。', 'err');
        setPageState('invalid');
      }
      return;
    }

    var claim = grantApi.claimH5Download(readRaw(), g.jti, now);
    if (!claim.ok) {
      if (claim.reason === 'USED') {
        done = true;
        setButton('链接已使用', true);
        setStatus('该链接已在当前浏览器下载过，每个链接仅可下载 1 次，请回小程序重新导出。', 'warn');
        setPageState('used');
      } else if (claim.reason === 'H5_DAILY_LIMIT') {
        done = true;
        setButton('今日次数已用完', true);
        setStatus('当前浏览器今日下载次数已达上限（' + grantApi.EXPORT_LIMITS.h5DailyLimit + ' 次），请明天再试。', 'warn');
        setPageState('limit');
      } else if (claim.reason === 'COOLDOWN') {
        setStatus('操作太快，请 ' + Math.max(1, Math.ceil(claim.waitMs / 1000)) + ' 秒后再试。', 'warn');
      } else {
        setStatus('无法校验下载状态，请刷新页面重试。', 'err');
      }
      return;
    }

    busy = true;
    setButton('正在生成 GLB…', true);
    setStatus(isAuto ? '页面已就绪，正在自动生成 GLB…' : '正在浏览器本地生成 GLB…', '');
    setPageState('generating', { auto: !!isAuto });
    // Claim before the async export so parallel tabs cannot reuse this token.
    writeRaw(claim.state);

    var buffer;
    try {
      buffer = await buildGlb(result);
    } catch (err) {
      console.error('[tank-export] GLB export failed', err);
      if (claim.prev === null || claim.prev === undefined) clearRaw(); else writeRaw(claim.prev);
      busy = false;
      setButton('重新下载 GLB', false);
      setStatus('生成失败：' + (err && err.message ? err.message : err) + '。可以再点一次重试。', 'err');
      setPageState('ready', { autoError: true });
      return;
    }

    var presetTag = presetId === 'custom' ? 'custom' : presetId;
    var turretTag = result.slots && result.slots.turret === 'dome' ? 'dome' : 'wedge';
    var filename = 'tank_studio_' + presetTag + '_' + turretTag + '_' + String(g.jti).slice(0, 8) + '.glb';
    var blob = new Blob([buffer], { type: 'model/gltf-binary' });
    lastBlob = blob;
    lastFilename = filename;
    try {
      triggerDownload(blob, filename);
    } catch (err) {
      if (claim.prev === null || claim.prev === undefined) clearRaw(); else writeRaw(claim.prev);
      busy = false;
      lastBlob = null;
      setButton('重新下载 GLB', false);
      setStatus('下载触发失败，请再点一次重试。', 'err');
      setPageState('ready', { autoError: true });
      return;
    }

    busy = false;
    done = true;
    if (isAuto) {
      manualRetry = true;
      setButton('没有下载？点此重试', false);
      setStatus('下载已自动开始 · 请到浏览器下载记录查看文件；若未开始，请点按钮重试。本次导出链接已失效。', 'ok');
    } else {
      setButton('已完成下载', true);
      setStatus('下载已开始 · 本次导出链接已失效。如需其他参数，请回小程序重新导出。', 'ok');
    }
    setPageState('downloaded', {
      filename: filename,
      bytes: buffer.byteLength,
      tris: result.tris,
      parts: result.parts,
      groups: result.groups.length,
      auto: !!isAuto,
    });
  }

  function onDownloadClick() {
    if (manualRetry && lastBlob) {
      manualRetry = false;
      triggerDownload(lastBlob, lastFilename);
      setButton('已完成下载', true);
      setStatus('下载已重新触发 · 本次导出链接已失效。如需其他参数，请回小程序重新导出。', 'ok');
      setPageState('downloaded', { filename: lastFilename, retried: true });
      return;
    }
    startDownload(false);
  }

  if (btn) btn.addEventListener('click', onDownloadClick);

  var expiryTimer = setInterval(function () {
    if (done || busy) return;
    var g = grantApi.verifyToken(info.token, Date.now());
    if (!g.ok) {
      done = true;
      clearInterval(expiryTimer);
      setButton('链接已过期', true);
      setStatus('链接已过期，请回抖音小程序「坦克工坊」重新导出。', 'warn');
      setPageState('expired');
    }
  }, 1000);

  setPageState('ready', {
    token: info.token,
    jti: info.jti,
    exp: info.exp,
    tris: result.tris,
    parts: result.parts,
    groups: result.groups.length,
    preview: !!preview,
  });
  window.__tankExportReady = true;

  // One automatic download attempt once ready: the user already came from the miniapp,
  // so saving them a second tap is worthwhile. If a browser silently blocks automatic
  // downloads, the still-enabled button retries the already-generated blob without re-claiming.
  setTimeout(function () {
    if (autoTried || done || busy) return;
    var st = grantApi.h5Status(readRaw(), info.jti, Date.now());
    if (!st.ok) return;
    autoTried = true;
    startDownload(true);
  }, 350);
})();

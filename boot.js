(function () {
  'use strict';
  /* Validates the signed export token BEFORE any heavy asset is requested.
   * Only a valid, unused, unexpired token loads tank_bundle.js + three.js + GLTFExporter. */
  var H5_KEY = 'tank_export_h5_v1';

  function $(id) { return document.getElementById(id); }

  function setPageState(state, extra) {
    window.__tankExportPage = Object.assign({ state: state }, extra || {});
  }

  function showError(title, desc, canReload, code) {
    var loading = $('loadingCard');
    var errorCard = $('errorCard');
    var stage = $('stage');
    if (loading) loading.classList.add('hidden');
    if (stage) stage.classList.add('hidden');
    if (errorCard) errorCard.classList.remove('hidden');
    if ($('errTitle')) $('errTitle').textContent = title;
    if ($('errDesc')) $('errDesc').textContent = desc;
    if ($('errReload')) $('errReload').classList.toggle('hidden', !canReload);
    setPageState('error', { code: code || title });
  }

  function readRaw() {
    try {
      var s = window.localStorage ? window.localStorage.getItem(H5_KEY) : null;
      return s ? JSON.parse(s) : null;
    } catch (err) { return null; }
  }

  if (!window.URLSearchParams || !window.Promise) {
    showError('浏览器版本过低', '请使用系统浏览器（Chrome / Edge / Safari 等）打开本页面。', false, 'unsupported');
    return;
  }

  if (!window.TankGrant || !window.TankGrant.grant) {
    showError('页面资源加载失败', '请检查网络后刷新页面重试。', true, 'grant_missing');
    return;
  }

  var api = window.TankGrant.grant;
  var token = '';
  try {
    var hash = String(window.location.hash || '').replace(/^#/, '');
    token = new URLSearchParams(hash).get('g') || '';
  } catch (err) { token = ''; }

  if (!token) {
    showError('缺少导出授权', '请打开抖音小程序「坦克工坊」，点击底部「导出 GLB」获取专属导出链接。', false, 'no_token');
    return;
  }

  var now = Date.now();
  var res = api.verifyToken(token, now);
  if (!res.ok) {
    if (res.reason === 'expired') {
      showError('链接已过期', '导出链接有效期为 10 分钟，请回抖音小程序「坦克工坊」重新点击「导出 GLB」。', false, 'expired');
    } else {
      showError('链接无效', '链接参数不完整或已被修改，请回抖音小程序「坦克工坊」重新获取导出链接。', false, 'invalid');
    }
    return;
  }

  var h5 = api.h5Status(readRaw(), res.jti, now);
  if (h5.reason === 'USED') {
    showError('链接已使用', '这个导出链接已在当前浏览器完成过一次下载，每个链接仅可下载 1 次，请回小程序重新导出。', false, 'used');
    return;
  }
  if (h5.reason === 'H5_DAILY_LIMIT') {
    showError('下载次数已达上限', '当前浏览器今日下载次数已达上限（' + api.EXPORT_LIMITS.h5DailyLimit + ' 次），请明天再试。', false, 'h5_limit');
    return;
  }

  window.__TANK_EXPORT__ = {
    token: token,
    params: res.params,
    turret: res.turret,
    paint: res.paint,
    exp: res.exp,
    issuedAt: res.issuedAt,
    jti: res.jti
  };
  setPageState('loading', { token: token, jti: res.jti });

  if ($('loadingText')) $('loadingText').textContent = '正在加载 3D 引擎…';
  var script = document.createElement('script');
  script.src = './tank_bundle.js';
  script.onload = function () {
    import('./app.js').catch(function (err) {
      if (window.console && console.error) console.error('[tank-export] app load failed', err);
      showError('加载失败', '3D 引擎加载失败，请检查网络后刷新重试。', true, 'app_load_failed');
    });
  };
  script.onerror = function () {
    showError('加载失败', '页面资源加载失败，请检查网络后刷新重试。', true, 'bundle_load_failed');
  };
  document.head.appendChild(script);
})();

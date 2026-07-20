(function () {
  'use strict';

  var CONFIG = {
    CITY: '济南',
    CACHE_MAX: 4 * 1024 * 1024,
    CACHE_INDEX: 'qsmap_idx',
    CACHE_PREFIX: 'qsmap_',
    LOADING_TIMEOUT: 15000,
  };

  var state = {
    AMap: null,
    map: null,
    geolocation: null,
    location: null,
    currentTab: 'explore',
    searchHistory: [],
    routeHistory: [],
    routeMode: 'drive',
    defaultMode: 'drive',
    mapTheme: 'normal',
    darkMode: false,
    favorites: { home: null, company: null },
    routeResult: null,
    routeMarkers: [],
    routeLine: null,
    destMarker: null,
    startMarker: null,
    autoComplete: null,
    placeSearch: null,
    driving: null,
    walking: null,
    transfer: null,
    geocoder: null,
    searchTimer: null,
    pickTimer: null,
    loadingTimer: null,
    poiDest: null,
    activeRouteIndex: 0,
    allRoutes: [],
    allRouteLines: [],   // 所有路线折线（驾车多方案同时显示，按颜色区分）
    drivingRoutes: [],   // 驾车 3 个方案的 route 对象（带路况）
    grayLines: [],       // 驾车未选中方案的灰白折线
    routeStartName: '我的位置',
    routeEndName: '',
    routeStartLng: null,
    routeStartLat: null,
    routeEndLng: null,
    routeEndLat: null,
    pickFor: null,    // 'start' | 'fav-home' | 'fav-company'
    pickCallback: null,
    // 路线实例管理（用于彻底清理驾车/步行/骑行实例）
    routeInstances: [],
    // 路线规划通用超时
    planRouteTimer: null,
    // 定位精度圆
    accuracyCircle: null,
    // 公交方案
    busPlans: [],
    activeBusIndex: 0,
    busPolylines: [],
  };

  var SETTINGS_KEY = 'qsmap_settings';
  var SEARCH_HISTORY_KEY = 'qsmap_search_history';
  var ROUTE_HISTORY_KEY = 'qsmap_route_history';
  var CACHE_INDEX_KEY = 'qsmap_idx';
  var CACHE_PREFIX = 'qsmap_';

  function loadSettings() {
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if (s.favorites) state.favorites = s.favorites;
      if (s.defaultMode) state.defaultMode = s.defaultMode;
      if (s.mapTheme) state.mapTheme = s.mapTheme;
      if (typeof s.darkMode === 'boolean') state.darkMode = s.darkMode;
    } catch (_) {}
    state.routeMode = state.defaultMode || 'drive';
    applyDarkMode();
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        favorites: state.favorites,
        defaultMode: state.defaultMode,
        mapTheme: state.mapTheme,
        darkMode: state.darkMode,
      }));
    } catch (_) {}
  }

  function applyDarkMode() {
    document.body.classList.toggle('dark', state.darkMode);
    if (state.map) {
      try {
        state.map.setMapStyle(state.darkMode ? 'amap://styles/dark' : 'amap://styles/normal');
      } catch (_) {}
    }
  }

  function toggleDarkMode() {
    state.darkMode = !state.darkMode;
    applyDarkMode();
    saveSettings();
    renderSettings();
    showToast(state.darkMode ? '已开启深色模式' : '已关闭深色模式');
  }

  var $ = function (id) { return document.getElementById(id); };

  // ============ Toast & Loading ============
  function showToast(msg, dur) {
    dur = dur || 2000;
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._tid);
    t._tid = setTimeout(function () { t.classList.add('hidden'); }, dur);
  }

  function showLoading() {
    $('loading').classList.remove('hidden');
    clearTimeout(state.loadingTimer);
    state.loadingTimer = setTimeout(function () {
      hideLoading();
      showToast('请求超时，请重试');
    }, CONFIG.LOADING_TIMEOUT);
  }

  function hideLoading() {
    $('loading').classList.add('hidden');
    clearTimeout(state.loadingTimer);
  }

  // ============ 工具函数 ============
  function fmtDist(m) {
    if (m == null || isNaN(m)) return '--';
    if (m < 1000) return Math.round(m) + ' 米';
    return (m / 1000).toFixed(1) + ' 公里';
  }

  function fmtTime(sec) {
    if (sec == null || isNaN(sec)) return '-- 分钟';
    if (sec < 60) return '1 分钟';
    if (sec < 3600) return Math.ceil(sec / 60) + ' 分钟';
    var h = Math.floor(sec / 3600);
    var m = Math.ceil((sec % 3600) / 60);
    return h + ' 小时 ' + m + ' 分钟';
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function calcDistance(lat1, lng1, lat2, lng2) {
    var R = 6371000;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLng = (lng2 - lng1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function isTileUrl(u) {
    return typeof u === 'string' && /(webst|webrd|vdata\.amap|map\.autonavi)/.test(u);
  }

  // ============ 安全/缓存 ============
  function interceptLinks() {
    document.addEventListener('click', function (e) {
      var a = e.target.closest('a');
      if (!a || !a.href) return;
      try {
        var url = new URL(a.href, location.origin);
        if (url.origin !== location.origin) { e.preventDefault(); showToast('已拦截外部跳转'); }
      } catch (_) {}
    });
  }

  function patchImage() {
    var cacheMap = {};
    try {
      var idx = JSON.parse(localStorage.getItem(CONFIG.CACHE_INDEX) || '{}');
      Object.keys(idx).forEach(function (k) { cacheMap[k] = idx[k]; });
    } catch (_) {}
    var origImg = window.Image;
    function cacheKey(url) {
      try { var u = new URL(url); return CONFIG.CACHE_PREFIX + u.pathname + u.search; }
      catch (_) { return null; }
    }
    Object.defineProperty(window, 'Image', {
      configurable: true, writable: true,
      value: function () {
        var img = new origImg();
        var prop = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
        var origSet = prop.set;
        var origGet = prop.get;
        Object.defineProperty(img, 'src', {
          configurable: true,
          set: function (v) {
            if (isTileUrl(v)) {
              var k = cacheKey(v);
              if (k && cacheMap[k]) {
                var data = localStorage.getItem(k);
                if (data) { origSet.call(this, data); return; }
              }
              var origOnload = img.onload;
              img.onload = function () {
                try {
                  var k2 = cacheKey(v);
                  if (k2) {
                    var canvas = document.createElement('canvas');
                    canvas.width = img.naturalWidth;
                    canvas.height = img.naturalHeight;
                    var ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    var dataUrl = canvas.toDataURL('image/png');
                    if (dataUrl.length < CONFIG.CACHE_MAX / 2) {
                      localStorage.setItem(k2, dataUrl);
                      cacheMap[k2] = true;
                      localStorage.setItem(CONFIG.CACHE_INDEX, JSON.stringify(cacheMap));
                    }
                  }
                } catch (_) {}
                if (origOnload) origOnload.apply(this, arguments);
              };
            }
            origSet.call(this, v);
          },
          get: function () { return origGet.call(this); }
        });
        return img;
      }
    });
  }

  function patchFetch() {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : input.url;
      if (isTileUrl(url)) {
        var key = CONFIG.CACHE_PREFIX + url;
        var cached = localStorage.getItem(key);
        if (cached) {
          return Promise.resolve(new Response(cached, {
            status: 200, headers: { 'Content-Type': 'image/png' },
          }));
        }
      }
      return origFetch.apply(this, arguments).then(function (res) {
        if (isTileUrl(url) && res.ok) {
          var clone = res.clone();
          clone.blob().then(function (blob) {
            var reader = new FileReader();
            reader.onload = function () {
              try { localStorage.setItem(CONFIG.CACHE_PREFIX + url, reader.result); } catch (_) {}
            };
            reader.readAsDataURL(blob);
          }).catch(function () {});
        }
        return res;
      });
    };
  }

  // ============ 地图初始化 ============
  function loadAMap() {
    return new Promise(function (resolve, reject) {
      if (window.AMap) { resolve(window.AMap); return; }
      var start = Date.now();
      var check = function () {
        if (window.AMap) { resolve(window.AMap); return; }
        if (Date.now() - start > 15000) { reject(new Error('AMap load timeout')); return; }
        setTimeout(check, 100);
      };
      check();
    });
  }

  var MAP_THEMES = {
    normal: { name: '标准', style: 'amap://styles/normal' },
    dark:   { name: '夜间', style: 'amap://styles/dark' },
    fresh:  { name: '清新', style: 'amap://styles/fresh' },
    light:  { name: '远山黛', style: 'amap://styles/light' },
  };

  function applyMapTheme() {
    if (!state.map || !MAP_THEMES[state.mapTheme]) return;
    state.map.setMapStyle(MAP_THEMES[state.mapTheme].style);
  }

  function initMap(AMap) {
    state.AMap = AMap;
    var theme = (MAP_THEMES[state.mapTheme] || MAP_THEMES.normal).style;
    var map = new AMap.Map('map', {
      viewMode: '2D', pitch: 0, zoom: 15,
      mapStyle: theme,
      showBuildingBlock: false, buildingAnimation: false,
      resizeEnable: true, rotateEnable: true,
      pitchEnable: false, zoomEnable: true,
    });
    state.map = map;
    applyDarkMode();
    state.autoComplete = new AMap.AutoComplete({ city: CONFIG.CITY });
    state.placeSearch = new AMap.PlaceSearch({ city: CONFIG.CITY, pageSize: 20 });
    state.driving = new AMap.Driving({ map: map, policy: AMap.DrivingPolicy.LEAST_TIME });
    state.walking = new AMap.Walking({ map: map });
    state.transfer = new AMap.Transfer({ map: map, city: CONFIG.CITY, policy: AMap.TransferPolicy.LEAST_TIME });
    state.geocoder = new AMap.Geocoder({ city: CONFIG.CITY });
    console.log('[initMap] transfer initialized:', !!state.transfer);
    return map;
  }

  function initGeolocation() {
    var AMap = state.AMap;
    if (!AMap) return;
    var geolocation = new AMap.Geolocation({
      enableHighAccuracy: true, timeout: 5000, maximumAge: 60000,
      showButton: false, showMarker: false, showCircle: false,
    });
    state.geolocation = geolocation;
    state.map.addControl(geolocation);
  }

  // 自定义"我的位置"标记（高德风格：蓝色箭头 + 白色圆点 + 精度圆）
  function setMyLocationMarker(lng, lat, accuracy) {
    if (!state.AMap || !state.map) return;
    // 精度圆
    if (state.accuracyCircle) { state.accuracyCircle.setMap(null); }
    if (accuracy && accuracy > 0) {
      state.accuracyCircle = new state.AMap.Circle({
        center: [lng, lat],
        radius: accuracy,
        strokeColor: '#1976d2', strokeOpacity: 0.3, strokeWeight: 1,
        fillColor: '#1976d2', fillOpacity: 0.1,
      });
      state.accuracyCircle.setMap(state.map);
    }
    // 定位标记
    if (state.myLocationMarker) { state.myLocationMarker.setMap(null); }
    state.myLocationMarker = new state.AMap.Marker({
      position: [lng, lat],
      content: '<div style="position:relative;width:32px;height:32px;">' +
        '<div style="position:absolute;top:50%;left:50%;width:28px;height:28px;margin:-14px 0 0 -14px;background:rgba(25,118,210,0.15);border-radius:50%;"></div>' +
        '<div style="position:absolute;top:50%;left:50%;width:18px;height:18px;margin:-9px 0 0 -9px;background:#1976d2;border:2px solid #fff;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>' +
        '<div style="position:absolute;top:50%;left:50%;width:6px;height:6px;margin:-3px 0 0 -3px;background:#fff;border-radius:50%;"></div>' +
        '</div>',
      offset: new state.AMap.Pixel(-16, -16),
      zIndex: 200,
    });
    state.myLocationMarker.setMap(state.map);
  }

  function clearMyLocationMarker() {
    if (state.myLocationMarker) { state.myLocationMarker.setMap(null); state.myLocationMarker = null; }
    if (state.accuracyCircle) { state.accuracyCircle.setMap(null); state.accuracyCircle = null; }
  }

  function getLocation() {
    return new Promise(function (resolve, reject) {
      if (!state.geolocation) { reject(new Error('Geolocation not initialized')); return; }
      var done = false;
      // 4 秒强制超时兜底（部分浏览器 Geolocation 不回调）
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('GPS定位超时'));
      }, 4000);
      state.geolocation.getCurrentPosition(function (status, result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (status === 'complete') {
          state.location = {
            lat: result.position.lat,
            lng: result.position.lng,
            accuracy: result.accuracy,
          };
          resolve(state.location);
        } else { reject(result); }
      });
    });
  }

  function ipLocate() {
    return new Promise(function (resolve, reject) {
      fetch('https://restapi.amap.com/v3/ip?key=596d806711a164a21af67d5aa35bec2a')
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data.status === '1' && data.rectangle) {
            var parts = data.rectangle.split(';');
            var sw = parts[0].split(',').map(Number);
            var ne = parts[1].split(',').map(Number);
            var center = { lat: (sw[1] + ne[1]) / 2, lng: (sw[0] + ne[0]) / 2 };
            state.location = center;
            if (state.map) {
              state.map.setZoom(12);
              state.map.setCenter([center.lng, center.lat]);
            }
            resolve(center);
          } else { reject(data); }
        }).catch(reject);
    });
  }

  function applyLocationToMap(accuracy) {
    if (!state.location || !state.map) return;
    state.map.setCenter([state.location.lng, state.location.lat]);
    state.map.setZoom(accuracy > 0 ? 16 : 12);
    setMyLocationMarker(state.location.lng, state.location.lat, accuracy);
  }

  function startLocation() {
    var located = false;

    function finish(source) {
      if (located) return;
      located = true;
      console.log('[startLocation] finish from:', source, 'location:', state.location);
      if (state.location) {
        applyLocationToMap(source === 'gps' ? (state.location.accuracy || 0) : 0);
        if (source === 'ip') showToast('已使用网络定位');
      }
    }

    // 1. IP 定位立即启动（无卫星环境的兜底，速度快）
    ipLocate().then(function (loc) {
      finish('ip');
    }).catch(function (e) {
      console.error('IP定位失败:', e);
    });

    // 2. GPS 定位同时尝试（高精度，可能超时）
    getLocation().then(function (loc) {
      // GPS 成功后覆盖 IP 定位结果（精度更高）
      finish('gps');
    }).catch(function (e) {
      console.warn('GPS定位失败，使用IP定位结果:', e);
      // GPS 失败时不做任何事，等 IP 定位结果（如果还没来）
      // 如果 IP 定位也失败，5 秒后提示
      setTimeout(function () {
        if (!located) {
          located = true;
          showToast('定位失败，请检查网络');
        }
      }, 6000);
    });
  }

  // ============ 搜索建议 ============
  function doSearchSuggest(keyword) {
    if (!state.autoComplete) return;
    state.autoComplete.search(keyword, function (status, result) {
      if (status !== 'complete' || !result.tips) {
        $('suggestionsList').innerHTML = '<div class="suggestion-item" style="color:#9e9e9e;justify-content:center;">暂无搜索结果</div>';
        return;
      }
      var tips = result.tips.filter(function (t) { return t.location && t.name; });
      if (!tips.length) {
        $('suggestionsList').innerHTML = '<div class="suggestion-item" style="color:#9e9e9e;justify-content:center;">暂无搜索结果</div>';
        return;
      }
      var html = tips.slice(0, 15).map(function (t) {
        var dist = t.distance ? fmtDist(t.distance) : '';
        return '<div class="suggestion-item" data-name="' + t.name + '" data-lng="' + t.location.lng + '" data-lat="' + t.location.lat + '" data-addr="' + (t.address || '') + '">' +
          '<div class="suggestion-icon"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="' + (t.tipType === 1 ? '#ff5252' : '#1976d2') + '"/><circle cx="12" cy="9" r="2.5" fill="#fff"/></svg></div>' +
          '<div class="suggestion-content"><div class="suggestion-name">' + t.name + '</div><div class="suggestion-addr">' + (t.district || '') + ' ' + (t.address || '') + '</div></div>' +
          (dist ? '<div class="suggestion-dist">' + dist + '</div>' : '') +
        '</div>';
      }).join('');
      $('suggestionsList').innerHTML = html;
    });
  }

  // ============ POI 地点卡片 ============
  function showPoiCard(lng, lat, name, addr) {
    state.poiDest = { lng: lng, lat: lat, name: name, addr: addr };
    $('poiName').textContent = name;
    $('poiAddr').textContent = addr || '';

    if (state.location) {
      var dist = calcDistance(state.location.lat, state.location.lng, lat, lng);
      $('poiDistance').textContent = '距你 ' + fmtDist(dist);
    } else {
      $('poiDistance').textContent = '距你 --';
    }

    state.map.setCenter([lng, lat]);
    state.map.setZoom(16);
    $('poiCard').classList.remove('hidden');
  }

  function closePoiCard() {
    $('poiCard').classList.add('hidden');
    state.poiDest = null;
  }

  // ============ 路线规划 ============
  function clearRoute() {
    // 销毁所有路线实例（Driving/Walking/Transfer/Riding）
    if (state.routeInstances && state.routeInstances.length) {
      state.routeInstances.forEach(function (ins) {
        try {
          if (ins.clearMap) ins.clearMap();
          if (ins.setMap) ins.setMap(null);
          if (ins.destroy) ins.destroy();
        } catch (_) {}
      });
    }
    state.routeInstances = [];
    clearRouteVisuals();
    state.routeResult = null;
    state.allRoutes = [];
    state.allRouteLines = [];
    state.drivingRoutes = [];
    state.grayLines = [];
  }

  // 仅清理地图上的视觉元素（line/polyline/markers），不销毁实例，保留 state.allRoutes 和 state.routeInstances
  function clearRouteVisuals() {
    // 把 routeInstances 的路线从地图上移除，但不销毁实例，不清理数组
    if (state.routeInstances && state.routeInstances.length) {
      state.routeInstances.forEach(function (ins) {
        try {
          if (ins.setMap) ins.setMap(null);
          if (ins.clearMap) ins.clearMap();
        } catch (_) {}
      });
    }
    if (state.routeLine) { try { state.routeLine.setMap && state.routeLine.setMap(null); } catch (_) {} state.routeLine = null; }
    // 清掉所有路线折线
    if (state.allRouteLines && state.allRouteLines.length) {
      state.allRouteLines.forEach(function (l) { try { l.setMap(null); } catch (_) {} });
      state.allRouteLines = [];
    }
    // 驾车路况 route 对象隐藏
    if (state.drivingRoutes && state.drivingRoutes.length) {
      state.drivingRoutes.forEach(function (r) { try { if (r.setMap) r.setMap(null); } catch (_) {} });
    }
    // 驾车未选中灰白折线
    if (state.grayLines && state.grayLines.length) {
      state.grayLines.forEach(function (l) { try { l.setMap(null); } catch (_) {} });
      state.grayLines = [];
    }
    state.routeMarkers.forEach(function (m) { try { m.setMap(null); } catch (_) {} });
    state.routeMarkers = [];
    if (state.destMarker) { try { state.destMarker.setMap(null); } catch (_) {} state.destMarker = null; }
    if (state.startMarker) { try { state.startMarker.setMap(null); } catch (_) {} state.startMarker = null; }
    if (state.accuracyCircle) { try { state.accuracyCircle.setMap(null); } catch (_) {} state.accuracyCircle = null; }
  }

  function addDestMarker(lng, lat, name) {
    if (state.destMarker) { state.destMarker.setMap(null); }
    state.destMarker = new state.AMap.Marker({
      position: [lng, lat],
      content: '<div style="position:relative;"><div style="width:28px;height:36px;position:relative;"><div style="position:absolute;bottom:0;left:0;width:28px;height:28px;background:#ff5252;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 2px 8px rgba(255,82,82,0.4);"></div><div style="position:absolute;bottom:2px;left:50%;transform:translateX(-50%);width:8px;height:8px;background:#fff;border-radius:50%;z-index:1;"></div></div></div>',
      offset: new state.AMap.Pixel(-14, -36),
      title: name,
      zIndex: 100,
    });
    state.destMarker.setMap(state.map);
  }

  function addStartMarker(lng, lat) {
    if (state.startMarker) { state.startMarker.setMap(null); }
    state.startMarker = new state.AMap.Marker({
      position: [lng, lat],
      content: '<div style="width:14px;height:14px;background:#1976d2;border:3px solid #fff;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>',
      offset: new state.AMap.Pixel(-7, -7),
      zIndex: 99,
    });
    state.startMarker.setMap(state.map);
  }

  // ============ 路线绘制 ============

  // 从 AMap 路线对象中提取路径点数组（兼容 Driving/Walking/Transfer/Riding）
  function extractRoutePath(route) {
    if (!route) return [];
    try {
      // 1) route.getPath() 方法
      if (typeof route.getPath === 'function') {
        var p = route.getPath();
        if (p && p.length >= 2) return normalizePath(p);
      }
      // 2) route.path 属性（LngLat[]）
      if (Array.isArray(route.path) && route.path.length >= 2) return normalizePath(route.path);
      // 3) route._path
      if (Array.isArray(route._path) && route._path.length >= 2) return normalizePath(route._path);

      // 4) 从 steps 中提取路径
      var steps = route.steps || route.railway || route.bus || route.walk || [];
      if (!Array.isArray(steps)) {
        // 公交方案：segments[].steps
        var segs = route.segments || [];
        if (Array.isArray(segs)) {
          steps = [];
          segs.forEach(function (seg) {
            var s = seg.steps || seg.bus || seg.walk || seg.railway || [];
            if (Array.isArray(s)) steps = steps.concat(s);
          });
        }
      }
      if (Array.isArray(steps) && steps.length > 0) {
        var path = [];
        steps.forEach(function (step) {
          var poly = step.polyline || step.path || step.points || step.lineString || [];
          if (typeof poly === 'string') {
            poly = poly.split(';').map(function (s) {
              var p = s.split(',');
              return [parseFloat(p[0]), parseFloat(p[1])];
            });
          }
          if (Array.isArray(poly)) {
            poly.forEach(function (pt) {
              if (!pt) return;
              if (typeof pt.lng === 'number' && typeof pt.lat === 'number') path.push([pt.lng, pt.lat]);
              else if (Array.isArray(pt) && pt.length >= 2) path.push([pt[0], pt[1]]);
            });
          }
        });
        if (path.length >= 2) return path;
      }

      // 5) 驾车路线：从 route.routes 或 route.paths 中提取
      if (Array.isArray(route.routes) && route.routes.length > 0) {
        return extractRoutePath(route.routes[0]);
      }
      if (Array.isArray(route.paths) && route.paths.length > 0) {
        return extractRoutePath(route.paths[0]);
      }
    } catch (_) {}
    return [];
  }

  function normalizePath(pts) {
    var out = [];
    pts.forEach(function (pt) {
      if (!pt) return;
      if (typeof pt.lng === 'number' && typeof pt.lat === 'number') out.push([pt.lng, pt.lat]);
      else if (Array.isArray(pt) && pt.length >= 2) out.push([pt[0], pt[1]]);
    });
    return out;
  }

  // 用 Polyline 绘制驾车路线（替代 setMap，确保渲染）
  function drawDrivingPolyline(route, color, weight, opacity, zIndex) {
    if (!state.map || !state.AMap) return null;
    var path = extractRoutePath(route);
    if (path.length < 2) return null;
    var line = new state.AMap.Polyline({
      path: path,
      strokeColor: color || '#1976d2',
      strokeWeight: weight || 6,
      strokeOpacity: opacity || 0.85,
      lineJoin: 'round',
      zIndex: zIndex || 10,
    });
    line.setMap(state.map);
    return line;
  }

  // 绘制所有路线折线（公交/步行/骑行；驾车单独用 renderDrivingRoutes）
  function drawAllRouteLines() {
    // 先清掉旧折线
    if (state.allRouteLines && state.allRouteLines.length) {
      state.allRouteLines.forEach(function (l) { try { l.setMap(null); } catch (_) {} });
    }
    state.allRouteLines = [];
    if (state.routeLine) { try { state.routeLine.setMap && state.routeLine.setMap(null); } catch (_) {} state.routeLine = null; }

    var routes = state.allRoutes;
    if (!routes || !routes.length) return;
    var mode = state.routeMode;
    var activeIdx = state.activeRouteIndex;

    // 驾车：交给 renderDrivingRoutes
    if (mode === 'drive') {
      renderDrivingRoutes();
      return;
    }

    // 步行/骑行：只画当前选中
    if (mode === 'walk' || mode === 'ride' || mode === 'bike') {
      if (routes[0]) {
        var line = drawDrivingPolyline(routes[0], '#1976d2', 6, 0.85, 10);
        if (line) state.routeLine = line;
      }
      return;
    }
  }

  // 驾车：3 条方案同时显示。选中=蓝色粗线，未选中=灰白细线
  function renderDrivingRoutes() {
    if (!state.map) return;
    if (state.grayLines && state.grayLines.length) {
      state.grayLines.forEach(function (l) { try { l.setMap(null); } catch (_) {} });
    }
    state.grayLines = [];
    if (state.allRouteLines && state.allRouteLines.length) {
      state.allRouteLines.forEach(function (l) { try { l.setMap(null); } catch (_) {} });
    }
    state.allRouteLines = [];
    if (state.drivingRoutes && state.drivingRoutes.length) {
      state.drivingRoutes.forEach(function (r) { try { if (r.setMap) r.setMap(null); } catch (_) {} });
    }
    state.drivingRoutes = [];

    var routes = state.allRoutes;
    if (!routes || !routes.length) return;
    var activeIdx = state.activeRouteIndex;

    routes.forEach(function (r, i) {
      state.drivingRoutes[i] = r;
      if (i === activeIdx) {
        r.setMap(state.map);
      } else {
        var line = drawDrivingPolyline(r, '#bdbdbd', 5, 0.7, 10);
        if (line) state.grayLines.push(line);
      }
    });
  }

  // 请求ID：用于防止旧请求回调覆盖新请求的结果
  var routeRequestId = 0;

  function planRoute(destLng, destLat, destName) {
    // 每次调用都递增请求ID，旧回调发现ID不匹配就忽略
    var myRequestId = ++routeRequestId;
    console.log('[planRoute] called, requestId:', myRequestId, 'mode:', state.routeMode, 'location:', state.location ? 'set' : 'null', 'dest:', destName);
    if (!state.location) {
      showToast('请先获取定位');
      return;
    }
    showLoading();
    clearRoute();

    var startLng = state.routeStartLng || state.location.lng;
    var startLat = state.routeStartLat || state.location.lat;
    var start = [startLng, startLat];
    var end = [destLng, destLat];

    addStartMarker(startLng, startLat);
    addDestMarker(destLng, destLat, destName);

    // 保留用户自定义的起点名（否则默认为"我的位置"）
    if (!state.routeStartName || state.routeStartName === '我的位置') {
      state.routeStartName = state.routeStartLng ? '自定义起点' : '我的位置';
    }
    state.routeEndName = destName;
    state.routeEndLng = destLng;
    state.routeEndLat = destLat;
    state.activeRouteIndex = 0;
    state.allRoutes = [];

    var mode = state.routeMode;
    var AMap = state.AMap;

    // 通用超时：15s 后无论结果如何都关闭 loading
    if (state.planRouteTimer) clearTimeout(state.planRouteTimer);
    var timedOut = false;
    state.planRouteTimer = setTimeout(function () {
      timedOut = true;
      hideLoading();
      showToast('路线规划超时，请重试');
    }, 15000);

    function onError(msg) {
      if (timedOut) return;
      clearTimeout(state.planRouteTimer);
      hideLoading();
      showToast(msg || '路线规划失败，请检查网络');
    }

    // 先把当前方案画到地图上（驾车多方案：全部画出，颜色区分选中/未选中）
    function onSuccess(routeData) {
      // 检查是否为过期请求（竞态条件防护）
      if (myRequestId !== routeRequestId) {
        console.log('[onSuccess] Ignoring stale request, myId:', myRequestId, 'currentId:', routeRequestId);
        return;
      }
      if (timedOut) return;
      clearTimeout(state.planRouteTimer);
      hideLoading();
      if (!routeData || !routeData.length) { onError('未找到路线'); return; }

      // 确保 state.routeMode 与规划时的 mode 一致
      state.routeMode = mode;
      console.log('[onSuccess] routeMode:', mode, 'data count:', routeData.length);

      state.allRoutes = routeData;
      state.activeRouteIndex = 0;
      try {
        drawAllRouteLines();
      } catch (e) { console.warn('drawAllRouteLines error:', e); }
      try {
        state.map.setFitView(null, false, [60, 60, 60, 80]);
      } catch (e) { console.warn('setFitView error:', e); }
      showRouteCards();
      saveRouteHistory(state.routeStartName + ' → ' + destName);
      $('routeInputEnd').value = destName;
      $('routeInputStart').value = state.routeStartName;
    }

    try {
      if (mode === 'drive') {
        // 驾车：3 种策略并行请求，每个独立 Driving 实例带 showTraffic（选中时显示路况彩色）
        var policies = [
          { policy: AMap.DrivingPolicy.LEAST_TIME, label: '时间短' },
          { policy: AMap.DrivingPolicy.LEAST_DISTANCE, label: '距离短' },
          { policy: AMap.DrivingPolicy.LEAST_FEE, label: '少收费' },
        ];
        var allResults = [null, null, null];
        var completed = 0;
        policies.forEach(function (p, idx) {
          var drv = new AMap.Driving({ map: null, policy: p.policy, showTraffic: true });
          state.routeInstances.push(drv);
          drv.search(start, end, function (status, result) {
            completed++;
            if (!timedOut && status === 'complete' && result && result.routes && result.routes.length) {
              var r = result.routes[0];
              r._policy = p.label;
              r._mode = 'drive';
              r._idx = idx;
              allResults[idx] = r;
            }
            if (completed === policies.length) {
              if (timedOut) return;
              var valid = allResults.filter(function (r) { return !!r; });
              if (valid.length) {
                onSuccess(valid);
              } else {
                onError('未找到驾车路线');
              }
            }
          });
        });
      } else if (mode === 'walk') {
        // 步行：Walking 搜索
        if (!state.walking) { onError('步行模块未加载'); return; }
        var wlk = new AMap.Walking({ map: state.map });
        state.routeInstances.push(wlk);
        wlk.search(start, end, function (status, result) {
          if (status === 'complete' && result && result.routes) {
            result.routes.forEach(function (r) { r._mode = 'walk'; });
            onSuccess(result.routes);
          } else {
            onError('未找到步行路线');
          }
        });
      } else if (mode === 'ride' || mode === 'bike') {
        // 骑行：尝试 AMap.Riding，否则用步行方案 + "骑行"标签
        if (AMap.Riding) {
          var rdg = new AMap.Riding({ map: state.map });
          state.routeInstances.push(rdg);
          rdg.search(start, end, function (status, result) {
            if (status === 'complete' && result && result.routes) {
              result.routes.forEach(function (r) { r._mode = 'ride'; });
              onSuccess(result.routes);
            } else {
              fallbackToWalk();
            }
          });
        } else {
          fallbackToWalk();
        }
        function fallbackToWalk() {
          if (!state.walking) { onError('骑行模块未加载'); return; }
          var wlk2 = new AMap.Walking({ map: state.map });
          state.routeInstances.push(wlk2);
          wlk2.search(start, end, function (status, result) {
            if (status === 'complete' && result && result.routes) {
              result.routes.forEach(function (r) { r._mode = 'ride'; });
              onSuccess(result.routes);
            } else {
              onError('未找到骑行路线');
            }
          });
        }
      } else if (mode === 'bus') {
        // 公交模式走单独规划逻辑
        hideLoading();
        planBusRouteInResult();
        return;
      } else {
        onError('未知出行方式');
      }
    } catch (e) {
      console.error(e);
      onError('路线规划异常');
    }
  }

  function showRouteCards() {
    console.log('[showRouteCards] mode:', state.routeMode, 'routes count:', state.allRoutes ? state.allRoutes.length : 0);
    $('routePageDefault').classList.add('hidden');
    $('routePageResult').classList.remove('hidden');

    var mode = state.routeMode;
    var routes = state.allRoutes;

    // 重置 UI 状态
    $('routeCards').classList.add('hidden');
    $('routeResultFooter').classList.add('hidden');
    $('routeModeTabs').classList.remove('hidden');

    // 显示方案卡片 + 底部按钮
    $('routeCards').classList.remove('hidden');
    $('routeResultFooter').classList.remove('hidden');

    if (!routes || !routes.length) {
      $('routeCards').innerHTML = '<div style="padding:20px;text-align:center;color:#9e9e9e;grid-column:1/-1;">暂无路线方案</div>';
      return;
    }

    // 步行/骑行：实际只有 1 条方案，包装成 1 张卡
    // 驾车：最多 3 张
    var showCount;
    var tagLabels = ['推荐', '备选 2', '备选 3'];
    if (mode === 'walk' || mode === 'ride' || mode === 'bike') {
      showCount = 1;
      tagLabels = ['推荐'];
    } else {
      showCount = Math.min(routes.length, 3);
    }

    var cardsHtml = '';
    for (var i = 0; i < showCount; i++) {
      var route = routes[i];
      var isActive = i === state.activeRouteIndex;
      var time = route.time || 0;
      var dist = route.distance || 0;
      var lights = route.traffic_lights || 0;
      var tagLabel = tagLabels[i] || ('方案 ' + (i + 1));
      if (mode === 'drive' && route._policy && i > 0) {
        tagLabel = route._policy + ' · 备选';
      }
      cardsHtml += '<div class="route-card' + (isActive ? ' active' : '') + '" data-index="' + i + '">' +
        '<div class="route-card-tag">' + tagLabel + '</div>' +
        '<div class="route-card-time">' + fmtTime(time) + '</div>' +
        '<div class="route-card-meta">' +
          '<span>' + fmtDist(dist) + '</span>' +
          (mode === 'drive' || mode === 'walk' || mode === 'ride' || mode === 'bike' ?
            '<span class="meta-dot"></span><span>' + lights + '</span>' : '') +
        '</div>' +
        '</div>';
    }
    $('routeCards').innerHTML = cardsHtml;
  }

  // ============ 公交方案卡片渲染（在 routeCards 区域）============
  function renderBusCards() {
    var container = $('routeCards');
    if (!state.busPlans || !state.busPlans.length) {
      container.innerHTML = '<div style="padding:40px 16px;text-align:center;color:#9e9e9e;grid-column:1/-1;">正在查询公交方案...</div>';
      return;
    }

    var now = new Date();
    var html = '<div style="display:flex;flex-direction:column;gap:10px;padding:0 16px 16px;width:100%;box-sizing:border-box;">';
    state.busPlans.forEach(function (plan, i) {
      var parsed = parseBusPlanSimple(plan);
      var isActive = i === (state.activeBusIndex || 0);
      var arrive = new Date(now.getTime() + parsed.time * 1000);
      var timeRange = pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ' - ' + pad2(arrive.getHours()) + ':' + pad2(arrive.getMinutes());

      // 紧凑卡片布局
      html += '<div class="bus-card' + (isActive ? ' active' : '') + '" data-bus-index="' + i + '" style="background:#fff;border-radius:12px;padding:14px 16px;box-shadow:0 1px 4px rgba(0,0,0,0.08);cursor:pointer;border:2px solid ' + (isActive ? '#1976d2' : 'transparent') + ';">';

      // 第一行：时间（左）+ 时间段（右）
      html += '<div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:8px;">';
      html += '<div style="font-size:20px;font-weight:700;color:#1976d2;">' + fmtTime(parsed.time) + '</div>';
      html += '<div style="font-size:13px;color:#757575;">' + timeRange + '</div>';
      html += '</div>';

      // 第二行：线路信息（步行 > 线路 > 步行）
      html += '<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-bottom:8px;">';
      parsed.segments.forEach(function (seg, j) {
        if (seg.type === 'walk') {
          html += '<span style="display:inline-flex;align-items:center;gap:3px;font-size:13px;color:#616161;">';
          html += '<svg viewBox="0 0 24 24" width="14" height="14" style="color:#9e9e9e;"><circle cx="12" cy="5" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8 L12 15 L9 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15 L15 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
          html += '<span>' + fmtDist(seg.distance) + '</span></span>';
        } else {
          var bgColor = seg.type === 'subway' ? '#e65100' : '#2e7d32';
          html += '<span style="display:inline-flex;align-items:center;padding:3px 8px;background:' + bgColor + ';border-radius:6px;font-size:12px;font-weight:600;color:#fff;">' + seg.name + '</span>';
        }
        if (j < parsed.segments.length - 1) {
          html += '<svg viewBox="0 0 24 24" width="14" height="14" style="color:#bdbdbd;flex-shrink:0;"><path d="M9 6 L15 12 L9 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        }
      });
      html += '</div>';

      // 第三行：距离信息
      html += '<div style="display:flex;align-items:center;gap:8px;font-size:12px;color:#9e9e9e;">';
      html += '<span>' + fmtDist(parsed.distance) + '</span>';
      html += '<span style="color:#e0e0e0;">·</span>';
      html += '<span>步行 ' + fmtDist(parsed.walkDist) + '</span>';
      if (parsed.cost) {
        html += '<span style="color:#e0e0e0;">·</span>';
        html += '<span>¥' + parsed.cost + '</span>';
      }
      html += '</div>';

      html += '</div>';
    });
    html += '</div>';
    container.innerHTML = html;

    // 绑定点击事件
    container.querySelectorAll('[data-bus-index]').forEach(function (el) {
      el.addEventListener('click', function () {
        var idx = parseInt(el.getAttribute('data-bus-index'), 10);
        selectBusPlan(idx);
      });
    });
  }

  function parseBusPlanSimple(plan) {
    var segments = [];
    var totalDist = 0;
    var walkDist = 0;

    (plan.segments || []).forEach(function (seg) {
      var mode = seg.transit_mode;
      if (mode === 'BUS' || mode === 'SUBWAY' || mode === 'METRO' || mode === 'METRO_RAIL') {
        var lineType = (mode === 'SUBWAY' || mode === 'METRO' || mode === 'METRO_RAIL') ? 'subway' : 'bus';
        
        var lineData = null;
        var onStation = '';
        var offStation = '';
        var stationCount = 0;
        
        if (seg.transit && seg.transit.lines && seg.transit.lines.length) {
          lineData = seg.transit.lines[0];
          onStation = seg.transit.on_station && seg.transit.on_station.name ? seg.transit.on_station.name : '';
          offStation = seg.transit.off_station && seg.transit.off_station.name ? seg.transit.off_station.name : '';
          stationCount = seg.transit.via_num || (seg.transit.via_stops ? seg.transit.via_stops.length : 0);
        } else if (seg.bus && seg.bus.buslines && seg.bus.buslines.length) {
          lineData = seg.bus.buslines[0];
          onStation = lineData.on_station && lineData.on_station.name ? lineData.on_station.name : '';
          offStation = lineData.off_station && lineData.off_station.name ? lineData.off_station.name : '';
          stationCount = lineData.via_num || (lineData.via_stops ? lineData.via_stops.length : 0);
        } else if (seg.railway && seg.railway.lines && seg.railway.lines.length) {
          lineData = seg.railway.lines[0];
          lineType = 'subway';
          onStation = lineData.on_station && lineData.on_station.name ? lineData.on_station.name : '';
          offStation = lineData.off_station && lineData.off_station.name ? lineData.off_station.name : '';
          stationCount = lineData.via_num || (lineData.via_stops ? lineData.via_stops.length : 0);
        }
        
        if (!lineData) lineData = {};
        
        var lineName = lineData.name || '';
        if (!lineName && lineData.line && lineData.line.name) {
          lineName = lineData.line.name;
        }
        
        var name = parseBusLineName(lineName, lineType);
        
        segments.push({
          type: lineType,
          name: name,
          distance: seg.distance || 0,
          time: seg.time || 0,
          on: onStation,
          off: offStation,
          stationCount: stationCount,
        });
        totalDist += seg.distance || 0;
      } else if (mode === 'WALK' || !mode) {
        var walk = seg.walking || seg.walk || {};
        var d = seg.distance || walk.distance || 0;
        var walkDest = walk.destination_name || '';
        segments.push({
          type: 'walk',
          distance: d,
          time: seg.time || 0,
          dest: walkDest,
        });
        walkDist += d;
        totalDist += d;
      }
    });

    return {
      time: plan.time || 0,
      distance: totalDist,
      walkDist: walkDist,
      cost: plan.cost || 0,
      segments: segments,
    };
  }

  function parseBusLineName(lineName, lineType) {
    if (!lineName) return lineType === 'subway' ? '地铁' : '公交';
    if (lineType === 'subway') {
      var match = lineName.match(/(\d+)(号|号线)?/);
      if (match) return match[1] + '号线';
      match = lineName.match(/地铁(.+)/);
      if (match) return match[1];
      return lineName;
    } else {
      var busMatch = lineName.match(/(\d+)(路)?/);
      if (busMatch) return busMatch[1] + '路';
      return lineName.replace(/\(.*\)/g, '').trim() || '公交';
    }
  }

  function selectBusPlan(index) {
    state.activeBusIndex = index;
    renderBusCards();
    drawBusRouteOnMap(index);
  }

  function drawBusRouteOnMap(index) {
    if (!state.busPlans || !state.busPlans[index]) return;
    // TODO: 绘制公交路线到地图
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function planBusRouteInResult() {
    if (!state.location) {
      $('routeCards').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#f44336;grid-column:1/-1;">请先定位</div>';
      return;
    }

    var endLng = state.routeEndLng || (state.destMarker ? state.destMarker.getPosition().lng : null);
    var endLat = state.routeEndLat || (state.destMarker ? state.destMarker.getPosition().lat : null);

    if (endLng == null || endLat == null) {
      // 用地理编码获取终点坐标
      if (state.geocoder) {
        $('routeCards').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#9e9e9e;grid-column:1/-1;">正在定位终点...</div>';
        state.geocoder.getLocation(state.routeEndName, function (status, result) {
          if (status === 'complete' && result.geocodes && result.geocodes.length) {
            var loc = result.geocodes[0].location;
            state.routeEndLng = loc.lng;
            state.routeEndLat = loc.lat;
            doBusPlan(state.location.lng, state.location.lat, loc.lng, loc.lat);
          } else {
            $('routeCards').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#f44336;grid-column:1/-1;">无法定位终点</div>';
          }
        });
      } else {
        $('routeCards').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#f44336;grid-column:1/-1;">地理编码未初始化</div>';
      }
      return;
    }

    doBusPlan(state.location.lng, state.location.lat, endLng, endLat);
  }

  function doBusPlan(startLng, startLat, endLng, endLat) {
    $('routeCards').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#9e9e9e;grid-column:1/-1;">正在查询公交方案...</div>';

    if (!state.transfer) {
      state.transfer = new state.AMap.Transfer({
        map: state.map,
        city: '济南',
        policy: state.AMap.TransferPolicy.LEAST_TIME,
      });
    }

    state.busPlans = [];
    state.activeBusIndex = 0;

    state.transfer.search([startLng, startLat], [endLng, endLat], function (status, result) {
      console.log('[doBusPlan] status:', status, 'result:', result);
      if (status === 'complete' && result && result.plans && result.plans.length) {
        state.busPlans = result.plans;
        renderBusCards();
      } else if (status === 'no_data') {
        $('routeCards').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#757575;grid-column:1/-1;">未找到公交路线<br/><span style="font-size:12px;color:#9e9e9e;">可尝试步行或驾车</span></div>';
      } else {
        $('routeCards').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#f44336;grid-column:1/-1;">公交规划失败<br/><span style="font-size:12px;color:#9e9e9e;">' + (result || status) + '</span></div>';
      }
    });
  }

  function selectRoute(index) {
    if (index === state.activeRouteIndex) return;
    state.activeRouteIndex = index;
    if (state.routeMode === 'drive') {
      renderDrivingRoutes();
    } else {
      // 重新绘制所有路线（颜色自动更新：选中=蓝色，未选中=灰色）
      drawAllRouteLines();
    }
    showRouteCards();
  }

  // ============ 路线页 ============
  function openRoutePage() {
    $('routePage').classList.remove('hidden');
    $('routePageDefault').classList.remove('hidden');
    $('routePageResult').classList.add('hidden');
    $('busRoutePage').classList.add('hidden');
    loadRouteHistory();
  }

  function closeRoutePage() {
    $('routePage').classList.add('hidden');
    // 关闭路线页时彻底清理地图上的路线渲染
    clearRoute();
  }

  function loadRouteHistory() {
    try {
      var h = JSON.parse(localStorage.getItem(ROUTE_HISTORY_KEY) || '[]');
      state.routeHistory = h;
      renderRouteHistory();
    } catch (_) {}
  }

  function renderRouteHistory() {
    var container = $('routeHistoryList');
    if (!state.routeHistory.length) {
      container.innerHTML = '<div class="route-history-empty">暂无历史记录</div>';
      return;
    }
    container.innerHTML = state.routeHistory.slice(0, 10).map(function (item) {
      var time = new Date(item.time);
      var timeStr = time.getMonth() + 1 + '月' + time.getDate() + '日';
      return '<div class="route-history-item" data-name="' + item.name + '">' +
        '<div class="route-history-icon"><svg viewBox="0 0 24 24" width="18" height="18"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7 L12 12 L15 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></div>' +
        '<div class="route-history-content"><div class="route-history-text">' + item.name + '</div><div class="route-history-time">' + timeStr + '</div></div>' +
        '<svg viewBox="0 0 24 24" width="16" height="16" style="color:#bdbdbd;flex-shrink:0;"><path d="M9 6 L15 12 L9 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
      '</div>';
    }).join('');
  }

  function saveRouteHistory(name) {
    var list = state.routeHistory.filter(function (x) { return x.name !== name; });
    list.unshift({ name: name, time: Date.now() });
    state.routeHistory = list.slice(0, 20);
    try { localStorage.setItem(ROUTE_HISTORY_KEY, JSON.stringify(state.routeHistory)); } catch (_) {}
  }

  // ============ 搜索弹窗 ============
  function openSearch() {
    $('searchModal').classList.remove('hidden');
    $('searchInput').value = '';
    $('suggestionsList').classList.add('hidden');
    $('searchDefaultBody').classList.remove('hidden');
    $('btnClearSearch').classList.add('hidden');
    $('searchInput').focus();
    loadHistory();
  }

  function closeSearch() {
    $('searchModal').classList.add('hidden');
    $('suggestionsList').classList.add('hidden');
    $('searchDefaultBody').classList.remove('hidden');
  }

  function loadHistory() {
    try {
      var h = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]');
      state.searchHistory = h;
      renderHistory();
    } catch (_) {}
  }

  function renderHistory() {
    var container = $('historyTags');
    if (!state.searchHistory.length) {
      container.innerHTML = '<span class="tag" style="opacity:0.5">暂无搜索记录</span>';
      return;
    }
    container.innerHTML = state.searchHistory.slice(0, 10).map(function (kw) {
      return '<span class="tag">' + kw + '</span>';
    }).join('');
  }

  function saveSearchHistory(kw) {
    var list = state.searchHistory.filter(function (x) { return x !== kw; });
    list.unshift(kw);
    state.searchHistory = list.slice(0, 20);
    try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(state.searchHistory)); } catch (_) {}
  }

  // ============ Tab 切换 ============
  function switchTab(tab) {
    if (state.currentTab === tab) return;
    state.currentTab = tab;
    document.querySelectorAll('.nav-item').forEach(function (item) {
      item.classList.toggle('active', item.dataset.tab === tab);
    });

    if (tab === 'explore') {
      $('minePage').classList.add('hidden');
      $('routePage').classList.add('hidden');
      $('searchBar').classList.remove('hidden');
      document.querySelector('.right-btns').classList.remove('hidden');
      $('weatherCard').classList.remove('hidden');
      $('btnLayer').classList.remove('hidden');
      $('poiCard').classList.add('hidden');
      clearRoute();
    } else if (tab === 'route') {
      $('minePage').classList.add('hidden');
      $('searchBar').classList.add('hidden');
      document.querySelector('.right-btns').classList.add('hidden');
      $('weatherCard').classList.add('hidden');
      $('btnLayer').classList.add('hidden');
      $('poiCard').classList.add('hidden');
      clearRoute();
      openRoutePage();
    } else if (tab === 'mine') {
      $('searchBar').classList.add('hidden');
      $('routePage').classList.add('hidden');
      document.querySelector('.right-btns').classList.add('hidden');
      $('weatherCard').classList.add('hidden');
      $('btnLayer').classList.add('hidden');
      $('poiCard').classList.add('hidden');
      clearRoute();
      $('minePage').classList.remove('hidden');
      renderSettings();
    }
  }

  // ============ 选点弹窗（用于起点 / 家 / 公司） ============
  function openPickModal(forKey, title) {
    state.pickFor = forKey;
    state.pickCallback = null;
    $('pickInput').value = '';
    $('pickSuggestions').innerHTML = '';
    $('pickSuggestions').classList.add('hidden');
    $('btnClearPick').classList.add('hidden');
    $('pickModal').classList.remove('hidden');
    setTimeout(function () { $('pickInput').focus(); }, 100);
  }

  function closePickModal() {
    $('pickModal').classList.add('hidden');
    state.pickFor = null;
    state.pickCallback = null;
  }

  function handlePickPoi(lng, lat, name, addr) {
    var forKey = state.pickFor;
    if (forKey === 'start') {
      state.routeStartLng = lng;
      state.routeStartLat = lat;
      state.routeStartName = name;
      $('routeInputStart').value = name;
      $('routeInputEnd').value = '';
      $('routeInputEnd').placeholder = '选择终点';
      state.routeEndName = '';
      $('routePageResult').classList.add('hidden');
      $('routePageDefault').classList.remove('hidden');
      $('busRoutePage').classList.add('hidden');
      clearRoute();
      closePickModal();
      showToast('已设置起点为：' + name);
    } else if (forKey === 'fav-home' || forKey === 'fav-company') {
      var key = forKey === 'fav-home' ? 'home' : 'company';
      state.favorites[key] = { name: name, addr: addr, lng: lng, lat: lat };
      saveSettings();
      renderSettings();
      closePickModal();
      showToast('已设置' + (key === 'home' ? '家' : '公司') + '：' + name);
    } else {
      closePickModal();
    }
  }

  function doPickSuggest(keyword) {
    if (!state.autoComplete) return;
    state.autoComplete.search(keyword, function (status, result) {
      var tips = (status === 'complete' && result.tips) ? result.tips : [];
      tips = tips.filter(function (t) { return t.location && t.name; });
      var container = $('pickSuggestions');
      if (!tips.length) {
        container.innerHTML = '<div class="suggestion-item" style="color:#9e9e9e;justify-content:center;">暂无搜索结果</div>';
        container.classList.remove('hidden');
        return;
      }
      container.innerHTML = tips.slice(0, 15).map(function (t) {
        var dist = t.distance ? fmtDist(t.distance) : '';
        return '<div class="suggestion-item" data-name="' + t.name + '" data-lng="' + t.location.lng + '" data-lat="' + t.location.lat + '" data-addr="' + (t.address || '') + '">' +
          '<div class="suggestion-icon"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="' + (t.tipType === 1 ? '#ff5252' : '#1976d2') + '"/><circle cx="12" cy="9" r="2.5" fill="#fff"/></svg></div>' +
          '<div class="suggestion-content"><div class="suggestion-name">' + t.name + '</div><div class="suggestion-addr">' + (t.district || '') + ' ' + (t.address || '') + '</div></div>' +
          (dist ? '<div class="suggestion-dist">' + dist + '</div>' : '') +
        '</div>';
      }).join('');
      container.classList.remove('hidden');
    });
  }

  // ============ 设置页 ============
  function renderSettings() {
    $('setFavHome').textContent = state.favorites.home ? state.favorites.home.name : '未设置';
    $('setFavCompany').textContent = state.favorites.company ? state.favorites.company.name : '未设置';
    var modeLabel = { drive: '驾车', bus: '公交', walk: '步行' }[state.defaultMode] || '驾车';
    $('setDefaultMode').textContent = modeLabel;
    var themeLabel = (MAP_THEMES[state.mapTheme] || MAP_THEMES.normal).name;
    $('setMapTheme').textContent = themeLabel;
    $('setDarkMode').textContent = state.darkMode ? '开启' : '关闭';
    var toggle = $('darkModeToggle');
    if (toggle) toggle.classList.toggle('active', state.darkMode);
    $('setSearchCount').textContent = '共 ' + state.searchHistory.length + ' 条';
    $('setRouteCount').textContent = '共 ' + state.routeHistory.length + ' 条';
    $('setCacheSize').textContent = formatCacheSize(getCacheSize());

    // 同步路线页常用地址显示
    var favGrid = $('routeFavGrid');
    if (favGrid) {
      var html = '';
      ['home', 'company'].forEach(function (key) {
        var label = key === 'home' ? '家' : '公司';
        var iconCls = key;
        var svg = key === 'home'
          ? '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M12 3 L2 12 L5 12 L5 21 L10 21 L10 15 L14 15 L14 21 L19 21 L19 12 L22 12 Z" fill="currentColor"/></svg>'
          : '<svg viewBox="0 0 24 24" width="20" height="20"><rect x="3" y="7" width="18" height="14" rx="1" fill="currentColor"/><path d="M8 7 L8 4 L16 4 L16 7" fill="none" stroke="currentColor" stroke-width="2"/><rect x="9" y="11" width="2" height="2" fill="#fff"/><rect x="13" y="11" width="2" height="2" fill="#fff"/><rect x="9" y="15" width="2" height="2" fill="#fff"/><rect x="13" y="15" width="2" height="2" fill="#fff"/></svg>';
        var fav = state.favorites[key];
        var subText = fav ? fav.name : '未设置';
        html += '<div class="route-fav-cell" data-name="' + label + '">' +
          '<div class="route-fav-icon ' + iconCls + '">' + svg + '</div>' +
          '<div class="route-fav-cell-text"><div class="route-fav-name">' + label + '</div><div class="route-fav-sub">' + subText + '</div></div>' +
        '</div>';
      });
      favGrid.innerHTML = html;
    }
  }

  function getCacheSize() {
    var total = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(CACHE_PREFIX) === 0) {
          var v = localStorage.getItem(k) || '';
          total += k.length + v.length;
        }
      }
    } catch (_) {}
    return total * 2; // UTF-16
  }

  function formatCacheSize(bytes) {
    if (!bytes) return '0 KB';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function clearAllCache() {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(CACHE_PREFIX) === 0) keys.push(k);
      }
      keys.forEach(function (k) { localStorage.removeItem(k); });
    } catch (_) {}
  }

  function pickMode() {
    var order = [
      { key: 'drive', label: '驾车' },
      { key: 'bus', label: '公交' },
      { key: 'walk', label: '步行' },
    ];
    var labels = order.map(function (o) { return o.label; }).join(' / ');
    var next = order[(order.findIndex(function (o) { return o.key === state.defaultMode; }) + 1) % order.length];
    if (window.confirm('默认出行方式：' + labels + '\n\n当前：' + order.find(function (o) { return o.key === state.defaultMode; }).label + '\n点击确定切换为：' + next.label)) {
      state.defaultMode = next.key;
      state.routeMode = next.key;
      saveSettings();
      renderSettings();
      syncRouteModeTabs();
      showToast('已切换为：' + next.label);
    }
  }

  function pickTheme() {
    var keys = Object.keys(MAP_THEMES);
    var cur = state.mapTheme;
    var next = keys[(keys.indexOf(cur) + 1) % keys.length];
    if (window.confirm('地图主题：' + keys.map(function (k) { return MAP_THEMES[k].name; }).join(' / ') + '\n\n点击确定切换为：' + MAP_THEMES[next].name)) {
      state.mapTheme = next;
      saveSettings();
      applyMapTheme();
      renderSettings();
      showToast('已切换为：' + MAP_THEMES[next].name);
    }
  }

  function syncRouteModeTabs() {
    document.querySelectorAll('.route-mode-tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.mode === state.routeMode);
    });
  }

  // ============ 导航模式（开始导航后弹出面板）============
  function enterNavigation() {
    // 关闭所有上层组件
    document.body.classList.add('nav-open');
    // 同步面板起终点
    if ($('navSumStart')) $('navSumStart').textContent = state.routeStartName || '我的位置';
    if ($('navSumEnd')) $('navSumEnd').textContent = state.routeEndName || '终点';
    // 同步模式
    syncNavModes();
    // 渲染方案
    renderNavCards();
    // 显示面板
    $('navPanel').classList.remove('hidden');
    // 调整地图尺寸
    setTimeout(function () {
      if (state.map) state.map.resize();
    }, 100);
    showToast('已开启导航视图');
  }

  function exitNavigation() {
    document.body.classList.remove('nav-open');
    $('navPanel').classList.add('hidden');
    clearRoute();
    setTimeout(function () {
      if (state.map) state.map.resize();
    }, 100);
  }

  function renderNavCards() {
    var routes = state.allRoutes;
    var mode = state.routeMode;
    if (!routes || !routes.length) {
      $('navCards').innerHTML = '<div style="padding:20px;text-align:center;color:#9e9e9e;grid-column:1/-1;">暂无方案</div>';
      return;
    }
    var showCount = Math.min(3, routes.length);
    var tagLabels = ['时间短', '备选 2', '备选 3'];
    var html = '';
    for (var i = 0; i < showCount; i++) {
      var r = routes[i];
      var isActive = i === state.activeRouteIndex;
      var tag = tagLabels[i] || ('方案 ' + (i + 1));
      html += '<div class="nav-card' + (isActive ? ' active' : '') + '" data-index="' + i + '">' +
        '<div class="nav-card-tag">' + tag + '</div>' +
        '<div class="nav-card-time">' + fmtTime(r.time || 0) + '</div>' +
        '<div class="nav-card-meta">' +
          '<span>' + fmtDist(r.distance || 0) + '</span>' +
          (mode !== 'bus' ? '<span class="meta-dot"></span><span>' + (r.traffic_lights || 0) + '</span>' : '') +
        '</div>' +
        '</div>';
    }
    $('navCards').innerHTML = html;
  }

  function syncNavModes() {
    document.querySelectorAll('.nav-mode').forEach(function (t) {
      t.classList.toggle('active', t.dataset.mode === state.routeMode);
    });
  }

  function selectNavRoute(index) {
    if (index === state.activeRouteIndex) return;
    state.activeRouteIndex = index;
    if (state.routeMode === 'drive') {
      renderDrivingRoutes();
    } else {
      // 重新绘制所有路线（颜色自动更新：选中=蓝色，未选中=灰色）
      drawAllRouteLines();
    }
    renderNavCards();
  }

  // ============ 事件绑定 ============
  function bindEvents() {
    document.querySelectorAll('.nav-item').forEach(function (item) {
      item.addEventListener('click', function () { switchTab(item.dataset.tab); });
    });

    $('searchBar').addEventListener('click', openSearch);
    $('btnCancelSearch').addEventListener('click', closeSearch);

    $('searchInput').addEventListener('input', function (e) {
      var val = e.target.value.trim();
      $('btnClearSearch').classList.toggle('hidden', !val);
      if (val) {
        $('suggestionsList').classList.remove('hidden');
        $('searchDefaultBody').classList.add('hidden');
        clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(function () { doSearchSuggest(val); }, 300);
      } else {
        $('suggestionsList').classList.add('hidden');
        $('searchDefaultBody').classList.remove('hidden');
      }
    });

    $('btnClearSearch').addEventListener('click', function () {
      $('searchInput').value = '';
      $('btnClearSearch').classList.add('hidden');
      $('suggestionsList').classList.add('hidden');
      $('searchDefaultBody').classList.remove('hidden');
      $('searchInput').focus();
    });

    $('searchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        var val = e.target.value.trim();
        if (val) { searchAndShowPoi(val); }
      }
    });

    // 搜索建议点击 → 关闭搜索弹窗 → 选点（由上层决定）
    $('suggestionsList').addEventListener('click', function (e) {
      var item = e.target.closest('.suggestion-item');
      if (!item) return;
      var name = item.dataset.name;
      var lng = parseFloat(item.dataset.lng);
      var lat = parseFloat(item.dataset.lat);
      var addr = item.dataset.addr || '';
      if (name && !isNaN(lng) && !isNaN(lat)) {
        saveSearchHistory(name);
        closeSearch();
        // 根据当前所在页面，决定如何处理选点
        if (state.currentTab === 'route') {
          $('routeInputEnd').value = name;
          planRoute(lng, lat, name);
        } else {
          showPoiCard(lng, lat, name, addr);
        }
      }
    });

    // 历史搜索 → 选点
    $('historyTags').addEventListener('click', function (e) {
      var tag = e.target.closest('.tag');
      if (!tag) return;
      var kw = tag.textContent;
      if (kw === '暂无搜索记录') return;
      searchAndShowPoi(kw);
    });

    // 热门地点 → 选点
    $('hotList').addEventListener('click', function (e) {
      var item = e.target.closest('.hot-item');
      if (!item) return;
      var name = item.dataset.name;
      if (name) { searchAndShowPoi(name); }
    });

    // POI 卡片 - 关闭
    $('btnPoiClose').addEventListener('click', function () {
      closePoiCard();
    });

    // POI 卡片 - 收藏
    $('btnPoiCollect').addEventListener('click', function () {
      showToast('已收藏');
    });

    // POI 卡片 - 分享
    $('btnPoiShare').addEventListener('click', function () {
      showToast('分享功能（预留接口）');
    });

    // POI 卡片 - 去这里 → 直接规划路线
    $('btnPoiGo').addEventListener('click', function () {
      if (!state.poiDest) return;
      var dest = state.poiDest;
      closePoiCard();
      clearRoute();
      // 切换到路线页
      $('routePage').classList.remove('hidden');
      switchTab('route');
      setTimeout(function () {
        planRoute(dest.lng, dest.lat, dest.name);
      }, 100);
    });

    // 路线页 - 终点输入框点击
    $('routeInputEnd').addEventListener('click', function () {
      openSearch();
    });

    // 路线页 - 起点输入框点击 → 选点弹窗
    $('routeInputStart').addEventListener('click', function () {
      openPickModal('start');
    });

    // 选点弹窗 - 返回
    $('btnPickBack').addEventListener('click', closePickModal);

    // 选点弹窗 - 输入
    $('pickInput').addEventListener('input', function (e) {
      var val = e.target.value.trim();
      $('btnClearPick').classList.toggle('hidden', !val);
      if (val) {
        $('pickSuggestions').classList.remove('hidden');
        clearTimeout(state.pickTimer);
        state.pickTimer = setTimeout(function () { doPickSuggest(val); }, 300);
      } else {
        $('pickSuggestions').classList.add('hidden');
      }
    });

    $('btnClearPick').addEventListener('click', function () {
      $('pickInput').value = '';
      $('btnClearPick').classList.add('hidden');
      $('pickSuggestions').classList.add('hidden');
      $('pickInput').focus();
    });

    $('pickInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        var val = e.target.value.trim();
        if (val && state.placeSearch) {
          state.placeSearch.search(val, function (status, result) {
            if (status === 'complete' && result.poiList && result.poiList.pois && result.poiList.pois.length) {
              var p = result.poiList.pois[0];
              handlePickPoi(p.location.lng, p.location.lat, p.name, p.address || '');
            } else {
              showToast('未找到该地点');
            }
          });
        }
      }
    });

    // 选点弹窗 - 建议列表点击
    $('pickSuggestions').addEventListener('click', function (e) {
      var item = e.target.closest('.suggestion-item');
      if (!item) return;
      var name = item.dataset.name;
      var lng = parseFloat(item.dataset.lng);
      var lat = parseFloat(item.dataset.lat);
      var addr = item.dataset.addr || '';
      if (name && !isNaN(lng) && !isNaN(lat)) {
        handlePickPoi(lng, lat, name, addr);
      }
    });

    // 路线页 - 交换起终点
    $('btnSwapRouteBig').addEventListener('click', function () {
      var endVal = $('routeInputEnd').value;
      var startVal = $('routeInputStart').value;
      var endLng = state.destMarker ? state.destMarker.getPosition().lng : null;
      var endLat = state.destMarker ? state.destMarker.getPosition().lat : null;
      var startLng = state.routeStartLng;
      var startLat = state.routeStartLat;

      // 简单交换名字（仅当终点已设置时）
      if (endVal && startLng) {
        state.routeStartName = endVal;
        state.routeStartLng = endLng;
        state.routeStartLat = endLat;
        state.routeEndName = startVal;
        $('routeInputStart').value = endVal;
        $('routeInputEnd').value = startVal;
        showToast('起终点已交换');
        // 如果已有方案，重新规划
        if (state.location) {
          $('routePageResult').classList.add('hidden');
          $('routePageDefault').classList.remove('hidden');
          $('busRoutePage').classList.add('hidden');
          clearRoute();
        }
      } else {
        showToast('请先设置起终点');
      }
    });

    // 路线页 - 常用地址（点击规划 / 提示设置）
    $('routeFavGrid').addEventListener('click', function (e) {
      var cell = e.target.closest('.route-fav-cell');
      if (!cell) return;
      var name = cell.dataset.name;
      var key = name === '家' ? 'home' : 'company';
      var fav = state.favorites[key];
      if (!fav) {
        if (window.confirm('尚未设置' + name + '的地址，是否前往设置？')) {
          switchTab('mine');
          setTimeout(function () { openPickModal('fav-' + key); }, 100);
        }
        return;
      }
      // 已设置 → 设置为终点并规划
      if (!state.location) {
        showToast('请先获取定位');
        return;
      }
      $('routeInputEnd').value = fav.name;
      $('routePageResult').classList.add('hidden');
      $('routePageDefault').classList.add('hidden');
      $('busRoutePage').classList.add('hidden');
      // 默认从"我的位置"规划到家/公司
      state.routeStartLng = null;
      state.routeStartLat = null;
      $('routeInputStart').value = '我的位置';
      planRoute(fav.lng, fav.lat, fav.name);
    });

    // 路线页 - 历史记录点击
    $('routeHistoryList').addEventListener('click', function (e) {
      var item = e.target.closest('.route-history-item');
      if (!item) return;
      var name = item.dataset.name;
      if (name) { searchAndShowPoi(name.split(' → ').pop()); }
    });

    // 路线页 - 模式切换（路线页顶部的模式 tabs 已删除，仅保留导航面板内的模式切换）

    // 路线页 - 方案卡片
    $('routeCards').addEventListener('click', function (e) {
      var card = e.target.closest('.route-card');
      if (!card) return;
      var index = parseInt(card.dataset.index, 10);
      if (!isNaN(index)) selectRoute(index);
    });

    // 路线页 - 默认页"开始规划路线"按钮
    $('btnPlanRoute').addEventListener('click', function () {
      var endVal = $('routeInputEnd').value;
      if (!endVal) {
        showToast('请先选择终点');
        openSearch();
        return;
      }
      if (!state.location) {
        showToast('请先获取定位');
        return;
      }
      // 终点经纬度
      var endLng = null, endLat = null;
      if (state.destMarker) {
        var p = state.destMarker.getPosition();
        endLng = p.lng; endLat = p.lat;
      } else if (state.routeEndName && state.allRoutes.length) {
        // 兜底：使用上一次的目的地（不理想但能继续）
      }
      if (endLng == null || endLat == null) {
        // 通过名称反查
        if (state.geocoder) {
          showLoading();
          state.geocoder.getLocation(state.routeEndName, function (status, result) {
            hideLoading();
            if (status === 'complete' && result.geocodes && result.geocodes.length) {
              var loc = result.geocodes[0].location;
              planRoute(loc.lng, loc.lat, state.routeEndName);
            } else {
              showToast('请重新选点');
            }
          });
        } else {
          showToast('请重新选点');
        }
        return;
      }
      planRoute(endLng, endLat, endVal);
    });

    // 结果页 - 模式切换 tabs
    $('routeModeTabs').addEventListener('click', function (e) {
      var t = e.target.closest('.route-mode-tab');
      if (!t) return;
      var mode = t.dataset.mode;
      if (state.routeMode === mode) return;

      console.log('[ModeSwitch] Switching to mode:', mode);

      state.routeMode = mode;
      state.activeRouteIndex = 0;

      // 同步 tabs 状态
      document.querySelectorAll('#routeModeTabs .route-mode-tab').forEach(function (tab) {
        tab.classList.toggle('active', tab.dataset.mode === mode);
      });
      syncNavModes();

      var endName = state.routeEndName || $('routeInputEnd').value;
      if (!endName || !state.location) {
        showToast('请先选择终点');
        return;
      }
      if (!state.routeEndName) state.routeEndName = endName;

      // 公交模式：打开公交独立页面
      if (mode === 'bus') {
        if (window.BusRoute && window.BusRoute.openBusPage) {
          window.BusRoute.openBusPage();
        }
        return;
      }

      var endLng = state.destMarker ? state.destMarker.getPosition().lng : null;
      var endLat = state.destMarker ? state.destMarker.getPosition().lat : null;

      // 切换到驾车/步行/骑行：隐藏公交页，显示结果页
      if (window.BusRoute && window.BusRoute.closeBusPage) {
        window.BusRoute.closeBusPage();
      }
      $('routePageResult').classList.remove('hidden');

      if (endLng != null && endLat != null) {
        planRoute(endLng, endLat, state.routeEndName);
      }
    });

    // 开始导航 - 结果页
    $('btnStartNav').addEventListener('click', function () {
      if (!state.allRoutes || !state.allRoutes.length) {
        showToast('请先规划路线');
        return;
      }
      if (state.routeMode === 'bus') {
        showToast('公交导航暂不支持，请查看方案详情');
        return;
      }
      // 其他模式：弹导航面板
      $('routePage').classList.add('hidden');
      enterNavigation();
    });

    // 导航面板 - 关闭
    $('btnNavClose').addEventListener('click', function () {
      exitNavigation();
    });

    // 导航面板 - 真正开始导航（路线引导）
    $('btnNavGo').addEventListener('click', function () {
      showToast('已开启全程导航（路线引导）', 2000);
    });

    // 导航面板 - 方案切换
    $('navCards').addEventListener('click', function (e) {
      var card = e.target.closest('.nav-card');
      if (!card) return;
      var i = parseInt(card.dataset.index, 10);
      if (!isNaN(i)) selectNavRoute(i);
    });

    // 导航面板 - 模式切换
    $('navModes').addEventListener('click', function (e) {
      var t = e.target.closest('.nav-mode');
      if (!t) return;
      var mode = t.dataset.mode;
      if (state.routeMode === mode) return;
      state.routeMode = mode;
      state.activeRouteIndex = 0;
      syncNavModes();
      syncRouteModeTabs();

      // 公交模式：关闭导航面板，打开公交独立页面（不清除路线数据）
      if (mode === 'bus') {
        document.body.classList.remove('nav-open');
        $('navPanel').classList.add('hidden');
        $('routePage').classList.remove('hidden');
        if (window.BusRoute && window.BusRoute.openBusPage) {
          window.BusRoute.openBusPage();
        }
        setTimeout(function () { if (state.map) state.map.resize(); }, 100);
        return;
      }

      // 其他模式：退出导航面板，重新规划路线
      exitNavigation();
      $('routePage').classList.remove('hidden');
      if (state.routeEndName && state.location) {
        var endLng = state.destMarker ? state.destMarker.getPosition().lng : null;
        var endLat = state.destMarker ? state.destMarker.getPosition().lat : null;
        if (endLng != null && endLat != null) {
          planRoute(endLng, endLat, state.routeEndName);
        }
      }
    });

    // 定位按钮
    $('btnLocate').addEventListener('click', function () {
      if (state.location) {
        // 已有定位 → 平滑居中并刷新
        state.map.setCenter([state.location.lng, state.location.lat]);
        state.map.setZoom(16);
        setMyLocationMarker(state.location.lng, state.location.lat, state.location.accuracy || 0);
        showToast('已定位到当前位置');
      } else {
        // 没有定位 → 启动定位
        showLoading();
        startLocation();
        // 1.5s 后关闭 loading
        setTimeout(function () { hideLoading(); }, 2000);
      }
    });

    $('btnLayer').addEventListener('click', function () { showToast('图层设置（预留接口）'); });
    $('btnFeedback').addEventListener('click', function () { showToast('反馈功能（预留接口）'); });
    $('weatherCard').addEventListener('click', function () { showToast('天气详情（预留接口）'); });

    // 设置页 - 返回键
    $('btnMineBack').addEventListener('click', function () {
      switchTab('explore');
    });

    // 设置页 - 各功能项
    $('minePage').addEventListener('click', function (e) {
      var item = e.target.closest('.settings-item');
      if (!item) return;
      var action = item.dataset.action;
      if (action === 'set-fav') {
        openPickModal('fav-' + (item.dataset.name === '家' ? 'home' : 'company'));
      } else if (action === 'set-mode') {
        pickMode();
      } else if (action === 'set-theme') {
        pickTheme();
      } else if (action === 'toggle-dark') {
        toggleDarkMode();
      } else if (action === 'clear-search') {
        if (window.confirm('确定清除所有搜索历史？')) {
          state.searchHistory = [];
          try { localStorage.removeItem(SEARCH_HISTORY_KEY); } catch (_) {}
          renderSettings();
          showToast('已清除搜索历史');
        }
      } else if (action === 'clear-route') {
        if (window.confirm('确定清除所有路线历史？')) {
          state.routeHistory = [];
          try { localStorage.removeItem(ROUTE_HISTORY_KEY); } catch (_) {}
          renderRouteHistory();
          renderSettings();
          showToast('已清除路线历史');
        }
      } else if (action === 'clear-cache') {
        if (window.confirm('确定清除地图缓存？清除后需要重新联网加载瓦片。')) {
          clearAllCache();
          renderSettings();
          showToast('已清除地图缓存');
        }
      } else if (action === 'about') {
        showToast('清水地图 v1.0.0 · 基于高德 JSAPI 2.0', 2500);
      }
    });
  }

  // 搜索 POI → 展示 POI 卡片 或 直接规划
  function searchAndShowPoi(keyword) {
    if (!state.placeSearch) return;
    showLoading();
    state.placeSearch.search(keyword, function (status, result) {
      hideLoading();
      if (status === 'complete' && result.poiList && result.poiList.pois && result.poiList.pois.length) {
        var poi = result.poiList.pois[0];
        saveSearchHistory(keyword);
        closeSearch();
        if (state.currentTab === 'route') {
          $('routeInputEnd').value = poi.name;
          planRoute(poi.location.lng, poi.location.lat, poi.name);
        } else {
          showPoiCard(poi.location.lng, poi.location.lat, poi.name, poi.address || '');
        }
      } else {
        showToast('未找到该地点，请重试');
      }
    });
  }

  // 暴露状态与配置给公交独立模块
  window.appState = state;
  window.appConfig = CONFIG;

  window.QSMap = {
    getMap: function () { return state.map; },
    getLocation: function () { return state.location; },
    switchTab: switchTab,
    openSearch: openSearch,
    closeSearch: closeSearch,
    planRoute: planRoute,
    clearRoute: clearRoute,
    showPoiCard: showPoiCard,
    closePoiCard: closePoiCard,
    openRoutePage: openRoutePage,
    closeRoutePage: closeRoutePage,
  };

  function boot() {
    try {
      loadSettings();
      loadHistory();
      loadRouteHistory();
      interceptLinks();
      patchImage();
      patchFetch();
      bindEvents();
      syncRouteModeTabs();
      $('routeInputStart').value = '我的位置';
      $('routeInputStart').classList.add('editable');
      renderSettings();
      loadAMap().then(function (AMap) {
        initMap(AMap);
        initGeolocation();
        startLocation();
      }).catch(function (e) {
        console.error(e);
        showToast('地图加载失败: ' + e.message, 4000);
      });
    } catch (e) {
      console.error(e);
      showToast('初始化失败: ' + e.message, 4000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
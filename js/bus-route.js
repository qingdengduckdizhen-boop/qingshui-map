(function () {
  'use strict';

  var state = window.appState;
  var CONFIG = window.appConfig;
  var $ = function (id) { return document.getElementById(id); };

  var busState = {
    plans: [],
    activeIndex: 0,
    detailExpanded: false,
    polylines: [],
    startMarker: null,
    endMarker: null,
    requestId: 0,
  };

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

  function fmtDuration(min) {
    if (min == null || isNaN(min)) return '-- 分钟';
    if (min < 60) return Math.ceil(min) + ' 分钟';
    var h = Math.floor(min / 60);
    var m = Math.ceil(min % 60);
    return h + ' 小时 ' + m + ' 分钟';
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function formatTime(date) {
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  // ============ 公交页面显隐 ============
  function openBusPage() {
    $('routePageDefault').classList.add('hidden');
    $('routePageResult').classList.add('hidden');
    $('busRoutePage').classList.remove('hidden');

    syncBusModeTabs();
    updateEndpointNames();

    if (!state || !state.location) {
      showEmpty('正在获取位置，请稍后再试');
      return;
    }

    var endName = state.routeEndName || $('routeInputEnd').value;
    if (!endName) {
      showEmpty('请先选择终点');
      return;
    }
    if (!state.routeEndName) state.routeEndName = endName;

    var startLng = state.routeStartLng || state.location.lng;
    var startLat = state.routeStartLat || state.location.lat;

    // 优先使用已保存的终点坐标
    var endLng = state.routeEndLng || (state.destMarker ? state.destMarker.getPosition().lng : null);
    var endLat = state.routeEndLat || (state.destMarker ? state.destMarker.getPosition().lat : null);

    if (endLng != null && endLat != null) {
      planBusRoute([startLng, startLat], [endLng, endLat], state.routeEndName);
      return;
    }

    // 没有坐标，用地理编码获取
    if (state.geocoder) {
      showEmpty('正在定位终点...');
      state.geocoder.getLocation(state.routeEndName, function (status, result) {
        if (status === 'complete' && result.geocodes && result.geocodes.length) {
          var loc = result.geocodes[0].location;
          state.routeEndLng = loc.lng;
          state.routeEndLat = loc.lat;
          planBusRoute([startLng, startLat], [loc.lng, loc.lat], state.routeEndName);
        } else {
          showEmpty('无法定位终点，请重新选择');
        }
      });
    } else {
      showEmpty('无法定位终点，请重新选择');
    }
  }

  function closeBusPage() {
    $('busRoutePage').classList.add('hidden');
    hideDetail();
    clearBusMap();
  }

  function showEmpty(msg) {
    $('busListBody').innerHTML = '<div style="padding:40px 16px;text-align:center;color:#9e9e9e;font-size:14px;">' + escapeHtml(msg) + '</div>';
  }

  function updateEndpointNames() {
    $('busStartName').textContent = state.routeStartName || '我的位置';
    $('busEndName').textContent = state.routeEndName || '终点';
  }

  function syncBusModeTabs() {
    document.querySelectorAll('#busModeTabs .bus-mode-tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.mode === 'bus');
    });
  }

  // ============ Loading/Toast（优先复用 app.js 的） ============
  function showLoading(msg) {
    var el = $('loading');
    if (!el) return;
    if (msg) {
      var span = el.querySelector('span');
      if (span) span.textContent = msg;
    }
    el.classList.remove('hidden');
  }

  function hideLoading() {
    var el = $('loading');
    if (el) el.classList.add('hidden');
  }

  function showToast(msg) {
    if (window.QSMap && window.QSMap.switchTab) {
      // 触发 app.js 的 showToast 不可直接访问，降级用 alert/empty
    }
    // 使用页面内简单提示
    var t = $('toast');
    if (t) {
      t.textContent = msg;
      t.classList.remove('hidden');
      clearTimeout(t._tid);
      t._tid = setTimeout(function () { t.classList.add('hidden'); }, 2000);
    }
  }

  // ============ 路线规划 ============
  function planBusRoute(start, end, endName) {
    busState.requestId++;
    var myId = busState.requestId;

    clearBusMap();
    busState.plans = [];
    busState.activeIndex = 0;
    hideDetail();
    updateEndpointNames();

    if (!state.transfer) {
      showEmpty('公交规划模块未加载');
      return;
    }

    showEmpty('公交路线规划中...');

    var AMap = state.AMap;
    try {
      state.transfer.search(
        new AMap.LngLat(start[0], start[1]),
        new AMap.LngLat(end[0], end[1]),
        function (status, result) {
          if (myId !== busState.requestId) return;

          if (status !== 'complete' || !result) {
            showEmpty('未找到公交路线（' + (status || '未知') + '）');
            return;
          }

          var plans = result.plans || result.routes || [];
          if (!Array.isArray(plans) || !plans.length) {
            showEmpty('未找到公交路线');
            return;
          }

          busState.plans = plans;
          busState.activeIndex = 0;
          renderBusList();
          drawBusRoute(0);
          fitMapView();
        }
      );
    } catch (err) {
      console.error('[planBusRoute] error:', err);
      showEmpty('公交规划出错：' + err.message);
    }
  }

  // ============ 解析公交方案 ============
  function parseBusPlan(plan) {
    var segments = [];
    var segs = plan.segments || [];
    var totalDist = 0;

    segs.forEach(function (seg) {
      var mode = seg.transit_mode;
      var s = null;
      if (mode === 'BUS' || mode === 'SUBWAY' || mode === 'METRO' || mode === 'METRO_RAIL') {
        var lineType = (mode === 'SUBWAY' || mode === 'METRO' || mode === 'METRO_RAIL') ? 'subway' : 'bus';
        
        var lineData = null;
        var onStation = '';
        var offStation = '';
        var stationCount = 0;
        var viaStops = [];
        
        if (seg.transit && seg.transit.lines && seg.transit.lines.length) {
          lineData = seg.transit.lines[0];
          onStation = seg.transit.on_station && seg.transit.on_station.name ? seg.transit.on_station.name : '';
          offStation = seg.transit.off_station && seg.transit.off_station.name ? seg.transit.off_station.name : '';
          stationCount = seg.transit.via_num || (seg.transit.via_stops ? seg.transit.via_stops.length : 0);
          viaStops = extractViaStops(seg.transit.via_stops || (lineData && lineData.via_stops));
        } else if (seg.bus && seg.bus.buslines && seg.bus.buslines.length) {
          lineData = seg.bus.buslines[0];
          onStation = lineData.on_station && lineData.on_station.name ? lineData.on_station.name : '';
          offStation = lineData.off_station && lineData.off_station.name ? lineData.off_station.name : '';
          stationCount = lineData.via_num || (lineData.via_stops ? lineData.via_stops.length : 0);
          viaStops = extractViaStops(lineData.via_stops);
        } else if (seg.railway && seg.railway.lines && seg.railway.lines.length) {
          lineData = seg.railway.lines[0];
          lineType = 'subway';
          onStation = lineData.on_station && lineData.on_station.name ? lineData.on_station.name : '';
          offStation = lineData.off_station && lineData.off_station.name ? lineData.off_station.name : '';
          stationCount = lineData.via_num || (lineData.via_stops ? lineData.via_stops.length : 0);
          viaStops = extractViaStops(lineData.via_stops);
        }
        
        if (!lineData) {
          lineData = {};
        }
        
        var lineName = lineData.name || '';
        
        if (!lineName && lineData.line && lineData.line.name) {
          lineName = lineData.line.name;
        }
        
        var name = parseLineName(lineName, lineType);
        
        s = {
          type: lineType,
          name: name,
          fullName: lineName,
          on: onStation,
          off: offStation,
          time: seg.time || lineData.time || 0,
          distance: seg.distance || lineData.distance || 0,
          stationCount: stationCount || viaStops.length || 0,
          viaStops: viaStops,
        };
      } else if (mode === 'WALK' || !mode) {
        var walkTransit = seg.transit || seg.walking || seg.walk || {};
        var walkDest = '';
        if (walkTransit.destination_name) walkDest = walkTransit.destination_name;
        else if (walkTransit.destination) walkDest = walkTransit.destination.name || '';
        s = {
          type: 'walk',
          name: '步行',
          distance: seg.distance || walkTransit.distance || 0,
          time: seg.time || walkTransit.time || 0,
          dest: walkDest,
        };
      }
      if (s) {
        totalDist += s.distance || 0;
        segments.push(s);
      }
    });

    return {
      time: plan.time || 0,
      distance: plan.distance || totalDist,
      segments: segments,
      startTime: plan.start_time,
      endTime: plan.end_time,
    };
  }

  function extractViaStops(stops) {
    if (!stops || !stops.length) return [];
    var result = [];
    for (var i = 0; i < stops.length; i++) {
      var stop = stops[i];
      if (stop && stop.name) {
        result.push(stop.name);
      } else if (typeof stop === 'string') {
        result.push(stop);
      }
    }
    return result;
  }

  function parseLineName(lineName, lineType) {
    if (!lineName) {
      return lineType === 'subway' ? '地铁' : '公交';
    }
    
    if (lineType === 'subway') {
      var match = lineName.match(/(\d+)(号|号线)?/);
      if (match) {
        return match[1] + '号线';
      }
      match = lineName.match(/地铁(.+)/);
      if (match) {
        return match[1];
      }
      return lineName;
    } else {
      var busMatch = lineName.match(/(\d+)(路)?/);
      if (busMatch) {
        return busMatch[1] + '路';
      }
      var clean = lineName.replace(/\(.*\)/g, '').trim();
      return clean || '公交';
    }
  }

  function buildTimelineHtml(segments) {
    var html = '';
    segments.forEach(function (seg, i) {
      if (seg.type === 'walk') {
        html += '<span class="bus-timeline-walk">' +
          '<svg viewBox="0 0 24 24" width="12" height="12"><circle cx="12" cy="5" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8 L12 15 L9 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15 L15 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
          '<span>' + fmtDist(seg.distance) + '</span>' +
          '</span>';
      } else {
        html += '<span class="bus-timeline-line ' + seg.type + '">' + escapeHtml(seg.name) + '</span>';
      }
      if (i < segments.length - 1) {
        html += '<span class="bus-timeline-arrow">›</span>';
      }
    });
    return html;
  }

  function buildMetaHtml(plan, segments) {
    var walks = segments.filter(function (s) { return s.type === 'walk'; });
    var walkDist = walks.reduce(function (sum, s) { return sum + (s.distance || 0); }, 0);
    var items = [fmtDist(plan.distance), '步行 ' + fmtDist(walkDist)];
    var price = plan.cost ? '¥' + plan.cost : '';
    if (price) items.push(price);
    return items.join('<span class="meta-dot"></span>');
  }

  // ============ 渲染列表 ============
  function renderBusList() {
    var container = $('busListBody');
    if (!busState.plans.length) {
      container.innerHTML = '';
      return;
    }

    var html = '';
    busState.plans.forEach(function (plan, i) {
      var parsed = parseBusPlan(plan);
      var now = new Date();
      var arrive = new Date(now.getTime() + parsed.time * 1000);
      var timeStr = formatTime(now) + ' - ' + formatTime(arrive);
      var isActive = i === busState.activeIndex;

      html += '<div class="bus-plan-card' + (isActive ? ' active' : '') + '" data-index="' + i + '">' +
        '<div class="bus-plan-main">' +
          '<div class="bus-plan-time-row">' +
            '<div class="bus-plan-time">' + fmtTime(parsed.time) + '</div>' +
            '<div class="bus-plan-period">' + timeStr + '</div>' +
          '</div>' +
          '<div class="bus-plan-timeline">' + buildTimelineHtml(parsed.segments) + '</div>' +
          '<div class="bus-plan-meta">' + buildMetaHtml(parsed, parsed.segments) + '</div>' +
        '</div>' +
        '<div class="bus-plan-arrow">' +
          '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M9 6 L15 12 L9 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</div>' +
      '</div>';
    });
    container.innerHTML = html;
  }

  // ============ 详情 ============
  function showDetail(index) {
    busState.activeIndex = index;
    renderBusList();
    drawBusRoute(index);

    var plan = busState.plans[index];
    var parsed = parseBusPlan(plan);
    var now = new Date();
    var arrive = new Date(now.getTime() + parsed.time * 1000);

    $('busDetailTitle').textContent = fmtTime(parsed.time);
    $('busDetailSub').textContent = formatTime(now) + ' 出发 · 约 ' + formatTime(arrive) + ' 到达 · ' + fmtDist(parsed.distance);

    var html = '';
    parsed.segments.forEach(function (seg, i) {
      var isFirst = i === 0;
      var isLast = i === parsed.segments.length - 1;
      var dotCls = 'bus-seg-dot ' + seg.type + (isFirst ? ' start' : '') + (isLast ? ' end' : '');
      var icon = '';
      if (seg.type === 'walk') {
        icon = '<svg viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="5" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8 L12 15 L9 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15 L15 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      } else if (seg.type === 'subway') {
        icon = '<svg viewBox="0 0 24 24" width="14" height="14"><rect x="5" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="19" r="1.5" fill="currentColor"/><circle cx="15" cy="19" r="1.5" fill="currentColor"/><path d="M3 10 L21 10" stroke="currentColor" stroke-width="2"/></svg>';
      } else {
        icon = '<svg viewBox="0 0 24 24" width="14" height="14"><rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 18 L6 21 M18 18 L18 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      }

      var main = '';
      var sub = '';
      var extra = '';
      if (seg.type === 'walk') {
        main = '步行 ' + fmtDist(seg.distance);
        sub = '约 ' + fmtTime(seg.time) + (seg.dest ? ' · 至 ' + escapeHtml(seg.dest) : '');
        extra = '<button class="walk-nav-btn" data-seg="' + i + '">' +
          '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 2 L15 9 L22 9 L17 14 L19 22 L12 17 L5 22 L7 14 L2 9 L9 9 Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>' +
          '<span>步行导航</span>' +
          '</button>';
      } else {
        main = '<span class="bus-seg-line-tag ' + seg.type + '">' + escapeHtml(seg.name) + '</span>';
        sub = escapeHtml(seg.on) + ' 上车 → ' + escapeHtml(seg.off) + ' 下车';
        var viaStopsHtml = '';
        if (seg.viaStops && seg.viaStops.length) {
          viaStopsHtml = '<div class="bus-via-stops hidden" id="viaStops_' + i + '">';
          viaStopsHtml += '<div class="bus-via-stop on"><span class="via-dot"></span>' + escapeHtml(seg.on) + ' <span class="via-label">上车</span></div>';
          seg.viaStops.forEach(function (stop) {
            viaStopsHtml += '<div class="bus-via-stop"><span class="via-dot"></span>' + escapeHtml(stop) + '</div>';
          });
          viaStopsHtml += '<div class="bus-via-stop off"><span class="via-dot"></span>' + escapeHtml(seg.off) + ' <span class="via-label">下车</span></div>';
          viaStopsHtml += '</div>';
        }
        extra = '<div class="bus-seg-info-row">' +
          '<span class="bus-seg-stations">乘坐 ' + (seg.stationCount || seg.viaStops.length || 0) + ' 站 · 约 ' + fmtTime(seg.time) + '</span>' +
          (seg.viaStops && seg.viaStops.length ? '<button class="bus-expand-stops-btn" data-seg="' + i + '">' +
            '<span>查看途经站</span>' +
            '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M6 9 L12 15 L18 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
            '</button>' : '') +
          '</div>' + viaStopsHtml;
      }

      html += '<div class="bus-seg-item">' +
        '<div class="' + dotCls + '">' + icon + '</div>' +
        '<div class="bus-seg-content">' +
          '<div class="bus-seg-main">' + main + '</div>' +
          '<div class="bus-seg-sub">' + sub + '</div>' +
          extra +
        '</div>' +
      '</div>';
    });

    $('busDetailSegments').innerHTML = html;
    $('routeBusDetail').classList.remove('hidden');
    $('btnBusExpand').classList.add('hidden');
    busState.detailExpanded = true;

    bindDetailEvents();
  }

  function bindDetailEvents() {
    var expandBtns = document.querySelectorAll('.bus-expand-stops-btn');
    expandBtns.forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var segIdx = btn.dataset.seg;
        var viaStopsEl = $('viaStops_' + segIdx);
        if (!viaStopsEl) return;
        var isHidden = viaStopsEl.classList.contains('hidden');
        if (isHidden) {
          viaStopsEl.classList.remove('hidden');
          btn.querySelector('span').textContent = '收起途经站';
          btn.querySelector('svg').style.transform = 'rotate(180deg)';
        } else {
          viaStopsEl.classList.add('hidden');
          btn.querySelector('span').textContent = '查看途经站';
          btn.querySelector('svg').style.transform = 'rotate(0deg)';
        }
      });
    });

    var walkNavBtns = document.querySelectorAll('.walk-nav-btn');
    walkNavBtns.forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        alert('即将开始步行导航');
      });
    });
  }

  function hideDetail() {
    $('routeBusDetail').classList.add('hidden');
    $('btnBusExpand').classList.add('hidden');
    busState.detailExpanded = false;
  }

  function collapseDetail() {
    $('routeBusDetail').classList.add('hidden');
    $('btnBusExpand').classList.remove('hidden');
    busState.detailExpanded = false;
  }

  function expandDetail() {
    $('routeBusDetail').classList.remove('hidden');
    $('btnBusExpand').classList.add('hidden');
    busState.detailExpanded = true;
  }

  // ============ 公交导航页面 ============
  function openBusNavPage(index) {
    busState.activeIndex = index;
    var plan = busState.plans[index];
    var parsed = parseBusPlan(plan);
    var now = new Date();
    var arrive = new Date(now.getTime() + parsed.time * 1000);

    $('busNavStartName').textContent = state.routeStartName || '我的位置';
    $('busNavEndName').textContent = state.routeEndName || '终点';
    $('busNavTime').textContent = fmtTime(parsed.time);
    $('busNavSub').textContent = formatTime(now) + ' 出发 · 约 ' + formatTime(arrive) + ' 到达 · ' + fmtDist(parsed.distance);

    var timelineHtml = '';
    parsed.segments.forEach(function (seg, i) {
      if (seg.type === 'walk') {
        timelineHtml += '<span class="bus-timeline-walk">' +
          '<svg viewBox="0 0 24 24" width="12" height="12"><circle cx="12" cy="5" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8 L12 15 L9 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15 L15 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
          '<span>' + fmtDist(seg.distance) + '</span>' +
          '</span>';
      } else {
        var color = seg.type === 'subway' ? '#e6a23c' : '#4caf50';
        timelineHtml += '<span class="bus-timeline-line ' + seg.type + '" style="background:' + color + '">' + escapeHtml(seg.name) + '</span>';
      }
      if (i < parsed.segments.length - 1) {
        timelineHtml += '<span class="bus-timeline-arrow">›</span>';
      }
    });
    $('busNavTimeline').innerHTML = timelineHtml;

    var segmentsHtml = '';
    parsed.segments.forEach(function (seg, i) {
      var isFirst = i === 0;
      var isLast = i === parsed.segments.length - 1;
      var dotCls = 'bus-seg-dot ' + seg.type + (isFirst ? ' start' : '') + (isLast ? ' end' : '');
      var icon = '';
      if (seg.type === 'walk') {
        icon = '<svg viewBox="0 0 24 24" width="12" height="12"><circle cx="12" cy="5" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8 L12 15 L9 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15 L15 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      } else if (seg.type === 'subway') {
        icon = '<svg viewBox="0 0 24 24" width="12" height="12"><rect x="5" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="19" r="1.5" fill="currentColor"/><circle cx="15" cy="19" r="1.5" fill="currentColor"/><path d="M3 10 L21 10" stroke="currentColor" stroke-width="2"/></svg>';
      } else {
        icon = '<svg viewBox="0 0 24 24" width="12" height="12"><rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 18 L6 21 M18 18 L18 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      }

      var main = '';
      var sub = '';
      if (seg.type === 'walk') {
        main = '步行 ' + fmtDist(seg.distance);
        sub = seg.dest ? '至 ' + escapeHtml(seg.dest) : '约 ' + fmtTime(seg.time);
      } else {
        main = '<span class="bus-seg-line-tag ' + seg.type + '">' + escapeHtml(seg.name) + '</span> ' +
          escapeHtml(seg.on) + ' 上车';
        sub = '乘坐 ' + (seg.stationCount ? seg.stationCount + ' 站 · ' : '') + '约 ' + fmtTime(seg.time) +
          ' · 在 ' + escapeHtml(seg.off) + ' 下车';
      }

      segmentsHtml += '<div class="bus-seg-item">' +
        '<div class="' + dotCls + '">' + icon + '</div>' +
        '<div class="bus-seg-content">' +
          '<div class="bus-seg-main">' + main + '</div>' +
          '<div class="bus-seg-sub">' + sub + '</div>' +
        '</div>' +
      '</div>';
    });
    $('busNavSegments').innerHTML = segmentsHtml;

    drawBusRoute(index);
    fitMapView();

    $('busRoutePage').classList.add('hidden');
    $('busNavPage').classList.remove('hidden');
  }

  function closeBusNavPage() {
    $('busNavPage').classList.add('hidden');
    $('busRoutePage').classList.remove('hidden');
    drawBusRoute(busState.activeIndex);
    fitMapView();
  }

  // ============ 地图绘制 ============
  function clearBusMap() {
    busState.polylines.forEach(function (l) {
      try { l.setMap(null); } catch (_) {}
    });
    busState.polylines = [];
    if (busState.startMarker) { try { busState.startMarker.setMap(null); } catch (_) {} busState.startMarker = null; }
    if (busState.endMarker) { try { busState.endMarker.setMap(null); } catch (_) {} busState.endMarker = null; }
  }

  function extractSegmentPath(seg) {
    var path = [];
    
    function addFromPolyline(poly) {
      if (!poly) return;
      if (typeof poly === 'string') {
        poly.split(';').forEach(function (s) {
          var p = s.split(',').map(Number);
          if (p.length >= 2 && !isNaN(p[0]) && !isNaN(p[1])) path.push([p[0], p[1]]);
        });
      } else if (Array.isArray(poly)) {
        poly.forEach(function (pt) {
          if (pt && typeof pt.lng === 'number' && typeof pt.lat === 'number') path.push([pt.lng, pt.lat]);
          else if (Array.isArray(pt) && pt.length >= 2) path.push([pt[0], pt[1]]);
        });
      }
    }
    
    if (seg.walking && seg.walking.steps) {
      seg.walking.steps.forEach(function (step) {
        addFromPolyline(step.polyline || step.path);
      });
    }
    
    if (!path.length && seg.transit && seg.transit.lines && seg.transit.lines.length) {
      var line = seg.transit.lines[0];
      addFromPolyline(line.polyline || line.path || seg.transit.path);
    }
    
    if (!path.length && seg.bus && seg.bus.buslines && seg.bus.buslines.length) {
      var busLine = seg.bus.buslines[0];
      addFromPolyline(busLine.polyline || busLine.path);
    }
    
    if (!path.length && seg.railway && seg.railway.lines && seg.railway.lines.length) {
      var railLine = seg.railway.lines[0];
      addFromPolyline(railLine.polyline || railLine.path);
    }
    
    return path;
  }

  function drawBusRoute(index) {
    clearBusMap();
    if (!state.map || !state.AMap || !busState.plans[index]) return;

    var plan = busState.plans[index];
    var segs = plan.segments || [];
    var allPath = [];

    segs.forEach(function (seg) {
      var path = extractSegmentPath(seg);
      if (path.length >= 2) {
        var color = '#4caf50';
        if (seg.transit_mode === 'WALK' || (!seg.transit_mode && seg.walking)) color = '#9e9e9e';
        else if (seg.transit_mode === 'SUBWAY' || seg.transit_mode === 'METRO') color = '#e53935';
        var line = new state.AMap.Polyline({
          path: path,
          strokeColor: color,
          strokeWeight: seg.transit_mode === 'WALK' ? 4 : 6,
          strokeOpacity: 0.85,
          lineJoin: 'round',
          zIndex: 10,
        });
        line.setMap(state.map);
        busState.polylines.push(line);
        allPath = allPath.concat(path);
      }
    });

    // 起终点标记
    var start, end;
    if (allPath.length) {
      start = allPath[0];
      end = allPath[allPath.length - 1];
    } else {
      start = [state.routeStartLng || state.location.lng, state.routeStartLat || state.location.lat];
      end = [state.routeEndLng, state.routeEndLat];
    }
    if (start && start.length === 2) {
      busState.startMarker = new state.AMap.Marker({
        position: start,
        content: '<div style="width:14px;height:14px;background:#1976d2;border:3px solid #fff;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>',
        offset: new state.AMap.Pixel(-7, -7),
        zIndex: 99,
      });
      busState.startMarker.setMap(state.map);
    }
    if (end && end.length === 2) {
      busState.endMarker = new state.AMap.Marker({
        position: end,
        content: '<div style="position:relative;"><div style="width:28px;height:36px;position:relative;"><div style="position:absolute;bottom:0;left:0;width:28px;height:28px;background:#ff5252;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 2px 8px rgba(255,82,82,0.4);"></div><div style="position:absolute;bottom:2px;left:50%;transform:translateX(-50%);width:8px;height:8px;background:#fff;border-radius:50%;z-index:1;"></div></div></div>',
        offset: new state.AMap.Pixel(-14, -36),
        zIndex: 100,
      });
      busState.endMarker.setMap(state.map);
    }
  }

  function fitMapView() {
    if (!state.map) return;
    try {
      state.map.setFitView(null, false, [60, 60, 60, 140]);
    } catch (e) { console.warn('bus fitView error:', e); }
  }

  // ============ 事件绑定 ============
  function bindBusEvents() {
    // 模式切换：从公交页切回其他模式
    $('busModeTabs').addEventListener('click', function (e) {
      var t = e.target.closest('.bus-mode-tab');
      if (!t) return;
      var mode = t.dataset.mode;
      if (mode === 'bus') return;

      if (window.QSMap && window.QSMap.switchTab) {
        // 更新主状态并触发对应模式
        state.routeMode = mode;
        // 隐藏公交页
        closeBusPage();
        // 切到结果页并规划
        $('routePageResult').classList.remove('hidden');
        document.querySelectorAll('#routeModeTabs .route-mode-tab').forEach(function (tab) {
          tab.classList.toggle('active', tab.dataset.mode === mode);
        });
        var endLng = state.destMarker ? state.destMarker.getPosition().lng : null;
        var endLat = state.destMarker ? state.destMarker.getPosition().lat : null;
        if (endLng != null && endLat != null) {
          window.QSMap.planRoute(endLng, endLat, state.routeEndName);
        }
      }
    });

    // 关闭公交页
    $('btnBusCloseList').addEventListener('click', function () {
      closeBusPage();
      $('routePageResult').classList.remove('hidden');
      state.routeMode = 'drive';
      document.querySelectorAll('#routeModeTabs .route-mode-tab').forEach(function (tab) {
        tab.classList.toggle('active', tab.dataset.mode === 'drive');
      });
      var endLng = state.destMarker ? state.destMarker.getPosition().lng : null;
      var endLat = state.destMarker ? state.destMarker.getPosition().lat : null;
      if (endLng != null && endLat != null && window.QSMap && window.QSMap.planRoute) {
        window.QSMap.planRoute(endLng, endLat, state.routeEndName);
      }
    });

    // 交换起终点
    $('btnBusSwapRoute').addEventListener('click', function () {
      var startName = state.routeStartName;
      var startLng = state.routeStartLng;
      var startLat = state.routeStartLat;
      var endName = state.routeEndName;
      var endLng = state.routeEndLng;
      var endLat = state.routeEndLat;

      if (!endName || endLng == null) {
        showToast('请先设置终点');
        return;
      }

      state.routeStartName = endName;
      state.routeStartLng = endLng;
      state.routeStartLat = endLat;
      state.routeEndName = startName;
      state.routeEndLng = startLng;
      state.routeEndLat = startLat;

      $('routeInputStart').value = state.routeStartName || '我的位置';
      $('routeInputEnd').value = state.routeEndName || '';

      updateEndpointNames();
      if (state.location) {
        planBusRoute([state.routeStartLng || state.location.lng, state.routeStartLat || state.location.lat],
          [state.routeEndLng, state.routeEndLat], state.routeEndName);
      }
    });

    // 方案列表点击
    $('busListBody').addEventListener('click', function (e) {
      var arrow = e.target.closest('.bus-plan-arrow');
      var card = e.target.closest('.bus-plan-card');
      if (!card) return;
      var i = parseInt(card.dataset.index, 10);
      if (isNaN(i)) return;
      
      if (arrow) {
        openBusNavPage(i);
      } else {
        showDetail(i);
      }
    });

    // 详情返回
    $('btnBusBack').addEventListener('click', function () {
      collapseDetail();
    });

    // 详情关闭
    $('btnBusClose').addEventListener('click', function () {
      collapseDetail();
    });

    // 下车提醒
    $('btnBusRemind').addEventListener('click', function () {
      toggleBusReminder();
    });

    // 导航页面下车提醒
    if ($('btnBusNavRemind')) {
      $('btnBusNavRemind').addEventListener('click', function () {
        toggleBusReminder();
      });
    }

    // 展开详情
    $('btnBusExpand').addEventListener('click', function () {
      expandDetail();
    });

    // 导航页面返回
    $('btnBusNavBack').addEventListener('click', function () {
      closeBusNavPage();
    });
  }

  var busReminderActive = false;
  var busReminderInterval = null;

  function toggleBusReminder() {
    if (busReminderActive) {
      stopBusReminder();
    } else {
      startBusReminder();
    }
  }

  function startBusReminder() {
    busReminderActive = true;
    updateReminderButtonState();
    alert('下车提醒已开启，即将到站时会提醒您');
  }

  function stopBusReminder() {
    busReminderActive = false;
    updateReminderButtonState();
    if (busReminderInterval) {
      clearInterval(busReminderInterval);
      busReminderInterval = null;
    }
  }

  function updateReminderButtonState() {
    var btn = $('btnBusRemind');
    var navBtn = $('btnBusNavRemind');
    if (btn) {
      if (busReminderActive) {
        btn.classList.add('active');
        btn.querySelector('span').textContent = '已开启提醒';
      } else {
        btn.classList.remove('active');
        btn.querySelector('span').textContent = '下车提醒';
      }
    }
    if (navBtn) {
      if (busReminderActive) {
        navBtn.classList.add('active');
        navBtn.querySelector('span').textContent = '已开启';
      } else {
        navBtn.classList.remove('active');
        navBtn.querySelector('span').textContent = '下车提醒';
      }
    }
  }

  function initBusRoute() {
    if (!state || !CONFIG) {
      console.warn('[bus-route] appState/appConfig not ready');
      return;
    }
    bindBusEvents();
  }

  window.BusRoute = {
    planBusRoute: planBusRoute,
    openBusPage: openBusPage,
    closeBusPage: closeBusPage,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBusRoute);
  } else {
    initBusRoute();
  }
})();

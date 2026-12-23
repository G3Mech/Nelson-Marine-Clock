/* Office > Tide & wind. Read-only, straight from the public sources in the
 * browser (no Code.gs, no key, nothing about the marina's data is sent):
 *   NOAA CO-OPS  predicted high/low tides, station 8533051 (Toms River)
 *   USGS         measured water level, gauge(s) in TW_GAUGES
 *   NWS          wind observed at the nearest station, 7-day forecast, alerts
 * Each source loads on its own, so one being down leaves the others showing.
 * Office (admin.html) and Shop (board.html) both have an empty #panel-tides and
 * call tideWindShow_() when the tab opens; this file fills it. */
(function(){
  'use strict';
  // Alerts, the caution tape and the time helpers live in nm-squall.js (load it first).
  var Q = window.nmSquall, SPOT = Q.SPOT, NWS = Q.NWS, h = Q.h, fmt = Q.fmt, clock = Q.clock, dayKey = Q.dayKey, dayName = Q.dayName,
      getJson = Q.getJson, isSquall = Q.isSquall, title = Q.title, when = Q.when;
  var NOAA_ST = { id: '8533051', name: 'Toms River', lat: 39.95, lon: -74.1983 };
  var TW_GAUGES = [                                          // first one reporting wins
    { id: 'USGS-01408748', name: 'Barnegat Bay at Seaside Heights' },
    { id: 'USGS-01408168', name: 'Barnegat Bay at Mantoloking' },
    { id: 'USGS-01409124', name: 'Barnegat Bay near Waretown' }
  ];
  var BAY_WIND = 'USGS-395629074050201';                     // USGS weather station, Seaside Heights
  // Ocean County Airport is the next choice for wind, but not in the forecast point's station list.
  var WIND_STATION = { properties: { stationIdentifier: 'KMJX', name: 'Ocean County Airport' }, geometry: { coordinates: [-74.292, 39.927] } };
  var WINDY_SUSTAINED = 15, WINDY_GUST = 25;                 // mph
  var THUNDER = 15;                                          // % chance worth flagging
  var DAY_START = 7, DAY_END = 17;                           // working hours for the week table
  var NOAA = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
  var USGS = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections/';
  var HOUR = 3600000;

  var S = { tides: null, water: null, obs: null, fc: null, alerts: null, at: 0 };
  var loading = false, timer = null;

  // ---------- small helpers ----------
  function localHour(t){ return Number(fmt(t, { hour: 'numeric', hourCycle: 'h23' })); }
  function ft(v){ var r = Math.round(v * 10) / 10; return (r === 0 ? 0 : r).toFixed(1) + ' ft'; }
  function knots(mph){ return Math.round(mph / 1.15078); }
  function compass(d){ return d == null ? '' : ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'][Math.round(d / 22.5) % 16]; }
  function miles(a, b){
    var r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) * r / 2), y = (b.lat - a.lat) * r;
    return Math.sqrt(x * x + y * y) * 3958.8;
  }
  function away(p){ return p && isFinite(p.lat) ? miles(SPOT, p).toFixed(0) + ' mi away' : ''; }
  // ---------- sources ----------
  async function loadTides(){
    var begin = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10).replace(/-/g, '');
    var out = await getJson(NOAA + '?product=predictions&station=' + NOAA_ST.id +
      '&datum=MLLW&interval=hilo&units=english&time_zone=gmt&format=json&begin_date=' + begin + '&range=216');
    if (!out.predictions) throw new Error('no predictions');
    return out.predictions.map(function(p){
      return { t: Date.parse(p.t.replace(' ', 'T') + 'Z'), v: Number(p.v), high: p.type === 'H' };
    }).filter(function(p){ return isFinite(p.t) && isFinite(p.v); });
  }
  function usgsItems(collection, gauge, extra){
    return getJson(USGS + collection + '/items?f=json&monitoring_location_id=' + gauge + '&parameter_code=72279' + extra)
      .then(function(out){ return out.features || []; });
  }
  function points(features){
    return features.map(function(f){ return { t: Date.parse(f.properties.time), v: Number(f.properties.value) }; })
      .filter(function(p){ return isFinite(p.t) && isFinite(p.v) && p.v > -100; })
      .sort(function(a, b){ return a.t - b.t; });
  }
  // Average of the last 30 days, worked out once per page load (it hardly moves).
  var usual = {};
  async function usualLevel(id){
    if (usual[id] == null){
      try {
        var p = points(await usgsItems('continuous', id, '&time=P30D&limit=10000&properties=time,value&skipGeometry=true'));
        if (p.length > 3000) usual[id] = p.reduce(function(s, x){ return s + x.v; }, 0) / p.length;
      } catch (e) {}
    }
    return usual[id] != null ? usual[id] : null;
  }
  async function loadWater(){
    var lastErr = new Error('No water gauge is reporting');
    for (var i = 0; i < TW_GAUGES.length; i++){
      try {
        var g = TW_GAUGES[i];
        var feats = await usgsItems('continuous', g.id, '&time=P3D&limit=10000');
        var series = points(feats);
        if (!series.length || Date.now() - series[series.length - 1].t > 6 * HOUR) continue;
        var geo = feats[0].geometry && feats[0].geometry.coordinates;
        var avg = await usualLevel(g.id);
        return { name: g.name, id: g.id, series: series, avg: avg, pos: geo ? { lon: geo[0], lat: geo[1] } : null };
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }
  var pointInfo = null;
  async function nwsPoint(){
    if (!pointInfo) pointInfo = (await getJson(NWS + '/points/' + SPOT.lat + ',' + SPOT.lon)).properties;
    return pointInfo;
  }
  var KMH = 0.621371;
  async function bayWind(){
    var out = await getJson(USGS + 'latest-continuous/items?f=json&limit=50&monitoring_location_id=' + BAY_WIND);
    var got = {}, pos = null;
    (out.features || []).forEach(function(f){
      var t = Date.parse(f.properties.time), v = Number(f.properties.value);
      if (f.properties.value == null || !isFinite(v) || !(Date.now() - t < 3 * HOUR)) return;
      got[f.properties.parameter_code] = { t: t, v: v };
      if (f.geometry) pos = { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
    });
    if (!got['00035']) throw new Error('Seaside Heights has no current wind');
    return { name: 'Seaside Heights weather station', t: got['00035'].t, speed: got['00035'].v,   // already mph
      gust: got['61728'] ? got['61728'].v : null, dir: got['00036'] ? got['00036'].v : null, pos: pos };
  }
  async function loadObs(){
    try { return await bayWind(); } catch (e) {}
    var list = [WIND_STATION];
    try { var p = await nwsPoint(); list = list.concat((await getJson(p.observationStations)).features || []); } catch (e) {}
    for (var i = 0; i < Math.min(list.length, 4); i++){
      try {
        var st = list[i];
        var o = (await getJson(NWS + '/stations/' + st.properties.stationIdentifier + '/observations/latest')).properties;
        var sp = o.windSpeed && o.windSpeed.value, t = Date.parse(o.timestamp);
        if (sp == null || !(Date.now() - t < 3 * HOUR)) continue;
        var g = st.geometry && st.geometry.coordinates;
        return { name: st.properties.name, t: t, speed: sp * KMH,
          gust: o.windGust && o.windGust.value != null ? o.windGust.value * KMH : null,
          dir: o.windDirection ? o.windDirection.value : null,
          pos: g ? { lon: g[0], lat: g[1] } : null };
      } catch (e) {}
    }
    throw new Error('No nearby station has a current wind reading');
  }
  // Grid data comes as "start/duration" runs; spread each run over its hours.
  function spread(prop, scale){
    var map = {};
    ((prop && prop.values) || []).forEach(function(x){
      var parts = x.validTime.split('/'), t = Date.parse(parts[0]);
      var m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/.exec(parts[1]) || [];
      var n = (Number(m[1]) || 0) * 24 + (Number(m[2]) || 0) || 1;
      if (x.value != null) for (var i = 0; i < n; i++) map[t + i * HOUR] = x.value * scale;
    });
    return map;
  }
  async function loadForecast(){
    var p = await nwsPoint();
    var g = (await getJson(p.forecastGridData)).properties;
    var sp = spread(g.windSpeed, KMH), gu = spread(g.windGust, KMH), dr = spread(g.windDirection, 1);
    var th = spread(g.probabilityOfThunder, 1);
    var from = Math.floor(Date.now() / HOUR) * HOUR - 24 * HOUR;
    return Object.keys(sp).map(Number).filter(function(t){ return t >= from; }).sort(function(a, b){ return a - b; })
      .map(function(t){ return { t: t, speed: sp[t], gust: gu[t] != null ? gu[t] : null, dir: dr[t] != null ? dr[t] : null, thunder: th[t] || 0 }; });
  }
  // ---------- predicted curve between the highs and lows ----------
  function tideAt(t){
    var T = S.tides;
    for (var i = 1; T && i < T.length; i++){
      if (t >= T[i - 1].t && t <= T[i].t){
        var k = (t - T[i - 1].t) / (T[i].t - T[i - 1].t);
        return T[i - 1].v + (T[i].v - T[i - 1].v) * (1 - Math.cos(Math.PI * k)) / 2;
      }
    }
    return null;
  }

  // ---------- charts ----------
  function scale(d0, d1, r0, r1){ return function(v){ return r0 + (v - d0) / (d1 - d0 || 1) * (r1 - r0); }; }
  function niceTicks(lo, hi, n){
    var step = (hi - lo) / n || 1, mag = Math.pow(10, Math.floor(Math.log10(step)));
    step = [1, 2, 2.5, 5, 10].map(function(m){ return m * mag; }).filter(function(s){ return s >= step; })[0];
    var out = [];
    for (var v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
    return out;
  }
  // series: [{ name, color, pts:[{t,v}] }]
  function lineChart(el, series, opt){
    var W = Math.max(320, el.clientWidth), H = opt.height, L = 44, R = 14, T = opt.top || 18, B = 26;
    var all = [];
    series.forEach(function(s){ all = all.concat(s.pts); });
    if (!all.length){ el.innerHTML = '<div class="tw-empty">No data for this period.</div>'; return; }
    var t0 = opt.t0, t1 = opt.t1;
    var lo = Math.min.apply(null, all.map(function(p){ return p.v; })), hi = Math.max.apply(null, all.map(function(p){ return p.v; }));
    if (opt.zero) lo = 0;
    var pad = (hi - lo) * 0.12 || 1; hi += pad; if (!opt.zero) lo -= pad;
    var x = scale(t0, t1, L, W - R), y = scale(lo, hi, H - B, T);
    var svg = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + h(opt.label) + '">';
    niceTicks(lo, hi, 4).forEach(function(v){
      svg += '<line class="tw-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="tw-ax" x="' + (L - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    });
    // midnights and noons in the marina's time zone
    var span = (t1 - t0) / HOUR, every = W < 620 || span > 60 ? 12 : 6;
    for (var t = Math.ceil(t0 / HOUR) * HOUR; t <= t1; t += HOUR){
      var hr = localHour(t);
      if (hr % every) continue;
      if (hr === 0) svg += '<line class="tw-day" x1="' + x(t) + '" x2="' + x(t) + '" y1="' + T + '" y2="' + (H - B) + '"/>';
      if (x(t) > L + 14 && x(t) < W - R - 14) svg += '<text class="tw-ax' + (hr === 0 ? ' tw-strong' : '') + '" x="' + x(t) + '" y="' + (H - 8) + '" text-anchor="middle">' + (hr === 0 ? h(fmt(t, { weekday: 'short' })) : h(fmt(t, { hour: 'numeric' }))) + '</text>';
    }
    series.forEach(function(s){
      var d = '', last = null;
      s.pts.forEach(function(p){ d += (last != null && p.t - last < 3 * HOUR ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p.v).toFixed(1); last = p.t; });
      svg += '<path class="tw-line" stroke="' + s.color + '" d="' + d + '"/>';
    });
    (opt.marks || []).forEach(function(m){
      if (m.t < t0 || m.t > t1) return;
      var cx = x(m.t), cy = y(m.v), anchor = cx < L + 40 ? 'start' : cx > W - R - 40 ? 'end' : 'middle';
      svg += '<circle class="tw-dot" cx="' + cx + '" cy="' + cy + '" r="4" fill="' + series[0].color + '"/><text class="tw-mark" x="' + cx + '" y="' + (m.above ? cy - 10 : cy + 18) + '" text-anchor="' + anchor + '">' + h(m.text) + '</text>';
    });
    var now = Date.now();
    if (now >= t0 && now <= t1) svg += '<line class="tw-now" x1="' + x(now) + '" x2="' + x(now) + '" y1="13" y2="' + (H - B) + '"/><text class="tw-nowlab" x="' + (x(now) + (x(now) > W - R - 34 ? -4 : -10)) + '" y="10" text-anchor="' + (x(now) > W - R - 34 ? 'end' : 'start') + '">Now</text>';
    svg += '<line class="tw-cross" y1="' + T + '" y2="' + (H - B) + '" style="display:none"/></svg><div class="tw-tip" style="display:none"></div>';
    el.innerHTML = svg;

    var node = el.querySelector('svg'), cross = el.querySelector('.tw-cross'), tip = el.querySelector('.tw-tip');
    node.onpointermove = function(ev){
      var box = node.getBoundingClientRect(), px = (ev.clientX - box.left) * W / box.width;
      var t = t0 + (Math.min(W - R, Math.max(L, px)) - L) / (W - R - L) * (t1 - t0);
      var rows = series.map(function(s){
        var best = null;
        s.pts.forEach(function(p){ if (!best || Math.abs(p.t - t) < Math.abs(best.t - t)) best = p; });
        return best && Math.abs(best.t - t) < 2 * HOUR ? '<div><i style="background:' + s.color + '"></i>' + h(s.name) + ' <b>' + h(opt.value(best.v, best)) + '</b></div>' : '';
      }).join('');
      if (!rows){ node.onpointerleave(); return; }
      cross.setAttribute('x1', x(t)); cross.setAttribute('x2', x(t)); cross.style.display = '';
      tip.innerHTML = '<div class="tw-tip-t">' + h(dayName(t) + ', ' + clock(t)) + '</div>' + rows;
      tip.style.display = 'block';
      var left = x(t) * box.width / W;
      tip.style.left = (left > box.width / 2 ? left - tip.offsetWidth - 12 : left + 12) + 'px';
    };
    node.onpointerleave = function(){ cross.style.display = 'none'; tip.style.display = 'none'; };
  }

  // ---------- drawing the panel ----------
  function el(id){ return document.getElementById(id); }
  function tile(label, big, lines){
    return '<div class="card tw-tile"><div class="tw-lab">' + h(label) + '</div><div class="tw-big">' + big + '</div>' +
      lines.filter(Boolean).map(function(l, i){ return '<div class="' + (i ? 'tw-src' : 'tw-sub') + '">' + h(l) + '</div>'; }).join('') + '</div>';
  }
  function missing(label, src){
    var failed = src && src.error;
    return tile(label, '<span class="tw-none">' + (failed ? 'Not available' : 'Loading…') + '</span>', [failed ? 'The source did not answer. Try Refresh.' : ' ']);
  }
  function ok(src){ return src && !src.error; }
  function renderTiles(){
    var now = Date.now(), out = '';
    if (ok(S.water)){
      var w = S.water, s = w.series, last = s[s.length - 1], ref = null;
      for (var i = s.length - 1; i >= 0; i--){ if (last.t - s[i].t >= HOUR){ ref = s[i]; break; } }
      var d = ref ? last.v - ref.v : 0;
      var trend = !ref ? '' : d > 0.05 ? 'Rising' : d < -0.05 ? 'Falling' : 'Steady';
      var big, sub;
      if (w.avg != null){
        var diff = last.v - w.avg;
        big = Math.abs(diff) < 0.25 ? 'Normal' : h(ft(Math.abs(diff))) + ' <span class="tw-unit">' + (diff > 0 ? 'high' : 'low') + '</span>';
        sub = (trend ? trend + ' · ' : '') + 'compared with its 30-day average';
      } else { big = h(ft(last.v)); sub = (trend ? trend + ' · ' : '') + 'above the NAVD88 survey zero'; }
      out += tile('Water now (measured)', big, [sub, w.name + (w.pos ? ', ' + away(w.pos) : ''), 'Read ' + clock(last.t)]);
    } else out += missing('Water now (measured)', S.water);

    if (ok(S.tides)){
      var next = S.tides.filter(function(p){ return p.t > now; }).slice(0, 2);
      if (next.length) out += tile('Next tide (predicted)', (next[0].high ? 'High ' : 'Low ') + h(clock(next[0].t)),
        [ft(next[0].v) + (next[1] ? ' · then ' + (next[1].high ? 'high ' : 'low ') + clock(next[1].t) : ''), NOAA_ST.name + ' station, ' + away(NOAA_ST)]);
    } else out += missing('Next tide (predicted)', S.tides);

    if (ok(S.obs)){
      var o = S.obs, mph = Math.round(o.speed);
      out += tile('Wind now (measured)', mph < 1 ? 'Calm' : mph + ' <span class="tw-unit">mph ' + h(compass(o.dir)) + ' (' + knots(o.speed) + ' knots)</span>',
        [o.gust != null ? 'Gusts ' + Math.round(o.gust) + ' mph (' + knots(o.gust) + ' knots)' : 'No gusts reported', o.name + (o.pos ? ', ' + away(o.pos) : ''), 'Read ' + clock(o.t)]);
    } else out += missing('Wind now (measured)', S.obs);

    if (ok(S.fc)){
      var ahead = S.fc.filter(function(p){ return p.t >= now - HOUR && p.t < now + 24 * HOUR; });
      if (ahead.length){
        var top = ahead.reduce(function(a, b){ return Math.max(b.speed, b.gust || 0) > Math.max(a.speed, a.gust || 0) ? b : a; });
        out += tile('Strongest wind, next 24 hours', Math.round(Math.max(top.speed, top.gust || 0)) + ' <span class="tw-unit">mph ' + (top.gust > top.speed ? 'gusts' : h(compass(top.dir))) + '</span>',
          [Math.round(top.speed) + ' mph ' + compass(top.dir) + ' steady, ' + dayName(top.t).toLowerCase() + ' ' + clock(top.t), 'National Weather Service forecast']);
      }
    } else out += missing('Strongest wind, next 24 hours', S.fc);
    el('twTiles').innerHTML = out;
  }
  // Short form for the alert box: "today 7 PM – Fri 7 AM", "tomorrow 1 AM – 3 PM".
  function span(a){
    var from = Date.parse(a.onset || a.effective), to = Date.parse(a.ends || a.expires);
    var time = function(t){ return clock(t).replace(':00', ''); };
    var day = function(t){ var n = dayName(t); return /^To/.test(n) ? n.toLowerCase() : fmt(t, { weekday: 'short' }); };
    var started = !(from > Date.now());
    if (!to) return started ? 'now' : 'from ' + day(from) + ' ' + time(from);
    var sameDay = dayKey(to) === dayKey(started ? Date.now() : from);
    return (started ? 'now' : day(from) + ' ' + time(from)) + ' – ' + (sameDay ? '' : day(to) + ' ') + time(to);
  }
  function renderAlerts(){
    var list = ok(S.alerts) ? S.alerts : [];
    var row = function(name, some){
      return some.length ? '<div class="tw-al-row"><span class="tw-al-where">' + name + '</span><span class="tw-al-list">' + some.map(function(a){
        return '<span class="tw-al' + (isSquall(a) ? ' urgent' : '') + '" title="' + h(when(a)) + '"><b>' + h(title(a)) + '</b> ' + h(span(a)) + '</span>';
      }).join('') + '</span></div>' : '';
    };
    var html = S.alerts && S.alerts.error ? 'Could not check for weather alerts. Try Refresh.' :
      row('Island Heights', list.filter(function(a){ return !a.ocean; })) + row('Ocean only', list.filter(function(a){ return a.ocean; }));
    el('twAlerts').innerHTML = html ? '<div class="tw-alert"><span aria-hidden="true">⚠</span><div>' + html + '</div></div>' : '';
  }
  function renderCharts(){
    var now = Date.now(), t0 = Math.floor(now / HOUR) * HOUR - 3 * HOUR, t1 = t0 + 51 * HOUR;
    var tc = el('twTideChart'), wc = el('twWindChart'), mc = el('twWaterChart');
    if (ok(S.tides)){
      var curve = [];
      for (var t = t0; t <= t1; t += HOUR / 4){ var v = tideAt(t); if (v != null) curve.push({ t: t, v: v }); }
      var narrow = tc.clientWidth < 620;
      lineChart(tc, [{ name: 'Predicted', color: '#1d5fa8', pts: curve }], { t0: t0, t1: t1, height: 236, top: 36, label: 'Predicted tide height for the next 48 hours, in feet', value: ft,
        marks: S.tides.map(function(p){ return { t: p.t, v: p.v, above: p.high, text: (p.high ? 'High ' : 'Low ') + (narrow ? fmt(p.t, { hour: 'numeric' }) : clock(p.t)) }; }) });
    } else tc.innerHTML = '<div class="tw-empty">' + (S.tides ? 'Tide predictions are not available right now.' : 'Loading…') + '</div>';
    if (ok(S.fc)){
      var f = S.fc.filter(function(p){ return p.t >= t0 && p.t <= t1; });
      var dirs = {};
      f.forEach(function(p){ dirs[p.t] = p.dir; });
      var val = function(v, p){ return Math.round(v) + ' mph' + (dirs[p.t] != null ? ' ' + compass(dirs[p.t]) : ''); };
      lineChart(wc, [
        { name: 'Steady', color: '#1d5fa8', pts: f.map(function(p){ return { t: p.t, v: p.speed }; }) },
        { name: 'Gusts', color: '#b97d10', pts: f.filter(function(p){ return p.gust != null; }).map(function(p){ return { t: p.t, v: p.gust }; }) }
      ], { t0: t0, t1: t1, height: 190, zero: true, label: 'Forecast wind and gusts for the next 48 hours, in miles per hour', value: val });
    } else wc.innerHTML = '<div class="tw-empty">' + (S.fc ? 'The wind forecast is not available right now.' : 'Loading…') + '</div>';
    if (ok(S.water)){
      var s = S.water.series;
      lineChart(mc, [{ name: 'Measured', color: '#1d5fa8', pts: s }], { t0: now - 72 * HOUR, t1: now + HOUR, height: 180, label: 'Measured water level over the last three days, in feet', value: ft });
      el('twWaterNote').textContent = S.water.name + (S.water.pos ? ', ' + away(S.water.pos) : '') + '. Feet above the NAVD88 survey zero, so compare the ups and downs, not the numbers, with the tide chart above.';
    } else {
      mc.innerHTML = '<div class="tw-empty">' + (S.water ? 'No nearby water gauge is answering right now.' : 'Loading…') + '</div>';
      el('twWaterNote').textContent = '';
    }
  }
  function renderWeek(){
    if (!ok(S.tides) && !ok(S.fc)){ el('twWeek').innerHTML = '<div class="tw-empty">' + (S.tides || S.fc ? 'Not available right now.' : 'Loading…') + '</div>'; return; }
    var rows = '';
    for (var i = 0; i < 7; i++){
      var noon = Date.now() + i * 24 * HOUR, key = dayKey(noon);
      var tides = ok(S.tides) ? S.tides.filter(function(p){ return dayKey(p.t) === key; }) : [];
      var cell = function(high){
        return tides.filter(function(p){ return p.high === high; }).map(function(p){
          var hr = localHour(p.t);
          return '<span class="tw-t' + (hr >= DAY_START && hr < DAY_END ? ' day' : '') + '">' + h(clock(p.t)) + ' <small>' + h(ft(p.v)) + '</small></span>';
        }).join('') || '—';
      };
      var hours = ok(S.fc) ? S.fc.filter(function(p){ var hr = localHour(p.t); return dayKey(p.t) === key && hr >= DAY_START && hr < DAY_END && (i || p.t > Date.now() - HOUR); }) : [];
      var wind = '—', flag = '';
      if (hours.length){
        var sp = hours.map(function(p){ return p.speed; });
        var lo = Math.round(Math.min.apply(null, sp)), hi = Math.round(Math.max.apply(null, sp));
        var gust = Math.round(Math.max.apply(null, hours.map(function(p){ return p.gust || 0; })));
        var strongest = hours.reduce(function(a, b){ return b.speed > a.speed ? b : a; });
        wind = h(compass(strongest.dir)) + ' ' + (lo === hi ? hi : lo + '–' + hi) + ' mph' + (gust > hi ? ' <small>gusts ' + gust + '</small>' : '');
        if (hi >= WINDY_SUSTAINED || gust >= WINDY_GUST) flag = '<span class="tw-windy">Windy</span>';
        var storm = Math.round(Math.max.apply(null, hours.map(function(p){ return p.thunder; })));
        if (storm >= THUNDER) flag += ' <span class="tw-windy">Thunder ' + storm + '%</span>';
      }
      rows += '<tr><th scope="row">' + h(dayName(noon)) + '</th><td data-l="High tide">' + cell(true) + '</td><td data-l="Low tide">' + cell(false) + '</td><td data-l="Wind, 7 AM to 5 PM">' + wind + ' ' + flag + '</td></tr>';
    }
    el('twWeek').innerHTML = '<table class="tw-table"><thead><tr><th>Day</th><th>High tide</th><th>Low tide</th><th>Wind, 7 AM to 5 PM</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }
  function render(){
    if (!el('panel-tides').classList.contains('show')) return;
    renderAlerts(); renderTiles(); renderCharts(); renderWeek();
    el('twStamp').textContent = loading ? 'Updating…' : S.at ? 'Updated ' + clock(S.at) : '';
  }

  async function load(){
    if (loading) return;
    loading = true;
    el('twRefresh').disabled = true;
    render();
    var jobs = { tides: loadTides, water: loadWater, obs: loadObs, fc: loadForecast, alerts: Q.check };
    await Promise.all(Object.keys(jobs).map(async function(k){
      try { S[k] = await jobs[k](); }
      catch (e) { console.warn('tide-wind ' + k + ':', e); S[k] = { error: true }; }
      render();
    }));
    loading = false; S.at = Date.now();
    el('twRefresh').disabled = false;
    render();
  }

  // Mobile's tape only shows on this page already, so there is nowhere to go from it.
  if (document.body.getAttribute('data-squall') !== 'page') Q.onOpen = function(){
    var boat = document.getElementById('profileView');   // Shop's boat page covers the tabs
    if (boat && boat.style.display !== 'none') window.closeBoatProfile();
    window.showTab('tides');
  };
  Q.onAlerts = function(alerts){ S.alerts = alerts; if (!loading) render(); };

  var PANEL = `
  <div class="page-head">
    <h2>Tide &amp; wind</h2>
    <span class="tw-stamp" id="twStamp"></span>
    <button class="btn small" id="twTest" style="margin:0;" title="Show a made-up warning on this screen for 30 seconds">Test warning</button>
    <button class="btn small" id="twRefresh" style="margin:0;">Refresh</button>
  </div>
  <div id="twAlerts"></div>
  <div class="tw-tiles" id="twTiles"></div>
  <section class="card tw-card">
    <h3>Tide, next 48 hours</h3>
    <div class="tw-src">Predicted by NOAA for Toms River, in feet above average low water. Wind can push the real water well above or below this.</div>
    <div class="tw-chart" id="twTideChart"></div>
  </section>
  <section class="card tw-card">
    <div class="tw-head"><h3>Wind, next 48 hours</h3>
      <div class="tw-legend"><span><i style="background:#1d5fa8"></i>Steady</span><span><i style="background:#b97d10"></i>Gusts</span></div></div>
    <div class="tw-src">National Weather Service forecast for Island Heights, in miles per hour.</div>
    <div class="tw-chart" id="twWindChart"></div>
  </section>
  <section class="card tw-card">
    <h3>Water measured, last 3 days</h3>
    <div class="tw-src" id="twWaterNote"></div>
    <div class="tw-chart" id="twWaterChart"></div>
  </section>
  <section class="card tw-card">
    <h3>The week ahead</h3>
    <div class="tw-src">Bold tides fall between 7 AM and 5 PM. “Windy” means 15 mph or more steady, or gusts of 25 or more. Thunder is shown at a 15% chance or higher.</div>
    <div id="twWeek"></div>
  </section>
`;

  var wired = false;
  window.tideWindShow_ = function(){
    if (!wired){
      wired = true;
      el('panel-tides').innerHTML = PANEL;
      el('twRefresh').onclick = load;
      el('twTest').onclick = Q.test;
      var rt = null;
      window.addEventListener('resize', function(){ clearTimeout(rt); rt = setTimeout(render, 150); });
      // keep it current while it is the tab on screen
      timer = setInterval(function(){
        if (document.hidden || !el('panel-tides').classList.contains('show')) return;
        if (Date.now() - S.at > 15 * 60000) load(); else render();
      }, 60000);
    }
    if (Date.now() - S.at > 15 * 60000) load(); else render();
  };
})();

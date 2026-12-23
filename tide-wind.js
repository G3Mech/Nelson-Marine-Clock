/* Office > Tide & wind. Read-only, straight from the public sources in the
 * browser (no Code.gs, no key, nothing about the marina's data is sent):
 *   NOAA CO-OPS  predicted high/low tides, station 8533051 (Toms River)
 *   USGS         measured water level, gauge(s) in TW_GAUGES
 *   NWS          wind observed at the nearest station, 7-day forecast, alerts
 * Each source loads on its own, so one being down leaves the others showing.
 * admin.html calls tideWindShow_() when the tab opens. */
(function(){
  'use strict';
  var SPOT = { lat: 39.939, lon: -74.1444 };                 // 12 Lake Drive, Island Heights
  var LAND = { lat: 39.9425, lon: -74.147 };                 // Island Heights, on land (see loadAlerts)
  // Sudden-wind warnings: shown across the top of every Office screen.
  var SQUALL = /^(Special Marine|Severe Thunderstorm|Tornado|Extreme Wind|Snow Squall) Warning$/;
  // Storms short of "severe" get no warning on land, only a Special Weather Statement.
  function isSquall(a){
    var text = a.description || '';
    return SQUALL.test(a.event) || (a.event === 'Special Weather Statement' && /thunderstorm|squall/i.test(text) && /wind|gust/i.test(text));
  }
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
  var TZ = 'America/New_York';
  var NOAA = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
  var USGS = 'https://api.waterdata.usgs.gov/ogcapi/v1/collections/';
  var NWS = 'https://api.weather.gov';
  var HOUR = 3600000;

  var S = { tides: null, water: null, obs: null, fc: null, alerts: null, at: 0 };
  var loading = false, timer = null;

  // ---------- small helpers ----------
  function h(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }
  function fmt(t, o){ return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: TZ }, o)).format(t); }
  function clock(t){ return fmt(t, { hour: 'numeric', minute: '2-digit' }); }
  function dayKey(t){ return fmt(t, { year: 'numeric', month: '2-digit', day: '2-digit' }); }
  function dayName(t){ var k = dayKey(t); if (k === dayKey(Date.now())) return 'Today'; if (k === dayKey(Date.now() + 24 * HOUR)) return 'Tomorrow'; return fmt(t, { weekday: 'short', month: 'short', day: 'numeric' }); }
  function localHour(t){ return Number(fmt(t, { hour: 'numeric', hourCycle: 'h23' })); }
  function ft(v){ var r = Math.round(v * 10) / 10; return (r === 0 ? 0 : r).toFixed(1) + ' ft'; }
  function compass(d){ return d == null ? '' : ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'][Math.round(d / 22.5) % 16]; }
  function miles(a, b){
    var r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) * r / 2), y = (b.lat - a.lat) * r;
    return Math.sqrt(x * x + y * y) * 3958.8;
  }
  function away(p){ return p && isFinite(p.lat) ? miles(SPOT, p).toFixed(0) + ' mi away' : ''; }
  async function getJson(url){
    var ctrl = new AbortController(), to = setTimeout(function(){ ctrl.abort(); }, 20000);
    try {
      var res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { clearTimeout(to); }
  }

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
  // The basin's own point counts as ocean waters to the Weather Service, so a
  // point on land in Island Heights is asked too, or wind, flood and storm
  // alerts for the town would be missed.
  async function loadAlerts(){
    var asks = await Promise.all([LAND, SPOT].map(function(p){
      return getJson(NWS + '/alerts/active?point=' + p.lat + ',' + p.lon);
    }));
    var seen = {}, out = [];
    asks.forEach(function(res, i){
      (res.features || []).forEach(function(f){
        if (seen[f.id]) return;
        seen[f.id] = 1;
        out.push(Object.assign({}, f.properties, { id: f.id, ocean: i === 1 && !f.geometry }));
      });
    });
    var rank = function(a){ return isSquall(a) ? 0 : a.ocean ? 2 : 1; };
    return out.sort(function(a, b){ return rank(a) - rank(b) || Date.parse(a.onset) - Date.parse(b.onset); });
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
      out += tile('Wind now (measured)', mph < 1 ? 'Calm' : mph + ' <span class="tw-unit">mph ' + h(compass(o.dir)) + '</span>',
        [o.gust != null ? 'Gusts ' + Math.round(o.gust) + ' mph' : 'No gusts reported', o.name + (o.pos ? ', ' + away(o.pos) : ''), 'Read ' + clock(o.t)]);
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
  // What kind of warning it is, from the warning's own wording: "Squall line, waterspouts, gusts to 46 mph".
  function kind(a){
    if (!isSquall(a)) return '';
    var text = (a.description || '').replace(/\s+/g, ' '), p = a.parameters || {}, out = [];
    var hazard = (/HAZARD\.\.\.(.*?)(SOURCE\.\.\.|IMPACT\.\.\.|$)/.exec(text) || [])[1] || '';
    if (/snow squall/i.test(a.event)) out.push('snow squall');
    else if (/squall|thunderstorms[^.]{0,60}along a line|line of[^.]{0,20}thunderstorms/i.test(text)) out.push('squall line');
    else if (/thunderstorm/i.test(text) && !/thunderstorm|tornado/i.test(a.event)) out.push('thunderstorm');
    if (/waterspout/i.test(hazard)) out.push('waterspouts');
    if (parseFloat(String((p.maxHailSize || [])[0]).replace(/[^0-9.]/g, '')) >= 0.75) out.push('hail');
    var gust = String((p.maxWindGust || [])[0] || /gusts?[^.]{0,30}?\d+ ?(knots|mph)/i.exec(hazard || text) || ''), n = /(\d+) ?(knots|kt|mph)/i.exec(gust);
    if (n) out.push('gusts to ' + Math.round(n[1] * (/mph/i.test(n[2]) ? 1 : 1.15078)) + ' mph');
    var line = out.join(', ');
    return line.charAt(0).toUpperCase() + line.slice(1);
  }
  function title(a){
    var name = a.event === 'Special Weather Statement' && isSquall(a) ? 'Strong storm nearby' : a.event, k = kind(a);
    return k ? name + ': ' + k : name;
  }
  function when(a){
    var from = Date.parse(a.onset || a.effective), to = Date.parse(a.ends || a.expires);
    var at = function(t){ return dayName(t).replace(/^To/, 'to') + ' ' + clock(t); };
    var end = at(to).replace(/^today /, '');
    if (from > Date.now() && to) return 'From ' + at(from) + ' until ' + end;
    return to ? 'Now until ' + end : '';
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
    var jobs = { tides: loadTides, water: loadWater, obs: loadObs, fc: loadForecast, alerts: loadAlerts };
    await Promise.all(Object.keys(jobs).map(async function(k){
      try { S[k] = await jobs[k](); if (k === 'alerts'){ alertsAt = Date.now(); renderSquall(); } }
      catch (e) { console.warn('tide-wind ' + k + ':', e); S[k] = { error: true }; }
      render();
    }));
    loading = false; S.at = Date.now();
    el('twRefresh').disabled = false;
    render();
  }

  // ---------- squall watch: runs on every Office screen while the page is open ----------
  var hushed = {}, tapeSig = '';
  // A soft siren, once for each new warning. Browsers keep a page silent
  // until someone has clicked or typed on it, so a siren due before then waits.
  var WAILS = 6, WAIL_SECONDS = 1.3, SIREN_SECONDS = WAILS * WAIL_SECONDS, wailing = null, sounded = {}, audio = null, sirenDue = false;
  function wail(ctx, at){
    var osc = ctx.createOscillator(), vol = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(600, at);
    for (var i = 0; i < WAILS; i++){
      osc.frequency.linearRampToValueAtTime(950, at + (i + 0.5) * WAIL_SECONDS);
      osc.frequency.linearRampToValueAtTime(600, at + (i + 1) * WAIL_SECONDS);
    }
    vol.gain.setValueAtTime(0, at);
    vol.gain.linearRampToValueAtTime(0.12, at + 0.15);
    vol.gain.setValueAtTime(0.12, at + SIREN_SECONDS - 0.3);
    vol.gain.linearRampToValueAtTime(0, at + SIREN_SECONDS);
    osc.connect(vol); vol.connect(ctx.destination);
    osc.start(at); osc.stop(at + SIREN_SECONDS);
    return osc;
  }
  function hush(){ sirenDue = false; if (wailing){ try { wailing.stop(); } catch (e) {} wailing = null; } }
  function siren(){
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audio = audio || new Ctx();
    sirenDue = true;
    var play = function(){ if (sirenDue && audio.state === 'running'){ hush(); wailing = wail(audio, audio.currentTime + 0.05); } };
    if (audio.state === 'running') play(); else audio.resume().then(play, function(){});
  }
  ['pointerdown', 'keydown'].forEach(function(ev){ document.addEventListener(ev, function(e){
    if (sirenDue && !(e.target.closest && e.target.closest('.sq-hide'))) siren();
  }, true); });
  function renderSquall(){
    var bar = el('squallBar');
    if (!bar) return;
    var hot = (testAlert ? [testAlert] : []).concat(ok(S.alerts) ? S.alerts : []).filter(function(a){
      return isSquall(a) && !hushed[a.id] && !(Date.parse(a.ends || a.expires) < Date.now());
    });
    var fresh = hot.filter(function(a){ return !sounded[a.id]; });
    fresh.forEach(function(a){ sounded[a.id] = 1; });
    if (!hot.length) hush();
    else if (fresh.length) siren();
    // Redraw only when the warnings change, so the tape doesn't jump back every check.
    var sig = hot.map(function(a){ return a.id + '|' + when(a); }).join();
    if (sig === tapeSig) return;
    tapeSig = sig;
    bar.classList.toggle('show', hot.length > 0);
    document.body.classList.toggle('has-squall', hot.length > 0);
    if (!hot.length){ bar.innerHTML = ''; return; }
    var icon = '<svg viewBox="0 0 24 22" aria-hidden="true"><path d="M12 1.5 23 20.5H1Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 8v6M12 16.4v1.8" stroke="currentColor" stroke-width="2.2"/></svg>';
    var once = hot.map(function(a){
      return '<span class="sq-item">' + icon + '<b>' + (a.test ? 'TEST ONLY' : 'CAUTION') + '</b></span><span class="sq-item">' + h(title(a)) + '</span><span class="sq-item sq-when">' + h(when(a)) + '</span>';
    }).join('');
    bar.innerHTML = '<span class="sq-read">' + h(hot.map(function(a){ return (a.test ? 'Test only. ' : 'Caution. ') + title(a) + '. ' + when(a); }).join('. ')) + '</span>' +
      '<div class="sq-tape" title="Open Tide &amp; wind"><div class="sq-track" aria-hidden="true"><div class="sq-half">' + once + '</div></div></div>' +
      '<button class="sq-hide" type="button">Hide</button>';
    // Fill the width with whole copies, then double it: sliding by one half loops with no seam.
    var track = bar.querySelector('.sq-track'), half = track.firstChild;
    half.innerHTML = new Array(Math.ceil(Math.max(window.innerWidth, 2600) / Math.max(200, half.offsetWidth)) + 1).join(once);
    track.appendChild(half.cloneNode(true));
    track.style.animationDuration = Math.round(half.offsetWidth / 80) + 's';   // 80px a second
    bar.querySelector('.sq-tape').onclick = function(){ window.showTab('tides'); };
    bar.querySelector('.sq-hide').onclick = function(){ hot.forEach(function(a){ hushed[a.id] = 1; }); renderSquall(); };
  }
  // "Test warning" button: a made-up warning on this screen only, gone after 30 seconds.
  var testAlert = null, testTimer = null;
  function testSquall(){
    var now = Date.now();
    clearTimeout(testTimer);
    testAlert = { test: true, id: 'test-' + now, event: 'Special Marine Warning',
      onset: new Date(now - 1000).toISOString(), ends: new Date(now + 45 * 60000).toISOString(),
      description: 'Severe thunderstorms were located along a line. HAZARD...Waterspouts and wind gusts to 40 knots. SOURCE...Test.',
      parameters: { maxWindGust: ['40 knots'] } };
    renderSquall();
    testTimer = setTimeout(function(){ testAlert = null; renderSquall(); }, 30000);
  }
  async function watchSqualls(){
    try { S.alerts = await loadAlerts(); }
    catch (e) { console.warn('tide-wind watch:', e); if (S.alerts && !(Date.now() - alertsAt < 10 * 60000)) S.alerts = { error: true }; renderSquall(); return; }
    alertsAt = Date.now();
    renderSquall();
    if (!loading) render();
  }
  var alertsAt = 0;
  watchSqualls();
  setInterval(watchSqualls, 2 * 60000);

  var wired = false;
  window.tideWindShow_ = function(){
    if (!wired){
      wired = true;
      el('twRefresh').onclick = load;
      el('twTest').onclick = testSquall;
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

/* Squall watch, shared by Office (admin.html), Shop (board.html) and Mobile's Tide & wind page. Checks the
 * National Weather Service every 2 minutes while the page is open; a squall-type
 * warning puts red caution tape across the top of the page and plays a soft siren.
 * Straight from the browser: no Code.gs, no key. Styles are in nm-squall.css.
 * Try it on any page that loads this: add #squalltest to the address. */
(function(){
  'use strict';
  var SPOT = { lat: 39.939, lon: -74.1444 };                 // 12 Lake Drive, Island Heights
  var LAND = { lat: 39.9425, lon: -74.147 };                 // Island Heights, on land (see loadAlerts)
  // Sudden-wind warnings: shown across the top of every screen.
  var SQUALL = /^(Special Marine|Severe Thunderstorm|Tornado|Extreme Wind|Snow Squall) Warning$/;
  // Storms short of "severe" get no warning on land, only a Special Weather Statement.
  function isSquall(a){
    var text = a.description || '';
    return SQUALL.test(a.event) || (a.event === 'Special Weather Statement' && /thunderstorm|squall/i.test(text) && /wind|gust/i.test(text));
  }
  var TZ = 'America/New_York';
  var NWS = 'https://api.weather.gov';
  var HOUR = 3600000;
  var alerts = null, goodAt = 0;   // a list, or { error: true }

  function h(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }
  function fmt(t, o){ return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: TZ }, o)).format(t); }
  function clock(t){ return fmt(t, { hour: 'numeric', minute: '2-digit' }); }
  function dayKey(t){ return fmt(t, { year: 'numeric', month: '2-digit', day: '2-digit' }); }
  function dayName(t){ var k = dayKey(t); if (k === dayKey(Date.now())) return 'Today'; if (k === dayKey(Date.now() + 24 * HOUR)) return 'Tomorrow'; return fmt(t, { weekday: 'short', month: 'short', day: 'numeric' }); }
  async function getJson(url){
    var ctrl = new AbortController(), to = setTimeout(function(){ ctrl.abort(); }, 20000);
    try {
      var res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { clearTimeout(to); }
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

  // ---------- squall watch: runs on every screen while the page is open ----------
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
  // A page marked data-squall="page" (Mobile) shows the tape only while Tide & wind is on screen.
  function quiet(){
    if (document.body.getAttribute('data-squall') !== 'page') return false;
    var p = document.getElementById('panel-tides');
    return !p || !p.classList.contains('show');
  }
  function renderSquall(){
    var bar = document.getElementById('squallBar');
    if (!bar){
      bar = document.createElement('div');
      bar.id = 'squallBar'; bar.className = 'squall-bar'; bar.setAttribute('role', 'alert');
      document.body.insertBefore(bar, document.body.firstChild);
    }
    var hot = (testAlert ? [testAlert] : []).concat(Array.isArray(alerts) ? alerts : []).filter(function(a){
      return !quiet() && isSquall(a) && !hushed[a.id] && !(Date.parse(a.ends || a.expires) < Date.now());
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
    var open = window.nmSquall.onOpen;
    var icon = '<svg viewBox="0 0 24 22" aria-hidden="true"><path d="M12 1.5 23 20.5H1Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 8v6M12 16.4v1.8" stroke="currentColor" stroke-width="2.2"/></svg>';
    var once = hot.map(function(a){
      return '<span class="sq-item">' + icon + '<b>' + (a.test ? 'TEST ONLY' : 'CAUTION') + '</b></span><span class="sq-item">' + h(title(a)) + '</span><span class="sq-item sq-when">' + h(when(a)) + '</span>';
    }).join('');
    bar.innerHTML = '<span class="sq-read">' + h(hot.map(function(a){ return (a.test ? 'Test only. ' : 'Caution. ') + title(a) + '. ' + when(a); }).join('. ')) + '</span>' +
      '<div class="sq-tape' + (open ? ' link" title="Open Tide &amp; wind' : '') + '"><div class="sq-track" aria-hidden="true"><div class="sq-half">' + once + '</div></div></div>' +
      '<button class="sq-hide" type="button">Hide</button>';
    // Fill the width with whole copies, then double it: sliding by one half loops with no seam.
    var track = bar.querySelector('.sq-track'), half = track.firstChild;
    half.innerHTML = new Array(Math.ceil(Math.max(window.innerWidth, 2600) / Math.max(200, half.offsetWidth)) + 1).join(once);
    track.appendChild(half.cloneNode(true));
    track.style.animationDuration = Math.round(half.offsetWidth / 80) + 's';   // 80px a second
    if (open) bar.querySelector('.sq-tape').onclick = open;
    bar.querySelector('.sq-hide').onclick = function(){ hot.forEach(function(a){ hushed[a.id] = 1; }); renderSquall(); };
  }
  // Office's "Test warning" button, or opening a page with #squalltest: a made-up warning on this screen only, gone after 30 seconds.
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
  // Fetch the alerts, update the tape, and hand back the list. One failed check keeps
  // the last good list for 10 minutes, so a blip doesn't drop a live warning.
  async function check(){
    try { alerts = await loadAlerts(); goodAt = Date.now(); }
    catch (e) {
      console.warn('squall watch:', e);
      if (!alerts || Date.now() - goodAt > 10 * 60000) alerts = { error: true };
    }
    renderSquall();
    return alerts;
  }

  window.nmSquall = { SPOT: SPOT, NWS: NWS, h: h, fmt: fmt, clock: clock, dayKey: dayKey, dayName: dayName, getJson: getJson,
    isSquall: isSquall, title: title, when: when, check: check, test: testSquall, refresh: renderSquall,
    onOpen: null,      // set by a page that has somewhere to go when the tape is clicked
    onAlerts: null };  // told after each background check
  function tick(){ if (quiet()) return; check().then(function(a){ if (window.nmSquall.onAlerts) window.nmSquall.onAlerts(a); }); }
  function start(){
    tick();
    setInterval(tick, 2 * 60000);
    if (location.hash === '#squalltest') testSquall();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

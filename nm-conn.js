/*
 * nm-conn.js -- the Connection check, shared by Shop, Office, View Work /
 * Parts and Task History. Same idea as the one built into Mobile
 * (index.html): tap the status in the corner and a pop-up shows every
 * request to the marina system since the page opened, how long each took,
 * what's waiting to save and the last problem.
 *
 * Load it in <head>, before the page's own script, so it sees every request:
 *   <script src="nm-conn.js?v=BUILD"
 *           data-badge="#statusDot"      tap target: the page's own status (optional)
 *           data-bar="1"                 or: add Mobile's status bar at the top of .frame
 *           data-queue="localStorage key of the waiting-to-save list" (optional)
 *           data-cache="localStorage key of the saved copy" (optional)
 *           data-retry="refreshData"     global function "Try now" calls (optional)
 *           data-theme="brass"></script> brass button (Office); default navy
 *
 * It only watches requests: it never changes them, retries them or touches
 * the data they carry.
 */
(function(){
  'use strict';
  var me = document.currentScript || {};
  var ds = me.dataset || {};
  var LOG = { t0: Date.now(), okAt: 0, getMs: 0, kb: 0, postMs: 0, err: '', errAt: 0, trace: [], open: {}, seq: 0, live: false, offline: false };

  function secs_(ms){ return (ms / 1000).toFixed(1) + ' s'; }
  function trace_(what){
    LOG.trace.push(secs_(Date.now() - LOG.t0) + '  ' + what);
    if (LOG.trace.length > 60) LOG.trace.shift();
    if (pop) render_();
  }
  // Only requests to the Apps Script web app (the marina system).
  function isServer_(url){ return /script\.google(usercontent)?\.com\/macros\//.test(url); }
  function describe_(url, opts){
    var method = (opts && opts.method || 'GET').toUpperCase();
    if (method === 'POST'){
      var body = String((opts && opts.body) || '');
      var action = (body.match(/"action":"([^"]+)"/) || [])[1] || 'request';
      var op = (body.match(/"op":"([^"]+)"/) || [])[1];
      // Office reads go through action "admin" with an adminGet... op.
      if (action === 'admin' && op) return { label: op, read: /^adminGet/.test(op) };
      return { label: 'save ' + action, read: false, save: true };
    }
    var a = (String(url).match(/[?&]action=(\w+)/) || [])[1] || 'request';
    return { label: a, read: a === 'getAll' || a === 'getEventLog' };
  }

  var realFetch = window.fetch;
  if (realFetch){
    window.fetch = function(input, opts){
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      if (!isServer_(url)) return realFetch.apply(this, arguments);
      var d = describe_(url, opts), t0 = Date.now(), id = ++LOG.seq;
      LOG.open[id] = { label: d.label, t0: t0 };
      updateBar_();
      var p = realFetch.apply(this, arguments);
      p.then(function(res){
        var ms = Date.now() - t0;
        trace_(d.label + ' answered in ' + secs_(ms) + ' (' + res.status + ')');
        // Read the answer from a copy, so the page still gets the original.
        var copy; try { copy = res.clone(); } catch (_){ copy = null; }
        if (!copy){ delete LOG.open[id]; updateBar_(); return; }
        copy.text().then(function(txt){
          delete LOG.open[id];
          var total = Date.now() - t0, kb = Math.round(txt.length / 1024), j = null;
          try { j = JSON.parse(txt); } catch (_){}
          var bad = !res.ok ? 'server returned ' + res.status : !j ? 'answer was not data (' + kb + ' KB)' : j.authRequired ? 'passcode not accepted' : j.error ? String(j.message || j.error) : '';
          if (bad){
            LOG.err = d.label + ': ' + bad; LOG.errAt = Date.now();
            trace_(d.label + ': ' + bad);
          } else {
            if (d.save) LOG.postMs = total;
            if (d.read){
              LOG.okAt = Date.now(); LOG.live = true; LOG.offline = false;
              if (!j.unchanged){ LOG.getMs = total; LOG.kb = kb; LOG.getLabel = d.label; }
              trace_(d.label + (j.unchanged ? ': no changes' : ' data in: ' + (kb || '<1') + ' KB, ' + secs_(total) + ' total'));
            }
          }
          updateBar_();
        }, function(){ delete LOG.open[id]; updateBar_(); });
      }, function(e){
        delete LOG.open[id];
        var aborted = e && e.name === 'AbortError';
        var m = aborted ? 'stopped after ' + secs_(Date.now() - t0) + ' (no answer)' : ((e && e.message) || 'network error') + ' after ' + secs_(Date.now() - t0);
        trace_(d.label + ': ' + m);
        LOG.err = d.label + ': ' + m; LOG.errAt = Date.now();
        if (d.read) LOG.offline = true;
        updateBar_();
      });
      return p;
    };
  }

  // ---------- status bar (pages that don't have their own) ----------
  var bar = null, barDot = null, barLabel = null;
  function makeBar_(){
    bar = document.createElement('div');
    bar.className = 'nmc-bar';
    bar.setAttribute('role', 'button');
    bar.title = 'Connection details';
    barDot = document.createElement('span'); barDot.className = 'nmc-dot connecting';
    barLabel = document.createElement('span'); barLabel.textContent = 'Connecting…';
    var hint = document.createElement('span'); hint.className = 'nmc-hint'; hint.textContent = 'Tap for details';
    bar.appendChild(barDot); bar.appendChild(barLabel); bar.appendChild(hint);
    var host = document.querySelector('.frame') || document.body;
    host.insertBefore(bar, host.firstChild);
    bar.addEventListener('click', show);
  }
  // Same wording as Mobile: "Online" only once the server has really
  // answered with data, not just because the device has signal.
  function updateBar_(){
    if (pop) render_();
    if (!bar) return;
    var off = !navigator.onLine || LOG.offline;
    var busy = Object.keys(LOG.open).length;
    barDot.className = 'nmc-dot ' + (off ? 'off' : LOG.live ? 'on' : 'connecting');
    barLabel.textContent = !navigator.onLine ? 'Offline' : LOG.offline ? 'Offline — tap Try now' : !LOG.live ? 'Connecting…' : busy ? 'Online · loading…' : 'Online';
  }
  window.addEventListener('online', updateBar_);
  window.addEventListener('offline', updateBar_);

  // ---------- the pop-up ----------
  var pop = null, timer = null;
  function el_(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function ago_(t){
    if (!t) return 'never';
    var s = Math.round((Date.now() - t) / 1000);
    return s < 60 ? s + ' s ago' : Math.round(s / 60) + ' min ago';
  }
  function store_(key){ try { return key ? localStorage.getItem(key) : null; } catch (_){ return null; } }
  function rows_(){
    var rows = [['Last good refresh', ago_(LOG.okAt)],
      ['Data load', LOG.getMs ? secs_(LOG.getMs) + ', ' + (LOG.kb || '<1') + ' KB' + (LOG.getLabel && LOG.getLabel !== 'getAll' ? ' (' + LOG.getLabel + ')' : '') : 'no answer yet'],
      ['Last save', LOG.postMs ? secs_(LOG.postMs) : '—']];
    if (ds.queue){
      var q = []; try { q = JSON.parse(store_(ds.queue) || '[]'); } catch (_){}
      rows.push(['Waiting to save', q.length ? q.length + ' (' + q.map(function(i){ return i.action; }).join(', ') + ')' : 'none']);
    }
    if (ds.cache){
      var c = store_(ds.cache);
      rows.push(['Saved copy on this device', c ? Math.round(c.length / 1024) + ' KB' : 'none']);
    }
    var open = Object.keys(LOG.open).map(function(k){ var o = LOG.open[k]; return o.label + ' ' + Math.round((Date.now() - o.t0) / 1000) + ' s'; });
    rows.push(['Waiting for an answer', open.length ? open.join(', ') : 'nothing']);
    rows.push(['Device says', navigator.onLine ? 'has signal' : 'no signal']);
    rows.push(['Last problem', LOG.err ? LOG.err + ' (' + ago_(LOG.errAt) + ')' : 'none']);
    return rows;
  }
  function render_(){
    if (!pop) return;
    var tbl = pop.querySelector('.nmc-tbl'), log = pop.querySelector('.nmc-log');
    tbl.textContent = '';
    rows_().forEach(function(r){ var row = el_('div'); row.appendChild(el_('span', '', r[0])); row.appendChild(el_('b', '', r[1])); tbl.appendChild(row); });
    var stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
    log.textContent = '';
    if (!LOG.trace.length) log.textContent = 'No requests yet';
    LOG.trace.forEach(function(t){ log.appendChild(el_('div', '', t)); });
    if (stick) log.scrollTop = log.scrollHeight;
  }
  function show(){
    if (pop) return;
    pop = el_('div', 'nmc-overlay' + (ds.theme === 'brass' ? ' nmc-brass' : ''));
    var sheet = el_('div', 'nmc-sheet');
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'Connection');
    var head = el_('div', 'nmc-head');
    head.appendChild(el_('h2', '', 'Connection'));
    var x = el_('button', 'nmc-x', '×'); x.setAttribute('aria-label', 'Close'); x.addEventListener('click', hide);
    head.appendChild(x);
    sheet.appendChild(head);
    sheet.appendChild(el_('div', 'nmc-tbl'));
    sheet.appendChild(el_('div', 'nmc-log'));
    var btns = el_('div', 'nmc-btns');
    var close = el_('button', 'nmc-btn', 'Close'); close.addEventListener('click', hide);
    var retry = el_('button', 'nmc-btn primary', 'Try now'); retry.addEventListener('click', tryNow_);
    btns.appendChild(close); btns.appendChild(retry);
    sheet.appendChild(btns);
    pop.appendChild(sheet);
    pop.addEventListener('click', function(e){ if (e.target === pop) hide(); });
    document.body.appendChild(pop);
    render_();
    var log = pop.querySelector('.nmc-log'); log.scrollTop = log.scrollHeight;
    timer = setInterval(render_, 1000);
  }
  function hide(){ if (!pop) return; clearInterval(timer); pop.remove(); pop = null; }
  function tryNow_(){
    var fn = ds.retry && window[ds.retry];
    trace_('Try now tapped');
    if (typeof fn === 'function'){ try { var r = fn(true); if (r && r.then) r.then(render_, render_); } catch (e){ trace_('Try now failed: ' + ((e && e.message) || e)); } }
    else location.reload();
  }
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') hide(); });

  function wire_(){
    if (ds.bar) makeBar_();
    if (ds.badge){
      var b = document.querySelector(ds.badge);
      if (b){ b.classList.add('nmc-tap'); b.title = 'Connection details'; b.addEventListener('click', show); }
    }
    updateBar_();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire_); else wire_();

  window.NMConn = { show: show, hide: hide, log: LOG };
})();

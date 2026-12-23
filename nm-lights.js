/* Christmas lights around the navy headers and the waffle menu.
 * They switch themselves off at midnight Eastern as December 25, 2026 ends,
 * including on screens left open overnight. After that this file and its
 * <script> tags can be deleted.
 * Drawing only: nothing here can be tapped or changes any layout. */
(function(){
  var END = Date.parse('2026-12-26T00:00:00-05:00');
  if (Date.now() >= END) return;

  // Page headers, then the full-screen menu.
  var HEADERS = '.statusbar, .yw-top, .sc-fill-head, body > header, nav.side';
  var MENU = '#menuOverlay';
  var NS = 'http://www.w3.org/2000/svg';
  var COLORS = ['#ff4d4f', '#ffc53d', '#35c46a', '#3d9bff'];

  var css = '' +
    '.nm-lights{position:absolute;left:0;top:0;margin:0;padding:0;overflow:visible;pointer-events:none;z-index:5}' +
    '.nm-lights.full{position:fixed;z-index:70}' +
    '.nm-lights .g{opacity:.55}' +
    // steps() repaints only when a set of bulbs changes, not every frame.
    '@media (prefers-reduced-motion:no-preference){' +
      '.nm-lights .g{animation:nm-twinkle 2.4s steps(1,end) infinite}' +
      '.nm-lights .g1{animation-delay:-.8s}.nm-lights .g2{animation-delay:-1.6s}}' +
    '@keyframes nm-twinkle{0%{opacity:.75}33%{opacity:.15}66%{opacity:.45}}' +
    '@media print{.nm-lights{display:none}}';
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  function el(name, attrs, parent){
    var n = document.createElementNS(NS, name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  // Strings the wire from (x1,y1) to (x2,y2). (ix,iy) points into the header:
  // the wire sags that way, and dir says whether bulbs point in (1) or out (-1).
  function run(svg, state, x1, y1, x2, y2, ix, iy, dir, s){
    var len = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    var n = Math.max(1, Math.round(len / (s > 1 ? 40 : 30)));
    var d = 'M' + x1 + ' ' + y1, i, t, x, y;
    for (i = 0; i < n; i++){
      t = (i + .5) / n;
      var e = (i + 1) / n;
      d += ' Q' + (x1 + (x2 - x1) * t + ix * 5 * s) + ' ' + (y1 + (y2 - y1) * t + iy * 5 * s) +
           ' ' + (x1 + (x2 - x1) * e) + ' ' + (y1 + (y2 - y1) * e);
    }
    el('path', { d: d, fill: 'none', stroke: '#2f7d4f', 'stroke-width': 1.5, 'stroke-linecap': 'round' }, svg);
    for (i = 0; i < n; i++){
      t = (i + .5) / n;
      x = x1 + (x2 - x1) * t + ix * 2.5 * s;
      y = y1 + (y2 - y1) * t + iy * 2.5 * s;
      var k = state.count++;
      var color = COLORS[k % COLORS.length];
      var turn = Math.atan2(-ix * dir, iy * dir) * 180 / Math.PI + (k % 2 ? 14 : -14);
      var g = el('g', { transform: 'translate(' + x + ' ' + y + ') rotate(' + turn + ') scale(' + s + ')' }, svg);
      el('circle', { 'class': 'g g' + (k % 3), cx: 0, cy: 6.5, r: 8, fill: 'url(#' + state.id + (k % COLORS.length) + ')' }, g);
      el('rect', { x: -2, y: -.5, width: 4, height: 3.5, rx: 1, fill: '#1f5c39' }, g);
      el('path', { d: 'M-1.8 3C-4.2 5.5-3.4 9 0 11.5C3.4 9 4.2 5.5 1.8 3Z', fill: color }, g);
      el('ellipse', { cx: -1.2, cy: 5.8, rx: .7, ry: 1.6, fill: '#fff', opacity: .7 }, g);
    }
  }

  var uid = 0;
  function draw(host, svg, full){
    var w = full ? window.innerWidth : host.clientWidth;
    var h = full ? window.innerHeight : host.offsetHeight;
    var key = w + 'x' + h;
    if (svg.getAttribute('data-size') === key) return;
    svg.setAttribute('data-size', key);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!w || !h) return;
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    var state = { count: 0, id: 'nml' + (++uid) + '-' };
    var defs = el('defs', {}, svg);
    COLORS.forEach(function(c, i){
      var rg = el('radialGradient', { id: state.id + i }, defs);
      el('stop', { offset: '0', 'stop-color': c, 'stop-opacity': 1 }, rg);
      el('stop', { offset: '1', 'stop-color': c, 'stop-opacity': 0 }, rg);
    });
    // Small bulbs on the thin Mobile status bar so they stay off its text.
    // A tall sidebar (Office) gets small ones too, kept inside its edges.
    var side = !full && h > w;
    var s = full ? 1.1 : h < 50 ? .6 : side ? .7 : 1.1;
    var m = 2;
    run(svg, state, m, m, w - m, m, 0, 1, 1, s);
    run(svg, state, w - m, m, w - m, h - m, -1, 0, 1, s);
    run(svg, state, w - m, h - m, m, h - m, 0, -1, (full || side) ? 1 : -1, s);
    run(svg, state, m, h - m, m, m, 1, 0, 1, s);
  }

  var made = [];
  function hang(host, full){
    var svg = el('svg', { 'class': 'nm-lights' + (full ? ' full' : ''), 'aria-hidden': 'true', focusable: 'false' });
    var cs = getComputedStyle(host);
    if (!full){
      if (cs.position === 'static') host.style.position = 'relative';
      // Without this, page content could paint over the bulbs that hang below.
      if (getComputedStyle(host).zIndex === 'auto') host.style.zIndex = 6;
      // The border is part of the header, so measure from its outer edge.
      svg.style.left = '-' + cs.borderLeftWidth;
      svg.style.top = '-' + cs.borderTopWidth;
    }
    host.appendChild(svg);
    var redraw = function(){ draw(host, svg, full); };
    var ro = window.ResizeObserver ? new ResizeObserver(redraw) : null;
    if (ro) ro.observe(host);
    window.addEventListener('resize', redraw);
    redraw();
    made.push({ host: host, svg: svg, redraw: redraw, ro: ro });
  }

  function unhang(x){
    if (x.ro) x.ro.disconnect();
    window.removeEventListener('resize', x.redraw);
    x.svg.remove();
  }

  // Yard Walk and the full-screen slip chart build their headers only when
  // opened, so new headers get their lights as they appear.
  function scan(){
    made = made.filter(function(x){
      if (!x.host.isConnected){ unhang(x); return false; }
      if (x.svg.parentNode !== x.host) x.host.appendChild(x.svg);
      return true;
    });
    Array.prototype.forEach.call(document.querySelectorAll(HEADERS), function(h){
      if (!made.some(function(x){ return x.host === h; })) hang(h, false);
    });
  }

  function start(){
    scan();
    var menu = document.querySelector(MENU);
    if (menu) hang(menu, true);

    var queued = false;
    var watch = new MutationObserver(function(){
      if (queued) return;
      queued = true;
      requestAnimationFrame(function(){ queued = false; if (Date.now() < END) scan(); });
    });
    watch.observe(document.body, { childList: true, subtree: true });

    var timer;
    function check(){
      if (Date.now() < END) return;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      watch.disconnect();
      made.forEach(unhang);
      made = [];
      style.remove();
    }
    // Checked against the clock, because a sleeping tablet stalls long timers.
    timer = setInterval(check, 15000);
    document.addEventListener('visibilitychange', check);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

// Shared slip chart scenery: water behind the docks, grey rocks on the land side.
// Pages call nmSlipScenery_() and put the result first inside the .slip-chart-canvas.marina element.
// Coordinates are in map cells: x = column, y = row (the map is 50 columns x 21 rows; column 33 is the wide lift-well column).
(function(){
  var PAD = { l: 70, r: 84, t: 16, b: 80 };
  var COLS_W = 2586, ROWS_H = 1256;                       // size of the grid itself
  var W, H, PT;
  // PT(col, row) turns a point of the landscape map (in cells) into pixels on the canvas.
  function setup(port){
    if (!port){
      W = PAD.l + COLS_W + PAD.r; H = PAD.t + ROWS_H + PAD.b;
      PT = function(c, r){ return [c <= 33 ? PAD.l + (c - 1) * 50 : c <= 34 ? PAD.l + 1600 + (c - 33) * 140 : PAD.l + 1740 + (c - 34) * 50, PAD.t + (r - 1) * 60]; };
    } else {
      // Portrait (Mobile): the same map turned a quarter turn, so its top is the top of the screen.
      W = PAD.t + ROWS_H + PAD.b; H = PAD.r + COLS_W + PAD.l;
      var py = function(f){ return f <= 18 ? PAD.r + (f - 1) * 50 : f <= 19 ? PAD.r + 850 + (f - 18) * 140 : PAD.r + 990 + (f - 19) * 50; };
      PT = function(c, r){ return [PAD.t + (r - 1) * 60, py(52 - c)]; };
    }
  }
  function rng(seed){ return function(){ seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // The water outline (the Sluethway water stops at the bottom of S1, per Gordon Dec 21). Points marked 1 are free shoreline (drawn rough); the rest sit flush under a dock.
  var WATER = [
    [50.2,-3,0],[21.1,-3,0],[21.1,3.1,0],[1.15,3.1,0],[1.15,18.95,0],[23.9,18.95,0],[23.9,16.0,0],[25.1,16.0,1],[25.1,20.9,0],
    [26.0,20.9,0],[26.0,21.0,0],[28.0,21.0,0],[28.0,20.9,0],[29.05,20.9,0],[29.05,16.0,0],[33.0,16.0,1],[34.05,16.0,0],[34.05,15.1,0],[50.2,15.1,0]
  ];
  function outline(){
    var r = rng(7), pts = [];
    for (var i = 0; i < WATER.length; i++){
      var a = WATER[i], b = WATER[(i + 1) % WATER.length];
      var p1 = PT(a[0], a[1]), p2 = PT(b[0], b[1]), x1 = p1[0], y1 = p1[1], x2 = p2[0], y2 = p2[1];
      pts.push([x1, y1]);
      if (b[2]){
        var n = Math.max(1, Math.round(Math.hypot(x2 - x1, y2 - y1) / 30));
        for (var k = 1; k < n; k++){ var t = k / n; pts.push([x1 + (x2 - x1) * t + (r() - .5) * 22, y1 + (y2 - y1) * t + (r() - .5) * 22]); }
      }
    }
    return pts;
  }
  function inside(p, x, y){ var c = false; for (var i = 0, j = p.length - 1; i < p.length; j = i++){ if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; } return c; }
  window.nmSlipScenery_ = function(port){
    setup(!!port);
    var pts = outline(), d = 'M' + pts.map(function(p){ return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join('L') + 'Z';
    var r = rng(21), rocks = '', n = 0;
    while (n < 520){
      var x = r() * W, y = r() * H;
      if (inside(pts, x, y)) continue;
      var big = r() < .35, s = big ? 26 + r() * 30 : 10 + r() * 16, k = 6 + Math.floor(r() * 3), sh = r(), q = [], tq = [];
      var fill = sh < .3 ? '#666c72' : sh < .65 ? '#7f858b' : '#979da3';
      for (var i = 0; i < k; i++){ var an = i / k * 6.2832 + r() * .5, rr = s * (.65 + r() * .45); q.push([Math.cos(an) * rr, Math.sin(an) * rr * .75]); }
      rocks += '<g transform="translate(' + x.toFixed(0) + ' ' + y.toFixed(0) + ') rotate(' + Math.floor(r() * 360) + ')">' +
        '<polygon points="' + q.map(function(p){ return p[0].toFixed(0) + ',' + p[1].toFixed(0); }).join(' ') + '" fill="' + fill + '" stroke="#464b50" stroke-width="2" stroke-linejoin="round"/>' +
        '<polygon points="' + q.slice(0, 3).map(function(p){ return (p[0] * .7).toFixed(0) + ',' + (p[1] * .7).toFixed(0); }).join(' ') + ' 0,0" fill="#fff" fill-opacity=".16"/>' +
        '<polyline points="' + (q[3][0] * .2).toFixed(0) + ',' + (q[3][1] * .2).toFixed(0) + ' ' + (q[4][0] * .8).toFixed(0) + ',' + (q[4][1] * .8).toFixed(0) + '" stroke="#3b4044" stroke-opacity=".5" stroke-width="1.5" fill="none"/></g>';
      n++;
    }
    // Painted back to front (land, rocks, water, shoreline) so nothing needs a clip or a blur filter: those cost more
    // the further the chart is zoomed in. The soft shoreline glow is a stack of see-through strokes, widest first.
    var glow = [[54,.013],[48,.017],[42,.027],[36,.04],[30,.055],[24,.07],[18,.09],[12,.09],[6,.06]].map(function(g){ return '<path d="' + d + '" stroke-width="' + g[0] + '" stroke-opacity="' + g[1] + '"/>'; }).join('');
    return '<svg class="nm-scenery" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="nmW" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + H + '"><stop offset="0" stop-color="#7fb6dc"/><stop offset="1" stop-color="#4f93c4"/></linearGradient>' +
      '<pattern id="nmWave" width="90" height="34" patternUnits="userSpaceOnUse"><path d="M0 17Q22 7 45 17T90 17" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="2.5"/></pattern></defs>' +
      '<rect width="' + W + '" height="' + H + '" fill="#6c7278"/>' + rocks +
      '<path d="' + d + '" fill="url(#nmW)"/><path d="' + d + '" fill="url(#nmWave)"/>' +
      '<g fill="none" stroke="#d8f0fb">' + glow + '</g>' +
      '<path d="' + d + '" fill="none" stroke="#e9f7fd" stroke-opacity=".9" stroke-width="3"/></svg>';
  };
  window.NM_SLIP_PAD_ = PAD;
})();

// Shared pinch / wheel zoom and drag-to-pan for every slip chart.
// Changing CSS zoom lays out and repaints the whole chart (scenery, slips, boats), far too slow to do on every
// finger move. So while zooming we only scale what is already drawn (a transform), then set the real zoom once
// when the fingers lift or the wheel stops, which draws it sharp again.
// vp = the scrolling box, cv = the chart inside it. window.scTurn_ is set when Mobile turns the chart sideways.
function mapZoomInit_(vp, cv, getFit, onZoom){
  if (vp._mz){ vp._mz.fit = getFit; vp._mz.onZoom = onZoom; return; }
  const mz = vp._mz = { fit: getFit, onZoom, sup: false };
  const pts = new Map(); let one = null, two = null, moved = false, live = null, wheelTimer = 0;
  const z0 = () => parseFloat(cv.style.zoom) || 1;
  // Screen point and chart corner, both measured along the scrolling box's own axes (it may be turned).
  const local = (x, y) => { const r = vp.getBoundingClientRect(), tn = window.scTurn_ || 0; return tn === 1 ? { x: y - r.top, y: r.right - x } : tn === -1 ? { x: r.bottom - y, y: x - r.left } : { x: x - r.left, y: y - r.top }; };
  const corner = () => { const c = cv.getBoundingClientRect(), tn = window.scTurn_ || 0; return tn === 1 ? local(c.right, c.top) : tn === -1 ? local(c.left, c.bottom) : local(c.left, c.top); };
  const begin = () => {
    const r = vp.getBoundingClientRect(), c = cv.getBoundingClientRect(), tn = window.scTurn_ || 0;
    const o = corner(), s = (tn ? r.height : r.width) / (vp.offsetWidth || 1);   // screen px per scroll px
    const centred = getComputedStyle(vp).display === 'flex';
    live = { z0: z0(), z: z0(), o, p: { x: o.x, y: o.y }, s, centred,
      w: tn ? c.height : c.width, h: tn ? c.width : c.height, vw: vp.clientWidth * s, vh: vp.clientHeight * s,
      mx: centred ? 0 : Math.max(0, o.x + vp.scrollLeft * s), my: centred ? 0 : Math.max(0, o.y + vp.scrollTop * s) };
    cv.style.transformOrigin = '0 0'; cv.style.willChange = 'transform';
    // How far a 1px translate really moves the chart (zoom scales it, and browsers differ).
    cv.style.transform = 'translate(100px,0px)';
    live.unit = (corner().x - o.x) / 100 || 1;
    cv.style.transform = '';
  };
  // Keep the chart inside what could be scrolled to, so nothing jumps when the zoom is set for real.
  const clamp = (p, size, view, margin) => size + margin * 2 > view ? Math.min(margin, Math.max(view - margin - size, p)) : (live.centred ? (view - size) / 2 : margin);
  // Zoom to z, moving the chart point that was at `from` to `to`.
  const zoomTo = (z, to, from) => {
    z = Math.max(mz.fit() * 0.85, Math.min(3, z));
    if (!live){ if (Math.abs(z - z0()) < 0.001) return; begin(); }
    // Zooming far out uncovers more and more of a chart drawn at the old, big size: redraw it smaller part way.
    else if (z / live.z0 < 0.4){ commit(); begin(); }
    const L = live, step = z / L.z, k = z / L.z0;
    L.p = { x: clamp(to.x - (from.x - L.p.x) * step, L.w * k, L.vw, L.mx * k), y: clamp(to.y - (from.y - L.p.y) * step, L.h * k, L.vh, L.my * k) };
    L.z = z;
    cv.style.transform = 'translate(' + (L.p.x - L.o.x) / L.unit + 'px,' + (L.p.y - L.o.y) / L.unit + 'px) scale(' + k + ')';
  };
  const commit = () => {
    clearTimeout(wheelTimer);
    if (!live) return;
    const L = live; live = null;
    cv.style.transform = cv.style.transformOrigin = cv.style.willChange = '';
    cv.style.zoom = String(L.z);
    const n = corner();
    vp.scrollLeft += (n.x - L.p.x) / L.s; vp.scrollTop += (n.y - L.p.y) / L.s;
    if (mz.onZoom) mz.onZoom(L.z);
  };
  const dist = () => { const a = [...pts.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1; };
  const mid = () => { const a = [...pts.values()]; return local((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2); };
  // One finger on a boat that can be dragged belongs to the boat (Mobile's boats are locked until the padlock is opened).
  // Every other touch moves the chart, and two fingers always zoom, even on boats: zoomed in, boats fill the screen.
  const dragsBoat = t => !!(t.closest && t.closest('.mm-slip[data-boat], .mm-boat')) && window.scUnlocked_ !== false;
  vp.addEventListener('pointerdown', e => {
    commit();
    if (e.isPrimary){ pts.clear(); one = two = null; moved = false; }   // a new touch: forget any finger whose lift was missed
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1 && dragsBoat(e.target)) return;
    if (pts.size === 1){ one = { sx: e.clientX, sy: e.clientY, sl: vp.scrollLeft, st: vp.scrollTop }; moved = false; }
    else if (pts.size === 2){ two = { d: dist(), z: z0(), m: mid() }; moved = true; try{ pts.forEach((v, id) => vp.setPointerCapture(id)); }catch(_){} }
  });
  vp.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2 && two){ const m = mid(); zoomTo(two.z * dist() / two.d, m, two.m); two.m = m; }
    else if (pts.size === 1 && one){
      const dx = e.clientX - one.sx, dy = e.clientY - one.sy;
      if (!moved && Math.hypot(dx, dy) > 8){ moved = true; try{ vp.setPointerCapture(e.pointerId); }catch(_){} }
      if (moved){ const tn = window.scTurn_ || 0, qx = tn === 1 ? dy : (tn === -1 ? -dy : dx), qy = tn === 1 ? -dx : (tn === -1 ? dx : dy); vp.scrollLeft = one.sl - qx; vp.scrollTop = one.st - qy; }
    }
  });
  const up = e => {
    if (!pts.delete(e.pointerId)) return;
    if (moved){ mz.sup = true; setTimeout(() => { mz.sup = false; }, 60); }
    if (pts.size < 2){ commit(); two = null; }
    if (pts.size === 1){ const p = [...pts.values()][0]; one = { sx: p.x, sy: p.y, sl: vp.scrollLeft, st: vp.scrollTop }; }
    if (pts.size === 0){ one = null; moved = false; }
  };
  vp.addEventListener('pointerup', up); vp.addEventListener('pointercancel', up);
  vp.addEventListener('click', e => { if (mz.sup){ e.stopPropagation(); e.preventDefault(); } }, true);
  vp.addEventListener('wheel', e => {
    e.preventDefault();
    const at = local(e.clientX, e.clientY);
    zoomTo((live ? live.z : z0()) * Math.exp(-e.deltaY / (e.ctrlKey ? 300 : 500)), at, at);
    clearTimeout(wheelTimer); wheelTimer = setTimeout(commit, 160);
  }, { passive: false });
}

// Put the spot matching `sel` in the middle of the scrolling box, and keep it there while the box changes size
// (going full screen, phone toolbars hiding), until someone touches the chart. Pass no `sel` to stop.
function nmCenterOn_(vp, sel){
  if (!vp._ctr){
    const c = vp._ctr = { sel: '' };
    c.go = () => {
      const e = c.sel && vp.offsetWidth && vp.querySelector(c.sel); if (!e) return;
      const v = vp.getBoundingClientRect(), r = e.getBoundingClientRect(), tn = window.scTurn_ || 0, s = (tn ? v.height : v.width) / vp.offsetWidth || 1;
      const dx = (r.left + r.right - v.left - v.right) / 2 / s, dy = (r.top + r.bottom - v.top - v.bottom) / 2 / s;
      vp.scrollLeft += tn === 1 ? dy : tn === -1 ? -dy : dx; vp.scrollTop += tn === 1 ? -dx : tn === -1 ? dx : dy;
    };
    const stop = () => { c.sel = ''; };
    vp.addEventListener('pointerdown', stop, true); vp.addEventListener('wheel', stop, { capture: true, passive: true });
    if (window.ResizeObserver) new ResizeObserver(c.go).observe(vp);
  }
  vp._ctr.sel = sel || ''; vp._ctr.go();
}

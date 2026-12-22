// Shared slip chart scenery: water behind the docks, grey rocks on the land side.
// Pages call nmSlipScenery_() and put the result first inside the .slip-chart-canvas.marina element.
// Coordinates are in map cells: x = column, y = row (the map is 50 columns x 21 rows).
// Column widths must match the grid templates in slip-chart.css.
(function(){
  var PAD = { l: 70, r: 84, t: 16, b: 80 };
  var GAP = 4, COLS = [];
  for (var ci = 1; ci <= 50; ci++) COLS.push(ci === 24 ? 78 : ci === 33 ? 184 : (ci >= 5 && ci <= 22) || (ci >= 29 && ci <= 32) || (ci >= 34 && ci <= 49) ? 56 : 46);   // 24 = B5 and Dock 9, 33 = lift well with its tracks and docks, 56 = room for catwalks
  var COLS_W = COLS.reduce(function(a, w){ return a + w + GAP; }, -GAP), ROWS_H = 1256;   // size of the grid itself
  // Distance from the grid's edge to cell position f (1 = start of the first cell). Past either end, cells are the usual size.
  function along(cols, f){
    var x = 0, i = 1;
    for (; i <= 50 && f >= i + 1; i++) x += cols[i - 1] + GAP;
    return x + (f - i) * ((i >= 1 && i <= 50 && f > 1 ? cols[i - 1] : 46) + GAP);
  }
  var W, H, PT;
  // PT(col, row) turns a point of the landscape map (in cells) into pixels on the canvas.
  function setup(port){
    if (!port){
      W = PAD.l + COLS_W + PAD.r; H = PAD.t + ROWS_H + PAD.b;
      PT = function(c, r){ return [PAD.l + along(COLS, c), PAD.t + (r - 1) * 60]; };
    } else {
      // Portrait (Mobile): the same map turned a quarter turn, so its top is the top of the screen.
      W = PAD.t + ROWS_H + PAD.b; H = PAD.r + COLS_W + PAD.l;
      var turned = COLS.slice().reverse();
      PT = function(c, r){ return [PAD.t + (r - 1) * 60, PAD.r + along(turned, 52 - c)]; };
    }
  }
  function rng(seed){ return function(){ seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // The water outline (the Sluethway water stops at the bottom of S1, per Gordon Dec 21). Points marked 1 are free shoreline (drawn rough); the rest sit flush under a dock.
  var WATER = [
    [54,-3,0],[24.07,-3,0],[24.07,3.1,0],[1.15,3.1,0],[1.15,18.95,0],[23.9,18.95,0],[23.9,15.25,0],[25.1,15.25,0],[25.1,20.9,0],
    [26.0,20.9,0],[26.0,21.0,0],[28.0,21.0,0],[28.0,20.9,0],[29.05,20.9,0],[29.05,15.0,0],[33.05,15.0,1],[33.05,16.0,0],[34.05,16.0,0],[34.05,15.1,0],[50.2,15.1,0],
    [50.2,2.5,0],[54,2.5,0]
  ];
  // The beach to the right of Dock 2, from Dock 1 (which cuts it off from the channel) running down past its end to the edge of the map.
  var SAND = [[50.2,2.5,0],[50.2,15.4,0],[51.2,17.2,1],[53.5,18.6,1],[53.5,2.5,0]];
  function outline(shape, seed){
    var r = rng(seed), pts = [];
    for (var i = 0; i < shape.length; i++){
      var a = shape[i], b = shape[(i + 1) % shape.length];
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
  function path(p){ return 'M' + p.map(function(q){ return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + 'Z'; }
  // Small rocks packed over the land. They are joined into a few shapes per 100px block, so thousands of rocks stay cheap to draw.
  function rocksSvg(water, sand){
    var r = rng(21), cell = 24, grid = {}, blocks = {}, FILL = ['#666c72', '#7f858b', '#979da3'], tries = W * H / 90;
    for (var n = 0; n < tries; n++){
      var x = r() * W, y = r() * H, s = r() < .22 ? 13 + r() * 9 : 5 + r() * 7, sh = r(), rot = r() * 6.2832, k = 6 + Math.floor(r() * 3);
      if (inside(water, x, y) || inside(sand, x, y)) continue;
      var gx = Math.floor(x / cell), gy = Math.floor(y / cell), hit = false;
      for (var ix = gx - 2; ix <= gx + 2 && !hit; ix++) for (var iy = gy - 2; iy <= gy + 2 && !hit; iy++){
        var l = grid[ix + ',' + iy]; if (l) for (var m = 0; m < l.length; m++) if (Math.hypot(l[m][0] - x, l[m][1] - y) < (l[m][2] + s) * .86){ hit = true; break; }
      }
      if (hit) continue;
      (grid[gx + ',' + gy] = grid[gx + ',' + gy] || []).push([x, y, s]);
      var q = [], c = Math.cos(rot), t = Math.sin(rot);
      for (var i = 0; i < k; i++){ var an = i / k * 6.2832 + r() * .5, rr = s * (.7 + r() * .4), px = Math.cos(an) * rr, py = Math.sin(an) * rr * .8; q.push([px * c - py * t, px * t + py * c]); }
      var at = function(p, f){ return (x + p[0] * f).toFixed(1) + ' ' + (y + p[1] * f).toFixed(1); };
      var id = Math.floor(x / 100) + ',' + Math.floor(y / 100), bl = blocks[id] = blocks[id] || ['', '', '', '', ''];
      bl[sh < .3 ? 0 : sh < .65 ? 1 : 2] += 'M' + q.map(function(p){ return at(p, 1); }).join('L') + 'Z';
      bl[3] += 'M' + at(q[0], .7) + 'L' + at(q[1], .7) + 'L' + at(q[2], .7) + 'L' + at([0, 0], 0) + 'Z';
      if (s > 9) bl[4] += 'M' + at(q[3], .2) + 'L' + at(q[4], .8);
    }
    return '<g stroke="#464b50" stroke-width="1.3" stroke-linejoin="round">' + Object.keys(blocks).map(function(b){
      return blocks[b].slice(0, 3).map(function(d, i){ return d ? '<path d="' + d + '" fill="' + FILL[i] + '"/>' : ''; }).join('') +
        '<path d="' + blocks[b][3] + '" fill="#fff" fill-opacity=".16" stroke="none"/>' + (blocks[b][4] ? '<path d="' + blocks[b][4] + '" fill="none" stroke="#3b4044" stroke-opacity=".5" stroke-width="1"/>' : '');
    }).join('') + '</g>';
  }
  function sandSvg(sand){
    var r = rng(5), dots = ['', '', ''], d = path(sand);
    for (var i = 0; i < 150; i++) dots[i % 3] += 'M' + (2 + r() * 116).toFixed(1) + ' ' + (2 + r() * 116).toFixed(1) + 'h.01';
    return '<path d="' + d + '" fill="#e6d2a2" stroke="#c9b27d" stroke-width="5" stroke-linejoin="round"/><path d="' + d + '" fill="url(#nmSand)"/>|' +
      '<pattern id="nmSand" width="120" height="120" patternUnits="userSpaceOnUse"><path d="M0 34q30 -9 60 0t60 0M0 92q30 9 60 0t60 0" fill="none" stroke="#cdb581" stroke-opacity=".55" stroke-width="2"/><g fill="none" stroke-linecap="round">' +
      '<path d="' + dots[0] + '" stroke="#b79a62" stroke-width="2"/><path d="' + dots[1] + '" stroke="#fff5d8" stroke-width="2.4"/><path d="' + dots[2] + '" stroke="#cbb07a" stroke-width="3"/></g></pattern>';
  }
  var cache = {};   // the scenery never changes, and pages redraw the chart often
  window.nmSlipScenery_ = function(port){
    port = !!port;
    return cache[port] || (cache[port] = draw(port));
  };
  function draw(port){
    setup(port);
    var pts = outline(WATER, 7), d = path(pts), beach = outline(SAND, 11), rocks = rocksSvg(pts, beach), sand = sandSvg(beach).split('|');
    // Painted back to front (land, rocks, water, shoreline) so nothing needs a clip or a blur filter: those cost more
    // the further the chart is zoomed in. The soft shoreline glow is a stack of see-through strokes, widest first.
    var glow = [[54,.013],[48,.017],[42,.027],[36,.04],[30,.055],[24,.07],[18,.09],[12,.09],[6,.06]].map(function(g){ return '<path d="' + d + '" stroke-width="' + g[0] + '" stroke-opacity="' + g[1] + '"/>'; }).join('');
    return '<svg class="nm-scenery" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="nmW" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + H + '"><stop offset="0" stop-color="#7fb6dc"/><stop offset="1" stop-color="#4f93c4"/></linearGradient>' +
      '<pattern id="nmWave" width="90" height="34" patternUnits="userSpaceOnUse"><path d="M0 17Q22 7 45 17T90 17" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="2.5"/></pattern>' + sand[1] + '</defs>' +
      '<rect width="' + W + '" height="' + H + '" fill="#666c72"/>' + rocks + sand[0] +
      '<path d="' + d + '" fill="url(#nmW)"/><path d="' + d + '" fill="url(#nmWave)"/>' +
      '<g fill="none" stroke="#d8f0fb">' + glow + '</g>' +
      '<path d="' + d + '" fill="none" stroke="#e9f7fd" stroke-opacity=".9" stroke-width="3"/></svg>';
  }
  // Slips along each dock, from Gordon's yard walk (Dec 21 2026). Numbers are slip numbers in the Slips sheet, in map order
  // (left to right, or top to bottom). 'w' is a catwalk (half as long as the slip, with a separate piling in the water at the slip's tip, per Gordon Dec 22), 'side' a slip lying along the dock.
  // x runs fill columns c to c2; y runs start at row r (or end at row r2). dock = the side of the slips the dock is on.
  var RUNS = [
    { x: 1, c: 34, c2: 49, r: 12, dock: 'end', items: [7, 8, 'w', 9, 10, 'w', 11, 12, 'w', 13, 14, 'w', 15, 16, 'w', 17, 18, 'w', 19, 20, 'w', 21, 22] },                         // Dock 3: A1-A16
    { x: 1, c: 29, c2: 32, r: 11, dock: 'end', items: [26, 'w', 25, 24, 'w', 23] },                                                                                            // Dock 6: B4-B1
    { x: 1, c: 5, c2: 22, r: 16, dock: 'end', items: ['w', 28, 'w', 29, 30, 'w', 31, 32, 'w', 33, 34, 'w', 35, 36, 'w', 37, 38, 'w', 39, 40, 'w', 41, 42, 'w', 43, 44] },         // Dock 11: B22-B6
    { x: 1, c: 5, c2: 23, r: 4, dock: 'start', items: ['w', 65, 59, 'w', 58, 57, 'w', 56, 55, 'w', 54, 53, 'w', 52, 51, 'w', 50, 49, 'w', 48, 47, 'w', 46, 45, 'w', 'side', 27] },   // Dock 12: C17-C1 (the corner by Dock 13 is open water)
    { r2: 13, c: 2, dock: 'start', items: ['w', 60, 61, 'w', 62, 63, 'w', 64, 'w'] },                                                                                         // Dock 13: C18-C22
    { r: 3, c: 48, dock: 'end', items: [1, 'w', 2, 3, 'w', 4, 5, 'w', 6, 'w'] }                                                                                               // Dock 2: A22-A17
  ];
  var WALK = 20, SIDE_W = 146, SIDE_H = 76, ROW = 56, places = {};
  function layout(port){
    if (places[port]) return places[port];
    var out = { slips: {}, walks: '' };
    RUNS.forEach(function(run){
      var it = run.items.filter(function(i){ return i !== 'side'; }), side = run.items.indexOf('side') >= 0 ? it[it.length - 1] : 0;
      var len, depth, slip, gaps = 0, walks = 0, slips = 0;
      it.forEach(function(i, k){ if (typeof i === 'string') walks++; else if (i !== side) slips++; if (k) gaps += typeof i === 'number' && typeof it[k - 1] === 'number' ? 4 : 2; });
      if (run.x){ len = 0; for (var c = run.c; c <= run.c2; c++) len += COLS[c - 1] + GAP; len -= GAP; depth = 2 * ROW + GAP; slip = (len - walks * WALK - gaps - (side ? SIDE_W : 0)) / slips; }
      else { slip = ROW; len = slips * ROW + walks * WALK + gaps; depth = COLS[run.c - 1] + COLS[run.c] + GAP; }
      // Turned, the map's right side is the top of the page, so y runs have their dock on the opposite side.
      var dock = !run.x && port ? (run.dock === 'end' ? 'start' : 'end') : run.dock;
      // y runs cover whole rows; one that ends at row r2 is pushed to the bottom of them.
      var rows = run.x ? 2 : Math.ceil((len + GAP) / (ROW + GAP)), r = run.r || run.r2 - rows + 1, pos = run.r2 ? rows * (ROW + GAP) - GAP - len : 0;
      var cs = run.x ? run.c2 - run.c + 1 : 2, area = port ? { r: 52 - run.c - cs, c: r, rs: cs, cs: rows } : { r: r, c: run.c, rs: rows, cs: cs };
      it.forEach(function(i, k){
        if (k) pos += typeof i === 'number' && typeof it[k - 1] === 'number' ? 4 : 2;
        var walk = typeof i === 'string', w = walk ? WALK : i === side ? SIDE_W : slip;
        // d = how far it reaches out from the dock. Catwalks also cross the small gap to the dock.
        var d = walk ? depth / 2 + GAP : i === side ? SIDE_H : depth, o = dock === 'end' ? depth - d + (walk ? GAP : 0) : walk ? -GAP : 0;
        // Along the dock (a) and out from it (o), as x/y on the page. Turned, x runs go bottom to top.
        var a = run.x && port ? len - pos - w : pos, flat = !!run.x === !port;
        // Along the page's x axis when the run is flat; the depth then runs down the page.
        var css = ';justify-self:start;align-self:start;box-sizing:border-box;' + (flat ? 'margin:' + o.toFixed(1) + 'px 0 0 ' + a.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;height:' + d.toFixed(1) + 'px' : 'margin:' + a.toFixed(1) + 'px 0 0 ' + o.toFixed(1) + 'px;width:' + d.toFixed(1) + 'px;height:' + w.toFixed(1) + 'px');
        if (walk) out.walks += '<div class="mm-catwalk' + (flat ? ' v' : '') + ' from-' + dock + '" style="grid-row:' + area.r + ' / span ' + area.rs + ';grid-column:' + area.c + ' / span ' + area.cs + css + ';--tip:' + (depth / 2).toFixed(1) + 'px"></div>';
        else out.slips[i] = { r: area.r, c: area.c, rs: area.rs, cs: area.cs, css: css };
        pos += w;
      });
    });
    return places[port] = out;
  }
  // Where a slip goes on the chart's grid, or undefined for the ones each page places itself (B5 and the Crane Well).
  window.nmSlipPlace_ = function(num, port){ return layout(!!port).slips[num]; };
  window.nmCatwalks_ = function(port){ return layout(!!port).walks; };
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

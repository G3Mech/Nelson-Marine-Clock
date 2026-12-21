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
    [26.0,20.9,0],[26.0,21.0,0],[28.0,21.0,0],[28.0,20.9,0],[29.05,20.9,0],[29.05,14.1,0],[33.0,14.1,0],[33.0,16.0,0],[34.05,16.0,0],[34.05,15.1,0],[50.2,15.1,0]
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
    var land = 'M-200 -300H' + (W + 200) + 'V' + (H + 300) + 'H-200Z' + d;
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
    return '<svg class="nm-scenery" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="nmW" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb6dc"/><stop offset="1" stop-color="#4f93c4"/></linearGradient>' +
      '<pattern id="nmWave" width="90" height="34" patternUnits="userSpaceOnUse"><path d="M0 17Q22 7 45 17T90 17" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="2.5"/></pattern>' +
      '<clipPath id="nmLand"><path clip-rule="evenodd" d="' + land + '"/></clipPath>' +
      '<filter id="nmBlur" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="9"/></filter></defs>' +
      '<rect width="' + W + '" height="' + H + '" fill="url(#nmW)"/><rect width="' + W + '" height="' + H + '" fill="url(#nmWave)"/>' +
      '<g clip-path="url(#nmLand)"><rect x="-200" y="-300" width="' + (W + 400) + '" height="' + (H + 600) + '" fill="#6c7278"/>' + rocks + '</g>' +
      '<path d="' + d + '" fill="none" stroke="#d8f0fb" stroke-opacity=".75" stroke-width="16" filter="url(#nmBlur)" clip-path="url(#nmWaterOnly)"/>' +
      '<path d="' + d + '" fill="none" stroke="#e9f7fd" stroke-opacity=".9" stroke-width="3"/></svg>';
  };
  window.NM_SLIP_PAD_ = PAD;
})();

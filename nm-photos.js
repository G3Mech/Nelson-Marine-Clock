// Photos, shared by Mobile (index.html) and Shop (board.html): the tiles, the
// list of a boat's photos grouped by job, and the full-screen viewer.
// The page hands NMPhotos.init() its own data and save calls.
(function(){
  let cfg = null, boatId = null, shownId = null, shownAt = 0, mode = '', sig = '', el = null, askEl = null;

  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const A = s => E(JSON.stringify(String(s == null ? '' : s)));
  const svg = (d, n) => '<svg width="' + (n || 22) + '" height="' + (n || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  const IC = {
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    prev: '<path d="M15 6l-6 6 6 6"/>',
    next: '<path d="M9 6l6 6-6 6"/>',
    grid: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    check: '<path d="M5 13l4 4L19 7"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    image: '<path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4"/><circle cx="15.5" cy="9" r="1.2"/>',
    job: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    boat: '<path d="M3 15h18l-2.5 5h-13zM12 3v12M12 4l6 8h-6"/>'
  };

  // Drive serves any width from the same file: small for tiles, full for the viewer.
  const size = (url, w) => /drive\.google\.com\/thumbnail/.test(url || '') ? url.replace(/([?&]sz=)w\d+/, '$1w' + w) : url;
  const boatOf = id => ((cfg.data() || {}).boats || []).find(b => b.boatId === id);
  const isHero = p => { const b = boatOf(p.boatId); return !!b && b.thumbnailPhotoId === p.photoId; };
  const find = id => ((cfg.data() || {}).photos || []).find(p => p.photoId === id);

  // A boat's photos, grouped by the job they belong to, newest first.
  function groups(id){
    const all = ((cfg.data() || {}).photos || []).filter(p => p.boatId === id).slice().reverse(), by = new Map();
    all.forEach(p => {
      const name = p.taskId ? cfg.taskName(p.taskId) : '';
      const key = name ? p.taskId : '';
      if (!by.has(key)) by.set(key, { key, name: name || 'Boat', list: [] });
      by.get(key).list.push(p);
    });
    return Array.from(by.values());
  }
  // The order the viewer steps through: the same as the list.
  const ordered = id => groups(id).reduce((a, g) => a.concat(g.list), []);

  function day(p){
    const d = new Date(p.uploadedAt || '');
    if (!p.uploadedAt || isNaN(d)) return '';
    return d.toLocaleDateString('en-US', d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  }

  // One square tile. opts.badge adds the job/boat mark, for lists that are not already grouped.
  function tile(p, opts){
    opts = opts || {};
    const hero = isHero(p), d = opts.badge ? '' : day(p);
    return '<button type="button" class="nmp-tile' + (hero ? ' is-boat' : '') + '" onclick="NMPhotos.open(' + A(p.photoId) + ')" aria-label="Photo' + (d ? ', ' + E(d) : '') + '">' +
      '<img src="' + E(size(p.url, 400)) + '" alt="" loading="lazy">' +
      (opts.badge ? '<span class="nmp-badge' + (p.taskId ? ' job' : '') + '">' + svg(p.taskId ? IC.job : IC.boat, 14) + '</span>' : '') +
      (hero ? '<span class="nmp-star" title="Boat photo">' + svg(IC.star, 14) + '</span>' : '') +
      (d ? '<span class="nmp-date">' + E(d) + '</span>' : '') + '</button>';
  }
  function listHtml(id){
    const gs = groups(id);
    if (!gs.length) return '<div class="nmp-none">No photos yet.</div>';
    return gs.map(g => '<section class="nmp-group"><h3>' + svg(g.key ? IC.job : IC.boat, 16) + '<span>' + E(g.name) + '</span><small>' + g.list.length + '</small></h3>' +
      '<div class="nmp-grid">' + g.list.map(p => tile(p)).join('') + '</div></section>').join('');
  }

  // ---------- full screen ----------
  const signature = () => ordered(boatId).map(p => p.photoId + (isHero(p) ? '*' : '') + (p.taskId ? cfg.taskName(p.taskId) : '')).join('|') + '#' + cfg.boatName(boatId);

  function root(){
    if (el) return el;
    el = document.createElement('div');
    el.className = 'nmv';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Photos');
    el.tabIndex = -1;
    el.addEventListener('click', onClick);
    document.body.appendChild(el);
    return el;
  }
  const btn = (act, cls, html, label) => '<button type="button" class="' + cls + '" data-act="' + act + '"' + (label ? ' aria-label="' + label + '" title="' + label + '"' : '') + '>' + html + '</button>';
  const head = (title, sub, extra) => '<header class="nmv-head"><div class="nmv-titles"><div class="nmv-title">' + E(title) + '</div><div class="nmv-sub">' + sub + '</div></div>' +
    (extra || '') + btn('close', 'nmv-round', svg(IC.x), 'Close') + '</header>';

  function draw(){
    const list = ordered(boatId);
    sig = signature();
    if (mode === 'all' || !list.length){
      mode = 'all';
      const old = el.querySelector('.nmv-list'), top = old ? old.scrollTop : 0;
      root().innerHTML = head(cfg.boatName(boatId), list.length + (list.length === 1 ? ' photo' : ' photos')) +
        '<div class="nmv-list"><div class="nmv-wrap">' + listHtml(boatId) + '</div></div>' +
        '<footer class="nmv-actions">' + btn('add', 'nmv-btn primary', svg(IC.plus) + 'Add photo') + '</footer>';
      el.querySelector('.nmv-list').scrollTop = top;
      return;
    }
    let i = list.findIndex(p => p.photoId === shownId);
    if (i < 0) i = Math.min(shownAt, list.length - 1);
    const p = list[i];
    shownId = p.photoId; shownAt = i;
    const hero = isHero(p);
    const job = p.taskId ? cfg.taskName(p.taskId) : '';
    const sub = ['<b>' + E(job || 'Boat') + '</b>', E(day(p)), E(p.employee || '')].filter(Boolean).join(' · ');
    root().innerHTML = head(cfg.boatName(boatId), sub, '<span class="nmv-count">' + (i + 1) + ' of ' + list.length + '</span>' + btn('all', 'nmv-round', svg(IC.grid), 'All photos')) +
      '<div class="nmv-stage"><div class="nmv-msg">Loading…</div><img class="nmv-img" alt="Photo" draggable="false">' +
        (list.length > 1 ? btn('prev', 'nmv-arrow left', svg(IC.prev, 28), 'Previous photo') + btn('next', 'nmv-arrow right', svg(IC.next, 28), 'Next photo') : '') + '</div>' +
      (p.caption ? '<div class="nmv-caption">' + E(p.caption) + '</div>' : '') +
      (list.length > 1 ? '<div class="nmv-strip">' + list.map(x => '<button type="button" data-act="go" data-id="' + E(x.photoId) + '"' + (x.photoId === p.photoId ? ' class="on" aria-current="true"' : '') + ' aria-label="Show this photo"><img src="' + E(size(x.url, 160)) + '" alt="" loading="lazy"></button>').join('') + '</div>' : '') +
      '<footer class="nmv-actions">' +
        btn('hero', 'nmv-btn' + (hero ? ' is' : ' primary'), svg(hero ? IC.check : IC.star) + (hero ? 'Boat photo' : 'Set as boat photo')) +
        btn('add', 'nmv-btn', svg(IC.plus) + 'Add') +
        btn('delete', 'nmv-btn danger', svg(IC.trash) + 'Delete') +
      '</footer>';
    const stage = el.querySelector('.nmv-stage'), img = stage.querySelector('.nmv-img'), msg = stage.querySelector('.nmv-msg');
    img.onload = () => { msg.style.display = 'none'; };
    img.onerror = () => { msg.textContent = 'Couldn’t load this photo. Check the connection.'; img.style.display = 'none'; };
    img.src = size(p.url, 1600);
    gestures(stage, img);
    const strip = el.querySelector('.nmv-strip'), on = strip && strip.querySelector('.on');
    if (on) strip.scrollLeft = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2;
    if (list.length > 1) [list[(i + 1) % list.length], list[(i + list.length - 1) % list.length]].forEach(x => { new Image().src = size(x.url, 1600); });
  }

  // Swipe for the next photo; tap to zoom in (hull numbers, serial plates), drag to look around.
  function gestures(stage, img){
    let zoom = 1, x = 0, y = 0, start = null;
    const place = () => {
      const mx = Math.max(0, (img.offsetWidth * zoom - stage.clientWidth) / 2), my = Math.max(0, (img.offsetHeight * zoom - stage.clientHeight) / 2);
      x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y));
      img.style.transform = zoom === 1 ? '' : 'translate(' + x + 'px,' + y + 'px) scale(' + zoom + ')';
      stage.classList.toggle('zoomed', zoom !== 1);
    };
    stage.onpointerdown = e => {
      if (e.target.closest('button')) return;
      start = { px: e.clientX, py: e.clientY, x, y, moved: false, onImg: e.target === img };
      try{ stage.setPointerCapture(e.pointerId); }catch(_){}
    };
    stage.onpointermove = e => {
      if (!start) return;
      const dx = e.clientX - start.px, dy = e.clientY - start.py;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) start.moved = true;
      if (zoom !== 1){ x = start.x + dx; y = start.y + dy; place(); }
    };
    stage.onpointerup = e => {
      if (!start) return;
      const s = start, dx = e.clientX - s.px, dy = e.clientY - s.py;
      start = null;
      if (zoom === 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) return step(dx < 0 ? 1 : -1);
      if (s.moved || !s.onImg) return;
      if (zoom === 1){
        const r = stage.getBoundingClientRect();
        zoom = 2.5; x = -(e.clientX - r.left - r.width / 2) * (zoom - 1); y = -(e.clientY - r.top - r.height / 2) * (zoom - 1);
      } else { zoom = 1; x = 0; y = 0; }
      place();
    };
    stage.onpointercancel = () => { start = null; };
  }

  function step(by){
    const list = ordered(boatId);
    if (mode !== 'one' || list.length < 2) return;
    shownAt = (list.findIndex(p => p.photoId === shownId) + by + list.length) % list.length;
    shownId = list[shownAt].photoId;
    draw();
  }

  async function onClick(e){
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, p = find(shownId);
    if (act === 'close') close();
    else if (act === 'prev') step(-1);
    else if (act === 'next') step(1);
    else if (act === 'go'){ shownId = b.dataset.id; draw(); }
    else if (act === 'all'){ mode = 'all'; draw(); }
    else if (act === 'add'){ const id = boatId; close(); cfg.add(id); }
    else if (act === 'hero' && p && !isHero(p)) cfg.setBoatPhoto(p);
    else if (act === 'delete' && p){
      if (!await (cfg.ask || ask)('Delete this photo?', 'This can’t be undone.', 'Delete')) return;
      cfg.remove(p);
    }
  }

  function show(){
    const e = root();
    draw();
    e.classList.add('show');
    e.focus({ preventScroll: true });
  }
  function open(photoId){
    const p = find(photoId);
    if (!p) return;
    boatId = p.boatId; shownId = photoId; mode = 'one';
    show();
  }
  function gallery(id){ boatId = id; mode = 'all'; show(); }
  function close(){
    if (!el) return;
    el.classList.remove('show');
    el.innerHTML = '';
    mode = '';
  }
  const isOpen = () => !!(el && el.classList.contains('show'));
  // Called when the page redraws: only rebuild if these photos changed (keeps the zoom).
  function refresh(){ if (isOpen() && signature() !== sig) draw(); }

  // A yes/no pop-up, for pages without their own. With no "yes" it is a plain notice.
  function ask(title, detail, yes){
    if (askEl) askEl.done(false);
    return new Promise(res => {
      const ov = document.createElement('div');
      ov.className = 'nmp-ask';
      ov.innerHTML = '<div class="nmp-askbox" role="alertdialog" aria-modal="true"><h2>' + E(title) + '</h2>' + (detail ? '<p>' + E(detail) + '</p>' : '') +
        '<div>' + (yes ? '<button type="button" class="no">Cancel</button>' : '') + '<button type="button" class="yes">' + E(yes || 'OK') + '</button></div></div>';
      ov.done = ok => { askEl = null; ov.remove(); res(ok); };
      ov.onclick = e => {
        if (e.target === ov || e.target.classList.contains('no')) ov.done(false);
        else if (e.target.classList.contains('yes')) ov.done(true);
      };
      document.body.appendChild(ov);
      askEl = ov;
      ov.querySelector('.yes').focus({ preventScroll: true });
    });
  }

  document.addEventListener('keydown', e => {
    if (askEl){ if (e.key === 'Escape') askEl.done(false); return; }
    if (!isOpen() || (cfg.busy && cfg.busy())) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  });

  window.NMPhotos = { init: c => { cfg = c; }, open, gallery, close, refresh, tile, listHtml, size, ask, icon: (n, s) => svg(IC[n], s) };
})();

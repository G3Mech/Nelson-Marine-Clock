/* A boat's engine: the button on the boat page and the engine's own page behind it.
 * Shared by Shop, Mobile and Office.
 *
 * The first engine's name is in the Boats tab's `engine` column (what the old one-line field
 * saved). Everything else is JSON in `engineInfo`: a list with one entry per engine.
 */
window.NMEngine = (function(){
  const MAX = 3;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const str = v => String(v == null ? '' : v).trim();
  const why = err => 'Not saved: ' + (err && err.message ? err.message : err);
  // Our own drawing of a V engine, front on: air cleaner, valve covers, crank pulley, manifolds, oil pan.
  const ICON = '<svg class="nme-icon" viewBox="0 0 96 80" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' +
    '<g fill="currentColor" stroke="none"><rect x="31" y="2" width="34" height="11" rx="3"/><rect x="2" y="11" width="24" height="12" rx="3" transform="rotate(-42 14 17)"/>' +
    '<rect x="70" y="11" width="24" height="12" rx="3" transform="rotate(42 82 17)"/><circle cx="48" cy="52" r="4.2"/></g>' +
    '<path d="M40 13v6M56 13v6M19.5 21.5l4 4M76.5 21.5l-4 4M39 27h18"/>' +
    '<path d="M31 19h34q3 0 5 2l9 11q2 3 .5 6L69 62q-1.5 4-5 4H32q-3.5 0-5-4L16.5 38q-1.5-3 .5-6l9-11q2-2 5-2zM35 67v6q0 4 4 4h18q4 0 4-4v-6"/>' +
    '<circle cx="48" cy="52" r="9.5"/><path d="M35 38l6.5 7M61 38l-6.5 7" stroke-width="7"/><path d="M14 44C3 47 3 65 19 65M82 44c11 3 11 21-5 21" stroke-width="7"/></svg>';
  // What the Edit pop-up asks for. Code.gs keeps the same keys (ENGINE_FIELDS_).
  // [key, label, longest, example or choices]
  const GROUPS = [
    ['', [['name', 'Make and model', 60, 'e.g. Yamaha F150'], ['serial', 'Serial number', 40], ['hours', 'Engine hours', 8]]],
    ['Basics', [['year', 'Year', 4], ['fuel', 'Fuel', 0, ['Gas', 'Diesel']], ['cooling', 'Cooling', 0, ['Raw water', 'Freshwater']]]],
    ['Fluids', [['oil', 'Oil type', 40], ['oilQty', 'Oil amount', 20], ['coolant', 'Coolant', 40], ['gearOil', 'Gear oil', 40]]],
    ['Transmission and prop', [['gearbox', 'Transmission', 60], ['ratio', 'Ratio', 20], ['shaft', 'Shaft', 30], ['prop', 'Prop', 40]]],
    ['Battery', [['battery', 'Battery', 40], ['batterySwitch', 'Switch location', 60]]],
    ['Manual', [['manual', 'Link to the manual', 400]]]
  ];
  const KEYS = GROUPS.flatMap(g => g[1].map(x => x[0])).concat(['hoursAt', 'notes']);
  const has = e => KEYS.some(k => k !== 'hoursAt' && e[k]) || e.parts.length > 0 || e.service.length > 0 || e.photos.length > 0;
  const rows = v => (Array.isArray(v) ? v : []).filter(Boolean);
  function tidy(e){
    const out = {}; KEYS.forEach(k => { out[k] = str(e && e[k]); });
    out.parts = rows(e && e.parts).map(p => ({ what: str(p.what), number: str(p.number) })).filter(p => p.what || p.number);
    out.service = rows(e && e.service).map(x => ({ what: str(x.what), date: str(x.date), hours: str(x.hours) })).filter(x => x.what && x.date);
    out.photos = rows(e && e.photos).map(str);
    return out;
  }

  // What was just saved from this page. The Sheet's answer can be a minute behind, and every save
  // sends the whole list, so building the next one on old data would undo the last one.
  const mine = {}, HOLD_MS = 90000;
  function current(boat){
    const m = mine[boat.boatId];
    if (m && m.until && Date.now() > m.until){ delete mine[boat.boatId]; return boat; }
    return m ? m.cells : boat;
  }
  function list(boat){
    const b = current(boat);
    let info = [];
    try{ const v = JSON.parse(b.engineInfo || '[]'); if (Array.isArray(v)) info = v; }catch(e){}
    if (!info.length) info = [{}];
    return info.map((e, i) => tidy(i ? e : Object.assign({}, e, { name: b.engine }))).filter(has);
  }
  // Only what's filled in, so the Sheet's cell stays short.
  const slim = e => Object.fromEntries(Object.entries(e).filter(([, v]) => v.length));

  const num = h => isFinite(Number(h)) ? Number(h).toLocaleString('en-US') : h;
  // A plain date ("2025-10-14") is that day here, not midnight in London.
  const dateOf = d => new Date(/^\d{4}-\d\d-\d\d$/.test(d) ? d + 'T12:00' : d);
  function day(d, short){
    const x = dateOf(d); if (isNaN(x)) return '';
    return x.toLocaleDateString('en-US', Object.assign({ month: 'short', day: 'numeric' }, short && x.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }));
  }
  const isoDay = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

  // ---------- the button on the boat page ----------
  // open: what a tap runs ('' when there's nothing to open).
  function section(boat, open){
    const engines = list(boat);
    if (!open && !engines.length) return '';
    const names = engines.map(e => '<b>' + esc(e.name || 'Engine') + '</b>').join('');
    return '<button type="button" class="nme' + (engines.length ? '' : ' nme-none') + '"' + (open ? ' onclick="' + open + '"' : ' disabled') + '>' +
      '<span class="nme-label">' + (engines.length > 1 ? 'Engines' : 'Engine') + '</span>' + ICON + '<span class="nme-names">' + (names || '+ Add') + '</span></button>';
  }

  // One full-width button (Mobile): icon, title, then each engine's name and hours.
  function rowButton(boat, open){
    const engines = list(boat);
    if (!open && !engines.length) return '';
    const lines = engines.map(e => '<span>' + esc([e.name || 'Engine', e.hours ? num(e.hours) + '\u00a0hrs' : ''].filter(Boolean).join(' · ')) + '</span>').join('');
    return '<button type="button" class="nme-row1"' + (open ? ' onclick="' + open + '"' : ' disabled') + '>' + ICON +
      '<span class="nme-lines"><b>' + (engines.length > 1 ? 'Engine Profiles' : 'Engine Profile') + '</b>' + (lines || '<span class="nme-add">+ Add engine</span>') + '</span><i></i></button>';
  }

  // What a wide card shows (Shop): the icon, the name and what a mechanic asks for first.
  // Two or three engines share the width, so each gets less.
  function summary(boat, tasks, entries){
    const engines = list(boat), e = engines[0], hrs = x => x.hours ? num(x.hours) + ' hrs' : '';
    if (engines.length > 1) return { count: engines.length, html: '<div class="nme-sum">' + ICON + engines.map(x => '<div class="nme-each"><b>' + esc(x.name || 'Engine') + '</b>' +
      [x.serial ? 'S/N ' + x.serial : '', hrs(x), [x.oil, x.oilQty].filter(Boolean).join(', ')].filter(Boolean).map(t => '<span>' + esc(t) + '</span>').join('') + '</div>').join('') + '</div>' };
    if (!e) return { count: 0, html: '' };
    const oil = lastDone(e, tasks || [], true).find(x => x.what === 'Oil change');
    const more = [['Last oil change', oil ? day(oil.date) : ''], ['Oil', [e.oil, e.oilQty].filter(Boolean).join(', ')], ['Year', e.year], ['Fuel', e.fuel], ['Cooling', e.cooling], ['Transmission', e.gearbox]].filter(x => x[1]).slice(0, 1);
    const facts = [['Serial number', e.serial || '—'], ['Engine hours', e.hours ? num(e.hours) : '—'], ['Total Service Hours', hrsOf(crewTime(tasks || [], entries).total)]].concat(more);
    return { count: 1, html: '<div class="nme-sum">' + ICON + '<div class="nme-main"><b>' + esc(e.name || 'Engine') + '</b><dl>' + facts.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>').join('') + '</dl></div></div>' };
  }

  // ---------- the engine's page ----------
  // Jobs that are engine work, by the words in their names.
  const WORK = /\b(engines?|motor|oil|fuel|impeller|antifreeze|coolant|belts?|spark ?plugs?|raw water|exhaust|alternator|starter|injectors?|thermostat|lower unit|outdrive|transmission|winteri[sz]e)\b/i;
  const NOT_WORK = /fresh ?water|holding|head\b|bottom/i;
  const isWork = name => WORK.test(name || '') && !NOT_WORK.test(name || '');
  // The crew's own time on the boat's engine jobs, in minutes: Recorded Times for finished jobs (so the
  // Office's corrections count), and what's on the clock so far for open ones, as of their last pause.
  function crewTime(tasks, entries){
    const by = {}, job = {};
    tasks.forEach(t => { job[t.taskId] = t; if (t.status !== 'done' && isWork(t.name)) by[t.taskId] = (Number(t.accumulatedMs) || 0) / 60000; });
    (entries || []).forEach(x => {
      const t = job[x.taskId]; // a reopened job is already counted above
      if ((!t || t.status === 'done') && isWork(t ? t.name : x.taskName)) by[x.taskId] = (by[x.taskId] || 0) + (Number(x.durationMin) || 0);
    });
    return { by, total: Object.values(by).reduce((n, m) => n + m, 0) };
  }
  const hrsOf = min => (min > 0 && min < 6 ? 'Under 0.1' : (Math.round(min / 6) / 10).toLocaleString('en-US')) + (Math.round(min / 6) === 10 ? ' hr' : ' hrs');
  // Service that comes round again, and how a finished job's name shows it was done.
  const SERVICE = [
    ['Oil change', n => /\boil\b/.test(n.replace(/gear oil|lower unit oil|oil (filter|leak|pan|cooler|pressure|sender|pump)/g, ''))],
    ['Fuel filter', n => /fuel filter/.test(n)], ['Impeller', n => /impeller/.test(n)], ['Gear oil', n => /gear (oil|lube)|lower unit oil/.test(n)],
    ['Belt', n => /\bbelts?\b/.test(n)], ['Spark plugs', n => /spark ?plug/.test(n)], ['Antifreeze', n => /antifreeze/.test(n)], ['Zinc', () => false]
  ];
  const ONLY_LOOKED = /^\s*(check|inspect|diagnose|repair|order|quote)\b/i;
  const COMMON = ['Oil filter', 'Fuel filter', 'Impeller', 'Belt', 'Zinc', 'Spark plugs'];
  let page = null, at = 0, opts = null, drawn = '';

  // o.get(): what to show now, or null once the boat is gone: { boat, tasks (all of the boat's jobs), used (parts
  // logged on it), photos, entries (Recorded Times for this boat), canEdit, full (this Code.gs keeps more than the name) }. o.save(patch): sends it, a promise.
  // o.changed(): redraw the page underneath. o.upload(jpeg as base64), when photos can be added here: a promise of { photoId }.
  function open(o){
    opts = o; at = 0;
    const v = o.get(); if (!v) return;
    if (list(v.boat).length) show(); else if (v.canEdit) edit(0);
  }
  function show(){
    page = document.createElement('dialog');
    page.className = 'nme-page';
    page.dataset.nodirty = '';
    page.addEventListener('close', function(){ this.remove(); if (page === this) page = null; });
    page.addEventListener('click', tap);
    document.body.appendChild(page);
    drawn = ''; draw();
    page.showModal();
  }
  function refresh(){ if (page) draw(); }

  // Saves go one after another, each built on the one before.
  let line = Promise.resolve();
  function change(fn){
    const v = opts.get(); if (!v) return Promise.reject(new Error('This boat is no longer in the list.'));
    const o = opts, id = v.boat.boatId, engines = list(v.boat), was = mine[id];
    fn(engines);
    const kept = engines.filter(has), engine = kept.length ? kept[0].name : '';
    const patch = v.full ? { engine, engines: kept.map(slim) } : { engine };
    const m = mine[id] = { cells: { engine, engineInfo: v.full ? (kept.length ? JSON.stringify(kept.map(slim)) : '') : v.boat.engineInfo }, until: 0 };
    o.changed(); refresh();
    const sent = line.then(() => o.save(patch));
    line = sent.catch(() => {});
    return sent.then(() => { m.until = Date.now() + HOLD_MS; }, err => {
      if (mine[id] === m){ if (was) mine[id] = Object.assign(was, { until: Date.now() + HOLD_MS }); else delete mine[id]; }
      o.changed(); refresh();
      throw err;
    });
  }
  const quietly = p => p.catch(err => alert(why(err)));

  // The last time each service was done: what's been logged here, or a finished job if that's newer.
  // With two engines a job doesn't say which one it was, so only what's logged counts.
  function lastDone(e, tasks, only){
    const by = {};
    const add = x => { const k = x.what.toLowerCase(), old = by[k]; if (!old || dateOf(x.date) > dateOf(old.date) || (x.n != null && isoDay(dateOf(x.date)) === isoDay(dateOf(old.date)))) by[k] = x; };
    if (only) tasks.filter(t => t.status === 'done' && t.completedAt && !ONLY_LOOKED.test(t.name || '')).forEach(t => {
      const name = String(t.name || '').toLowerCase();
      SERVICE.forEach(([what, test]) => { if (test(name)) add({ what, date: t.completedAt, hours: '' }); });
    });
    e.service.forEach((x, n) => add(Object.assign({ n }, x)));
    return Object.values(by).filter(x => !isNaN(dateOf(x.date))).sort((a, b) => dateOf(b.date) - dateOf(a.date));
  }
  const btn = (what, text) => '<button type="button" data-do="' + what + '">' + text + '</button>';
  const xBtn = (what, n, name) => '<button type="button" class="nme-x" data-do="' + what + '" data-n="' + n + '" aria-label="Remove ' + esc(name) + '">&times;</button>';
  const row = (main, sub, right) => '<div class="nme-row"><div><b>' + main + '</b>' + (sub || '') + '</div>' + (right || '') + '</div>';
  const box = (cls, title, button, body) => '<section class="nme-card ' + cls + '"><div class="nme-head"><span>' + title + '</span>' + (button || '') + '</div><div class="nme-body">' + body + '</div></section>';
  const none = text => '<div class="nme-empty">' + text + '</div>';
  const thumb = (url, w) => /drive\.google\.com\/thumbnail/.test(url || '') ? url.replace(/([?&]sz=)w\d+/, '$1w' + w) : url;
  const link = u => { const x = /^https?:\/\//i.test(u) ? u : 'https://' + u; try{ return new URL(x).href; }catch(e){ return ''; } };

  function details(e, full, crew){
    if (!full) return '';
    const fact = (label, value) => value ? '<div class="nme-fact"><span>' + label + '</span><b>' + esc(value) + '</b></div>' : '';
    const hours = e.hours ? num(e.hours) + (e.hoursAt ? ' · ' + day(e.hoursAt, true) : '') : '';
    return GROUPS.map(([title, fields]) => {
      const body = fields.map(([k, label]) => k === 'name' ? '' : k === 'manual' ? (e.manual && link(e.manual) ? '<a class="nme-manual" href="' + esc(link(e.manual)) + '" target="_blank" rel="noopener">Open the manual</a>' : '')
        : k === 'hours' ? fact(label, hours) + crew : k === 'oilQty' && e.oil ? '' : k === 'oil' && e.oil ? fact('Oil', [e.oil, e.oilQty].filter(Boolean).join(', ')) : fact(label, e[k])).join('');
      return body && title && title !== 'Manual' ? '<h4>' + title + '</h4>' + body : body;
    }).join('');
  }
  function draw(){
    const v = opts.get(), engines = v ? list(v.boat) : [];
    if (!engines.length){ page.close(); return; }
    at = Math.min(at, engines.length - 1);
    const e = engines[at], can = v.canEdit, more = can && v.full, tasks = v.tasks || [];
    const last = lastDone(e, tasks, engines.length === 1).map(x => {
      const ago = x.hours && e.hours && Number(e.hours) >= Number(x.hours) ? num(Number(e.hours) - Number(x.hours)) + ' hrs ago' : '';
      return row(esc(x.what), '<span>' + esc([day(x.date), x.hours ? num(x.hours) + ' hrs' : '', ago].filter(Boolean).join(' · ')) + '</span>', more && x.n != null ? xBtn('unservice', x.n, x.what) : '');
    }).join('');
    const time = crewTime(tasks, v.entries);
    const work = tasks.filter(t => isWork(t.name))
      .sort((a, b) => (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0) || String(b.completedAt || '').localeCompare(String(a.completedAt || '')));
    const jobs = work.map(t => row(esc(t.name), '<span>' + esc((t.status === 'done' ? day(t.completedAt) || 'Done' : 'Open') + (time.by[t.taskId] ? ' · ' + hrsOf(time.by[t.taskId]) : '')) + '</span>')).join('');
    const parts = e.parts.map((p, i) => row(esc(p.what || p.number), p.what && p.number ? '<span class="nme-sn">' + esc(p.number) + '</span>' : '', more ? xBtn('unpart', i, p.what || p.number) : '')).join('');
    const pics = e.photos.map(id => (v.photos || []).find(p => p.photoId === id)).filter(Boolean);
    const photos = pics.map(p => '<button type="button" class="nme-photo" data-do="photo" data-id="' + esc(p.photoId) + '"><img src="' + esc(thumb(p.url, 400)) + '" alt="Engine photo"></button>').join('');
    const html = '<div class="nme-top"><span>Engine Profile · ' + esc(v.boat.boatName || v.boat.model || '') + '</span>' +
        (more && engines.length < MAX ? '<button type="button" class="nme-new" data-do="new">+ Engine</button>' : '') + '<button type="button" class="nme-close" data-do="close" aria-label="Close">&times;</button></div>' +
      (engines.length > 1 ? '<div class="nme-tabs">' + engines.map((x, i) => '<button type="button" data-do="tab" data-n="' + i + '"' + (i === at ? ' class="on" aria-current="true"' : '') + '>' + esc(x.name || 'Engine ' + (i + 1)) + '</button>').join('') + '</div>' : '') +
      '<div class="nme-cols' + (v.full ? '' : ' two') + '">' +
        '<div class="nme-col">' + box('grow', 'Details', can ? btn('edit', 'Edit') : '', '<div class="nme-about">' + ICON + '<h2>' + esc(e.name || 'Engine') + '</h2></div>' + details(e, v.full,
          // Jobs don't say which engine they were for.
          '<div class="nme-fact"><span>Total Service Hours' + (engines.length > 1 ? ', all engines' : '') + '</span><b>' + hrsOf(time.total) + '</b></div>')) + '</div>' +
        '<div class="nme-col">' +
          (v.full ? box('grow', 'Last serviced', more ? btn('service', '+ Log service') : '', last || none('Nothing logged yet.')) : '') +
          box('grow', 'Engine work · ' + work.length, '', jobs || none('None yet.')) + '</div>' +
        (v.full ? '<div class="nme-col">' +
          box('grow', 'Parts it takes · ' + e.parts.length, more ? btn('part', '+ Add part') : '', parts || none('No parts listed.')) +
          box('grow', 'Notes', more ? btn('notes', e.notes ? 'Edit' : '+ Add note') : '', e.notes ? '<div class="nme-notes">' + esc(e.notes) + '</div>' : none('No notes yet.')) +
          box('', 'Photos · ' + pics.length, more ? btn('addphoto', '+ Add photo') : '', photos ? '<div class="nme-photos">' + photos + '</div>' : none('No photos yet.')) + '</div>' : '') +
      '</div>';
    if (html === drawn) return;
    drawn = html;
    const spot = Array.from(page.querySelectorAll('.nme-body'), b => b.scrollTop), top = page.scrollTop;
    page.innerHTML = html;
    page.querySelectorAll('.nme-body').forEach((b, i) => { b.scrollTop = spot[i] || 0; });
    page.scrollTop = top;
  }
  function tap(ev){
    const b = ev.target.closest('button[data-do]'); if (!b) return;
    const v = opts.get(), e = v && list(v.boat)[at], n = Number(b.dataset.n), i = at;
    if (!e || b.dataset.do === 'close'){ page.close(); return; }
    ({
      tab: () => { at = n; drawn = ''; draw(); page.scrollTop = 0; },
      edit: () => edit(at),
      new: () => edit(list(v.boat).length),
      service: () => logService(e),
      part: () => addPart(v, e),
      notes: () => editNotes(e.notes),
      addphoto: () => addPhoto(v, e),
      photo: () => viewPhoto(v, b.dataset.id),
      unpart: () => { const p = e.parts[n]; if (confirm('Remove ' + (p.what || p.number) + ' from this engine?')) quietly(change(all => { all[i].parts.splice(n, 1); })); },
      unservice: () => { const x = e.service[n]; if (confirm('Remove ' + x.what + ', ' + day(x.date) + '?')) quietly(change(all => { all[i].service.splice(n, 1); })); }
    })[b.dataset.do]();
  }

  // ---------- pop-ups ----------
  // A save that fails brings the pop-up back with what they typed.
  const input = (name, label, value, extra) => '<label><span>' + label + '</span><input name="' + name + '" autocomplete="off" value="' + esc(value || '') + '"' + (extra || '') + '></label>';
  function dialog(html, problem, wide){
    const d = document.createElement('dialog');
    d.className = 'nme-box' + (wide ? ' wide' : '');
    d.dataset.nodirty = '';
    d.innerHTML = '<form><div class="nme-scroll">' + html + '</div><div class="nme-err" role="alert">' + esc(problem || '') + '</div>' +
      '<div class="nme-btns"><button type="button" class="nme-cancel">Cancel</button><button type="submit" class="nme-save">Save</button></div></form>';
    document.body.appendChild(d);
    d.querySelector('.nme-cancel').onclick = () => d.close();
    d.addEventListener('close', () => d.remove());
    d.showModal();
    return d;
  }
  const values = d => Object.fromEntries(Array.from(new FormData(d.querySelector('form'))).map(([k, x]) => [k, String(x).trim()]));
  const plainHours = h => String(h || '').replace(/[,\s]|h(ou)?rs?\.?$/gi, '');
  const badHours = h => h && !(Number(h) >= 0);
  const engineName = i => { const v = opts.get(), e = v && list(v.boat)[i]; return esc(e && e.name || 'Engine'); };

  // Engines already on other boats, by model. What the model decides is kept where the boats agree;
  // serial number, hours, transmission and the like belong to the one engine.
  const SHARED = ['fuel', 'cooling', 'oil', 'oilQty', 'coolant', 'manual'];
  const plain = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const agreed = all => all.length && all.every(x => plain(x) === plain(all[0])) ? all[0] : '';
  function models(boats, skipId){
    const by = {};
    boats.filter(b => b.boatId !== skipId && b.boatId !== 'b999').forEach(b => list(b).forEach(e => { // b999: the test boat
      const k = plain(e.name); if (k) (by[k] = by[k] || []).push(e);
    }));
    return Object.entries(by).map(([key, engines]) => {
      const fill = {}, parts = {};
      SHARED.forEach(k => { const x = agreed(engines.map(e => e[k]).filter(Boolean)); if (x) fill[k] = x; });
      engines.forEach(e => e.parts.forEach(p => { if (p.what && p.number) (parts[plain(p.what)] = parts[plain(p.what)] || []).push(p); }));
      return { key, name: engines[0].name, fill, parts: Object.values(parts).filter(ps => agreed(ps.map(p => p.number))).map(ps => ps[0]) };
    });
  }
  // Suggests those models under the make and model box. Picking one fills in only empty boxes, and
  // typing a different engine afterwards takes back what it filled. Returns the parts that came along.
  function suggest(d, known, full, parts, noParts){
    const box = d.querySelector('[name=name]'), menu = document.createElement('div');
    let filled = [];
    menu.className = 'nme-suggest'; menu.hidden = true;
    box.parentElement.after(menu); // outside the label, or a tap would go to the box as well
    box.closest('.nme-grid, .nme-scroll').classList.add('nme-has-suggest');
    const undo = () => { filled.forEach(([f, x]) => { if (f.value === x) f.value = ''; }); filled = []; parts = []; };
    box.addEventListener('input', () => {
      if (filled.length || parts.length) undo();
      const words = box.value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), typed = plain(box.value);
      const hits = typed.length < 2 ? [] : known.filter(m => words.every(w => m.key.includes(w)) || m.key.includes(typed))
        .sort((a, b) => b.key.startsWith(typed) - a.key.startsWith(typed) || a.name.localeCompare(b.name)).slice(0, 4);
      menu.innerHTML = hits.map(m => {
        const brings = full ? [m.fill.oil, m.fill.oilQty, m.parts.length && noParts ? m.parts.length + (m.parts.length === 1 ? ' part' : ' parts') : ''].filter(Boolean).join(' · ') : '';
        return '<button type="button"><b>' + esc(m.name) + '</b>' + (brings ? '<span>' + esc(brings) + '</span>' : '') + '</button>';
      }).join('');
      menu.hidden = !hits.length;
      Array.from(menu.children).forEach((b, n) => { b.onclick = () => {
        const m = hits[n];
        box.value = m.name; menu.hidden = true;
        if (!full) return;
        Object.entries(m.fill).forEach(([k, x]) => { const f = d.querySelector('[name="' + k + '"]'); if (f && !f.value){ f.value = x; if (f.value === x) filled.push([f, x]); } });
        if (noParts) parts = m.parts;
      }; });
    });
    // Tapping or tabbing anywhere else puts the list away.
    ['pointerdown', 'focusin'].forEach(t => d.addEventListener(t, ev => { if (ev.target !== box && !menu.contains(ev.target)) menu.hidden = true; }));
    return () => parts;
  }

  // i: which engine; one past the last adds a new one.
  function edit(i, typed, problem){
    const v = opts.get(); if (!v) return;
    const old = list(v.boat)[i], e = typed || old || {};
    const field = ([k, label, max, hint]) => Array.isArray(hint)
      ? '<label><span>' + label + '</span><select name="' + k + '"><option value=""></option>' + hint.map(x => '<option' + (e[k] === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>'
      : input(k, label, e[k], ' maxlength="' + max + '"' + (hint ? ' placeholder="' + hint + '"' : '') + (k === 'hours' || k === 'year' ? ' inputmode="decimal"' : k === 'serial' ? ' autocapitalize="characters" spellcheck="false"' : k === 'manual' ? ' inputmode="url" autocapitalize="off"' : ''));
    const body = v.full ? GROUPS.map(([title, fields]) => (title ? '<h4>' + title + '</h4>' : '') + '<div class="nme-grid">' + fields.map(field).join('') + '</div>').join('') : field(GROUPS[0][1][0]);
    const d = dialog('<h3>' + (old ? 'Engine' : 'New engine') + '</h3><p>' + esc(v.boat.boatName || v.boat.model || '') + '</p>' + body +
      (old && v.full ? '<button type="button" class="nme-remove">Remove this engine</button>' : ''), problem, v.full);
    const noParts = !(old && old.parts.length);
    const partsToo = suggest(d, models(v.boats || [], v.boat.boatId), v.full, typed && typed.parts || [], noParts);
    const gone = d.querySelector('.nme-remove');
    if (gone) gone.onclick = () => {
      if (!confirm('Remove ' + (old.name || 'this engine') + ' and everything saved with it?')) return;
      d.close(); quietly(change(all => { all.splice(i, 1); }));
    };
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const read = values(d), err = d.querySelector('.nme-err');
      if (v.full){
        read.hours = plainHours(read.hours);
        if (badHours(read.hours)){ err.textContent = 'Hours is a number.'; return; }
        if (read.manual && !link(read.manual)){ err.textContent = 'That manual link doesn\u2019t look right.'; return; }
        if (partsToo().length) read.parts = partsToo();
      }
      // Only what they changed, so an edit made elsewhere meanwhile stays.
      const was = old || tidy({}), diff = Object.keys(read).filter(k => read[k] !== was[k]);
      if (!diff.length){ d.close(); return; }
      d.close();
      const saving = change(all => {
        const t = all[i] || (all.push(tidy({})), all[all.length - 1]);
        diff.forEach(k => { t[k] = read[k]; });
        if (diff.includes('hours')) t.hoursAt = read.hours ? new Date().toISOString() : '';
      });
      if (!page && v.full){ at = 0; const now = opts.get(); if (now && list(now.boat).length) show(); } // the first engine: on to its page
      else if (!old && page){ at = i; draw(); }
      try{ await saving; }
      catch(x){ edit(i, read, why(x)); }
    };
    if (!old) d.querySelector('input').focus();
  }

  function logService(e, typed, problem){
    const i = at, t = typed || { picked: [], other: '', date: isoDay(new Date()), hours: e.hours };
    const d = dialog('<h3>Log service</h3><p>' + engineName(i) + '</p><div class="nme-chips">' +
      SERVICE.map(([w]) => '<button type="button" aria-pressed="' + t.picked.includes(w) + '">' + w + '</button>').join('') + '</div>' +
      input('other', 'Something else', t.other, ' maxlength="60"') +
      '<div class="nme-grid">' + input('date', 'Date', t.date, ' type="date" required') + input('hours', 'Engine hours', t.hours, ' maxlength="8" inputmode="decimal"') + '</div>', problem);
    d.querySelector('.nme-chips').onclick = ev => { const b = ev.target.closest('button'); if (b) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); };
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const read = values(d), err = d.querySelector('.nme-err');
      read.hours = plainHours(read.hours);
      read.picked = Array.from(d.querySelectorAll('.nme-chips [aria-pressed=true]'), b => b.textContent);
      const done = read.picked.concat(read.other || []);
      if (!done.length){ err.textContent = 'Pick what was done.'; return; }
      if (badHours(read.hours)){ err.textContent = 'Hours is a number.'; return; }
      d.close();
      try{
        await change(all => {
          const x = all[i];
          x.service = done.map(what => ({ what, date: read.date, hours: read.hours })).concat(x.service).slice(0, 60);
          if (read.hours && Number(read.hours) > Number(x.hours || 0)){ x.hours = read.hours; x.hoursAt = dateOf(read.date).toISOString(); }
        });
      } catch(x){ logService(e, read, why(x)); }
    };
  }

  // What's been used on this boat before is one tap away.
  function addPart(v, e, typed, problem){
    const i = at, have = e.parts, key = p => (p.what + '|' + p.number).toLowerCase(), seen = {};
    have.forEach(p => { seen[key(p)] = true; });
    const used = (v.used || []).map(p => ({ what: str(p.partName), number: str(p.partNumber) }))
      .filter(p => p.what && !seen[key(p)] && (seen[key(p)] = true)).slice(0, 8);
    const picks = used.concat(COMMON.filter(n => !used.concat(have).some(p => p.what.toLowerCase() === n.toLowerCase())).map(n => ({ what: n, number: '' })));
    const d = dialog('<h3>Add a part</h3><p>' + engineName(i) + '</p><div class="nme-chips">' +
      picks.map((p, n) => '<button type="button" data-pick="' + n + '">' + esc(p.what) + (p.number ? '<small>' + esc(p.number) + '</small>' : '') + '</button>').join('') + '</div>' +
      input('what', 'Part', typed && typed.what, ' maxlength="60"') + input('number', 'Part number', typed && typed.number, ' maxlength="40" autocapitalize="characters" spellcheck="false"'), problem);
    const what = d.querySelector('[name=what]'), number = d.querySelector('[name=number]');
    d.querySelector('.nme-chips').onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      const p = picks[Number(b.dataset.pick)]; what.value = p.what; number.value = p.number;
      if (!p.number) number.focus();
    };
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const p = values(d);
      if (!p.what && !p.number){ what.focus(); return; }
      d.close();
      try{ await change(all => { all[i].parts.push(p); }); }
      catch(x){ addPart(v, e, p, why(x)); }
    };
  }

  function editNotes(text, problem){
    const i = at, d = dialog('<h3>Engine notes</h3><p>' + engineName(i) + '</p><textarea name="notes" maxlength="1500" aria-label="Notes">' + esc(text) + '</textarea>', problem);
    d.querySelector('textarea').focus();
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const notes = values(d).notes.replace(/\r\n/g, '\n');
      d.close();
      try{ await change(all => { all[i].notes = notes; }); }
      catch(x){ editNotes(notes, why(x)); }
    };
  }

  // Phone photos are far bigger than needed. Serial plates have to stay readable, so not too small.
  function shrink(file){
    return new Promise((ok, no) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        ok(c.toDataURL('image/jpeg', 0.82).split(',')[1]);
      };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('That file isn\u2019t a photo this page can read.')); };
      img.src = url;
    });
  }
  // A new photo, or one already on the boat.
  function addPhoto(v, e){
    const i = at, o = opts, rest = (v.photos || []).filter(p => !e.photos.includes(p.photoId)).slice().reverse().slice(0, 24);
    const d = dialog('<h3>Add a photo</h3><p>' + engineName(i) + '</p>' +
      (o.upload ? '<label class="nme-file">New photo<input type="file" accept="image/*" multiple></label>' : '') +
      (rest.length ? '<h4>Already on this boat</h4><div class="nme-photos">' + rest.map(p => '<button type="button" class="nme-photo" data-id="' + esc(p.photoId) + '"><img src="' + esc(thumb(p.url, 400)) + '" alt="Boat photo"></button>').join('') + '</div>' : o.upload ? '' : none('No photos on this boat yet.')));
    d.querySelector('.nme-save').remove();
    d.querySelector('.nme-btns').classList.add('one');
    const put = id => change(all => { if (!all[i].photos.includes(id)) all[i].photos.push(id); });
    d.querySelectorAll('.nme-photo').forEach(b => { b.onclick = () => { d.close(); quietly(put(b.dataset.id)); }; });
    const file = d.querySelector('input[type=file]'), label = d.querySelector('.nme-file');
    if (file) file.onchange = async () => {
      const files = Array.from(file.files), err = d.querySelector('.nme-err');
      file.disabled = true; err.textContent = '';
      try{
        for (let n = 0; n < files.length; n++){
          label.firstChild.nodeValue = files.length > 1 ? 'Uploading ' + (n + 1) + ' of ' + files.length : 'Uploading…';
          const saved = await o.upload(await shrink(files[n]));
          await put(saved.photoId);
        }
        d.close();
      } catch(x){ err.textContent = why(x); file.value = ''; file.disabled = false; label.firstChild.nodeValue = 'New photo'; }
    };
  }
  function viewPhoto(v, id){
    const p = (v.photos || []).find(x => x.photoId === id), i = at; if (!p) return;
    const d = document.createElement('dialog');
    d.className = 'nme-view'; d.dataset.nodirty = '';
    d.innerHTML = '<div class="nme-top"><span>Engine photo</span>' + (v.canEdit ? '<button type="button" class="nme-new">Take off this page</button>' : '') + '<button type="button" class="nme-close" aria-label="Close">&times;</button></div>' +
      '<div class="nme-pic"><img src="' + esc(thumb(p.url, 2000)) + '" alt="Engine photo"></div>';
    document.body.appendChild(d);
    d.addEventListener('close', () => d.remove());
    d.querySelector('.nme-close').onclick = () => d.close();
    const pic = d.querySelector('.nme-pic'); pic.onclick = () => pic.classList.toggle('big');
    // The photo itself stays with the boat's photos.
    if (v.canEdit) d.querySelector('.nme-new').onclick = () => { d.close(); quietly(change(all => { all[i].photos = all[i].photos.filter(x => x !== id); })); };
    d.showModal();
  }

  const F = 'Inter, system-ui, sans-serif';
  const css = document.createElement('style');
  css.textContent = `
  .nme{ box-sizing:border-box; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; min-width:0; min-height:44px; margin:0; padding:10px 8px; border:2px solid #16365c; border-radius:14px; background:#fff; color:#16365c; font:inherit; text-align:center; cursor:pointer; }
  .nme:disabled{ cursor:default; opacity:1; } .nme:active:not(:disabled){ background:#e3edf8; }
  .nme-label{ color:#16365c; font-size:16px; font-weight:700; line-height:1.2; }
  .nme .nme-icon{ flex:none; width:78px; height:65px; }
  .nme-names{ display:flex; flex-direction:column; max-width:100%; color:#0b1a2b; font-size:15px; line-height:1.3; overflow-wrap:anywhere; } .nme-names b{ font-weight:600; }
  .nme-none .nme-names{ color:#1d5fa8; font-weight:700; }

  /* Sizes in %, not vw and vh: Office is zoomed, and those would run off its screen. */
  .nme-row1{ box-sizing:border-box; display:flex; align-items:center; gap:12px; width:100%; min-height:64px; margin:12px 0 0; padding:8px 16px 8px 12px; border:2px solid #16365c; border-radius:14px; background:#fff; color:#16365c; font:inherit; text-align:left; cursor:pointer; }
  .nme-row1:active:not(:disabled){ background:#e3edf8; } .nme-row1 .nme-icon{ flex:none; width:54px; height:45px; } .nme-lines{ flex:1; min-width:0; overflow-wrap:anywhere; } .nme-lines b{ display:block; font-size:17px; font-weight:700; line-height:1.3; }
  .nme-lines span{ display:block; color:#0b1a2b; font-size:15px; line-height:1.35; } .nme-lines .nme-add{ color:#1d5fa8; font-weight:700; }
  .nme-row1 i{ flex:none; width:9px; height:9px; border:solid #16365c; border-width:2px 2px 0 0; transform:rotate(45deg); }
  @media (max-width:380px){ .nme-row1{ gap:10px; padding:8px 14px 8px 10px; } .nme-row1 .nme-icon{ width:44px; height:37px; } }
  .nme-sum{ display:flex; align-items:center; gap:18px; color:#16365c; } .nme-sum .nme-icon{ flex:none; width:114px; height:95px; }
  .nme-main, .nme-each{ flex:1 1 0; min-width:0; overflow-wrap:anywhere; } .nme-main > b{ display:block; color:#0b1a2b; font-size:23px; line-height:1.2; }
  .nme-sum dl{ display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:6px 12px; margin:8px 0 0; } .nme-sum dt{ color:#5b6b80; font-size:13px; font-weight:600; } .nme-sum dd{ margin:0; color:#0b1a2b; font-size:17px; font-weight:600; line-height:1.25; }
  .nme-each b{ display:block; color:#0b1a2b; font-size:18px; line-height:1.25; } .nme-each span{ display:block; color:#5b6b80; font-size:15px; line-height:1.4; }
  @media (min-width:901px) and (max-width:1150px){ .nme-sum{ gap:12px; } .nme-sum .nme-icon{ width:72px; height:60px; } .nme-main > b{ font-size:19px; } .nme-sum dl{ gap:4px 8px; margin-top:4px; } .nme-sum dt{ font-size:12px; } .nme-sum dd{ font-size:14px; } .nme-each b{ font-size:15px; } .nme-each span{ font-size:13px; } }
  .nme-page, .nme-view{ box-sizing:border-box; width:100%; height:100%; max-width:none; max-height:none; margin:0; padding:0 0 16px; border:0; background:#f2f5f9; color:#0b1a2b; font-family:${F}; overflow:auto; }
  .nme-page[open], .nme-view[open]{ display:flex; flex-direction:column; gap:16px; }
  .nme-top{ flex:none; display:flex; align-items:center; gap:12px; padding:10px 16px 10px 20px; background:#0b1a2b; border-bottom:4px solid #d9a441; color:#fff; font-size:24px; font-weight:700; }
  .nme-top > span{ flex:1; min-width:0; overflow-wrap:anywhere; }
  .nme-close{ flex:none; width:48px; height:48px; border:0; border-radius:50%; background:#16365c; color:#fff; font-size:28px; line-height:1; cursor:pointer; }
  .nme-new{ flex:none; min-height:44px; padding:0 16px; border:2px solid #3a5a80; border-radius:10px; background:transparent; color:#fff; font:700 16px ${F}; cursor:pointer; }
  .nme-cols, .nme-tabs{ box-sizing:border-box; width:100%; max-width:max(960px, 160vh); margin:0 auto; padding:0 16px; }
  .nme-tabs{ flex:none; display:flex; gap:8px; overflow-x:auto; }
  .nme-tabs button{ flex:none; min-height:48px; padding:0 20px; border:2px solid #16365c; border-radius:999px; background:#fff; color:#16365c; font:700 17px ${F}; cursor:pointer; }
  .nme-tabs button.on{ background:#16365c; color:#fff; }
  .nme-cols, .nme-col{ display:flex; flex-direction:column; gap:16px; min-width:0; }
  .nme-card{ display:flex; flex-direction:column; min-width:0; border:1px solid #d9a441; border-radius:16px; background:#fff; overflow:hidden; }
  .nme-head{ flex:none; display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:56px; padding:0 8px 0 16px; background:#16365c; color:#fff; font-size:18px; font-weight:700; }
  .nme-head button{ flex:none; min-height:44px; padding:0 14px; border:0; border-radius:10px; background:#d9a441; color:#2b1d00; font:700 16px ${F}; cursor:pointer; }
  .nme-body{ padding:2px 16px 8px; }
  .nme-about{ text-align:center; padding-top:12px; } .nme-about .nme-icon{ width:115px; height:96px; color:#16365c; }
  .nme-about h2{ margin:4px 0 10px; font-size:26px; line-height:1.15; overflow-wrap:anywhere; }
  .nme-page h4, .nme-box h4{ margin:14px 0 2px; color:#5b6b80; font-size:14px; font-weight:700; }
  .nme-fact{ display:flex; align-items:baseline; justify-content:space-between; gap:16px; padding:9px 0; border-top:1px solid #dbe2ea; font-size:16px; }
  .nme-fact span{ flex:none; color:#5b6b80; } .nme-fact b{ min-width:0; text-align:right; overflow-wrap:anywhere; }
  .nme-fact b, .nme-sn, .nme-notes{ user-select:text; -webkit-user-select:text; }
  .nme-manual{ display:flex; align-items:center; justify-content:center; min-height:48px; margin:14px 0 6px; border:2px solid #16365c; border-radius:12px; color:#16365c; font-weight:700; text-decoration:none; }
  .nme-row{ display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:56px; border-bottom:1px solid #dbe2ea; }
  .nme-row:last-child{ border-bottom:0; } .nme-row div{ min-width:0; padding:6px 0; overflow-wrap:anywhere; }
  .nme-row b{ display:block; font-size:16px; font-weight:600; } .nme-row span{ display:block; color:#5b6b80; font-size:15px; }
  .nme-row .nme-sn{ color:#0b1a2b; font-size:16px; }
  .nme-x{ flex:none; width:44px; height:44px; border:0; border-radius:10px; background:#f2f5f9; color:#5b6b80; font-size:24px; cursor:pointer; }
  .nme-empty{ padding:14px 0; color:#5b6b80; font-size:16px; }
  .nme-notes{ padding:10px 0; font-size:16px; line-height:1.45; white-space:pre-wrap; overflow-wrap:anywhere; }
  .nme-photos{ display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:8px; padding:8px 0 4px; }
  .nme-photo{ aspect-ratio:1/1; padding:0; border:0; border-radius:10px; background:#dbe2ea; overflow:hidden; cursor:pointer; } .nme-photo img{ display:block; width:100%; height:100%; object-fit:cover; }
  .nme-pic{ flex:1; min-height:0; padding:0 16px; overflow:auto; cursor:zoom-in; } .nme-pic img{ display:block; width:100%; height:100%; object-fit:contain; }
  .nme-pic.big{ cursor:zoom-out; } .nme-pic.big img{ width:250%; height:auto; }
  /* On a tablet or computer it all fits the screen: only the lists scroll. */
  @media (min-width:901px) and (min-height:600px){
    .nme-cols{ flex:1; min-height:0; display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); grid-template-rows:minmax(0, 1fr); } .nme-cols.two{ grid-template-columns:minmax(0, 1fr) minmax(0, 1.6fr); }
    .nme-col{ min-height:0; } .nme-card.grow{ flex:1 1 0; min-height:0; } .nme-body{ flex:1; min-height:0; overflow-y:auto; scrollbar-width:thin; }
    .nme-card:not(.grow){ flex:none; } .nme-card:not(.grow) .nme-body{ max-height:176px; }
  }

  .nme-box{ box-sizing:border-box; width:min(440px, 94%); max-width:none; max-height:94%; padding:0; border:0; border-radius:16px; background:#fff; color:#0b1a2b; font-family:${F}; box-shadow:0 20px 60px rgba(11,26,43,.35); overflow:hidden; } .nme-box.wide{ width:min(680px, 94%); } .nme-box[open]{ display:flex; }
  .nme-box form{ box-sizing:border-box; flex:1; display:flex; flex-direction:column; min-width:0; min-height:0; margin:0; padding:20px; }
  .nme-scroll{ flex:1; min-height:0; margin:0 -20px; padding:0 20px; overflow-y:auto; overscroll-behavior:contain; }
  .nme-box::backdrop, .nme-view::backdrop{ background:rgba(11,26,43,.55); }
  .nme-box h3{ margin:0; font-size:22px; } .nme-box p{ margin:2px 0 14px; color:#5b6b80; font-size:15px; } .nme-box h4{ margin:8px 0 8px; padding-top:10px; border-top:2px solid #dbe2ea; }
  .nme-box label{ display:block; margin:0 0 10px; min-width:0; } .nme-box label span{ display:block; margin-bottom:4px; font-size:13px; font-weight:700; color:#5b6b80; }
  .nme-box input, .nme-box select, .nme-box textarea{ box-sizing:border-box; width:100%; min-width:0; height:48px; margin:0; padding:0 12px; border:2px solid #c8d2de; border-radius:10px; background:#fff; color:#0b1a2b; font:600 17px ${F}; }
  .nme-box textarea{ display:block; height:220px; padding:10px 12px; line-height:1.4; resize:vertical; }
  .nme-box input:focus, .nme-box select:focus, .nme-box textarea:focus{ outline:none; border-color:#d9a441; background:#fbf3e2; }
  .nme-grid{ display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:0 10px; } .nme-box.wide .nme-grid label:only-child{ grid-column:1 / -1; }
  @media (min-width:640px){ .nme-box.wide .nme-grid{ grid-template-columns:repeat(3, minmax(0, 1fr)); } .nme-box.wide .nme-grid:has(label:nth-child(4)), .nme-box.wide .nme-grid:has(label:nth-child(2):last-child){ grid-template-columns:repeat(2, minmax(0, 1fr)); } }
  .nme-has-suggest{ position:relative; }
  .nme-suggest{ position:absolute; z-index:2; top:74px; left:0; right:0; border:2px solid #16365c; border-radius:12px; background:#fff; box-shadow:0 10px 28px rgba(11,26,43,.28); overflow:hidden; } .nme-suggest[hidden]{ display:none; }
  .nme-suggest button{ display:block; width:100%; min-height:52px; margin:0; padding:8px 14px; border:0; border-top:1px solid #dbe2ea; background:#fff; color:#0b1a2b; font:inherit; text-align:left; cursor:pointer; } .nme-suggest button:first-child{ border-top:0; }
  .nme-suggest button:active, .nme-suggest button:focus-visible{ background:#e3edf8; } .nme-suggest b{ display:block; font-size:17px; } .nme-suggest span{ display:block; color:#5b6b80; font-size:14px; }
  .nme-chips{ display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px; }
  .nme-chips button{ min-height:44px; max-width:100%; padding:4px 14px; border:2px solid #c8d2de; border-radius:12px; background:#fff; color:#16365c; font:700 15px ${F}; text-align:left; cursor:pointer; }
  .nme-chips button[aria-pressed=true]{ border-color:#d9a441; background:#fbf3e2; color:#2b1d00; } .nme-chips small{ display:block; color:#5b6b80; font-weight:600; }
  .nme-box .nme-file{ position:relative; display:flex; align-items:center; justify-content:center; height:52px; border-radius:12px; background:#d9a441; color:#2b1d00; font-size:17px; font-weight:700; cursor:pointer; } .nme-file input{ position:absolute; inset:0; height:100%; opacity:0; cursor:pointer; }
  .nme-remove{ min-height:44px; padding:0; border:0; background:none; color:#b3261e; font:700 16px ${F}; cursor:pointer; }
  .nme-err{ color:#b3261e; font-size:14px; font-weight:600; } .nme-err:not(:empty){ margin:6px 0; }
  .nme-btns{ flex:none; display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:12px; } .nme-btns.one{ grid-template-columns:1fr; }
  .nme-btns button{ height:52px; border-radius:12px; font:700 17px ${F}; cursor:pointer; }
  .nme-cancel{ border:2px solid #16365c; background:#fff; color:#16365c; } .nme-save{ border:2px solid #d9a441; background:#d9a441; color:#2b1d00; }`;
  document.head.appendChild(css);

  return { section, row: rowButton, summary, open, refresh };
})();

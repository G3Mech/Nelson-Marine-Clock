/* Add a boat from Mobile and Shop.
 *
 * NMBoat.open({ data, who, prefill, slipName(slipId), onPick(boatId), onSave(boat, body, more) })
 *   Shows the form. onPick: they tapped a boat that's already on file.
 *   onSave: the boat is already in `data`; the page queues `body` as 'addBoat',
 *   then each [action, body] in `more`.
 * NMBoat.apply(data, queue)  keeps boats the server doesn't have yet on a fresh
 *   (or saved) copy of the data.
 * NMBoat.drop(boatId, data)  takes back a boat the server refused.
 */
(function(){
  const recent = {}; // boatId -> { boat, customer, at }: covers a refresh that left before the save did

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const words = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const uuid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

  // Letters to add, drop or change to turn a into b (stops caring past 2).
  function apart(a, b){
    if (Math.abs(a.length - b.length) > 2) return 3;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++){
      const row = [i];
      for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = row;
    }
    return prev[b.length];
  }
  // Same thing written a bit differently: part of it, or a typo away.
  function alike(a, b){
    a = norm(a); b = norm(b);
    if (a.length < 3 || b.length < 3) return !!a && a === b;
    if (a.indexOf(b) !== -1 || b.indexOf(a) !== -1) return true;
    const n = Math.min(a.length, b.length);
    return apart(a, b) <= (n >= 7 ? 2 : n >= 4 ? 1 : 0);
  }
  const ownerIs = (typed, name) => {
    const have = words(name), want = words(typed).filter(w => w.length > 1);
    return !!want.length && want.every(w => have.some(h => h.indexOf(w) === 0 || (w.length >= 5 && apart(w, h) <= 1)));
  };

  // Boats that might be the one being typed in, by name or model.
  function boatMatches(data, name, model){
    const owner = {};
    (data.customers || []).forEach(c => { owner[c.customerId] = c.name; });
    return (data.boats || []).filter(b => {
      if (b.boatId === 'b999') return false;
      if (name){
        if (b.boatName && alike(name, b.boatName)) return true;
        // Mechanics often know a boat by its owner's name.
        if (ownerIs(name, owner[b.customerId]) && norm(name).length >= 3) return true;
        if (b.model && norm(name).length >= 4 && norm(b.model).indexOf(norm(name)) !== -1) return true;
        return !b.boatName && norm(model).length >= 3 && alike(model, b.model);
      }
      return norm(model).length >= 3 && alike(model, b.model);
    }).slice(0, 4);
  }
  const ownerMatches = (data, typed) => norm(typed).length < 3 ? [] : (data.customers || []).filter(c => ownerIs(typed, c.name)).slice(0, 3);

  const ZONES = [['liftwell1', 'L1'], ['liftwell2', 'L2'], ['sluice1', 'S1'], ['sluice2', 'S2'], ['sluice3', 'S3']];
  // Empty, working slips, grouped by letter and in number order.
  function freeSlips(data, slipName){
    const out = (data.locations || []).filter(l => !l.boatId && !(l.outOfOrder === true || /^(true|yes|1)$/i.test(String(l.outOfOrder || '').trim())))
      .map(l => ({ id: l.slipId, name: slipName(l.slipId) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const groups = {};
    out.forEach(s => { const k = /^[A-Z]\d+$/.test(s.name) ? s.name[0] + ' slips' : 'Other'; (groups[k] = groups[k] || []).push(s); });
    return Object.keys(groups).sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b)).map(k => ({ title: k, slips: groups[k] }));
  }
  // The Pad, lift well and Sluethway spots hold one boat each.
  const zoneFree = (data, key) => !(data.boats || []).some(b => b.locType === key && !(data.locations || []).some(l => l.boatId === b.boatId));
  const CSS = '.nbt-ov{position:fixed;inset:0;z-index:700;background:rgba(10,26,43,.55);display:flex;align-items:flex-end;justify-content:center}' +
    '.nbt{width:100%;max-width:560px;max-height:94%;max-height:94dvh;overflow-y:auto;overscroll-behavior:contain;background:#fff;color:#0b1a2b;border-radius:20px 20px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));box-sizing:border-box;font-family:Inter,system-ui,sans-serif}' +
    '@media(min-width:700px){.nbt-ov{align-items:flex-start;padding-top:24px}.nbt{border-radius:20px;padding:20px 24px}}' +
    '.nbt-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}' +
    '.nbt-head h2{margin:0;font-family:"Space Grotesk",Inter,sans-serif;font-size:22px;font-weight:600}' +
    '.nbt-x{width:48px;height:48px;border:0;border-radius:50%;background:#eef1f5;color:#0b1a2b;font-size:26px;line-height:1;cursor:pointer}' +
    '.nbt label{display:block;font-size:13px;font-weight:600;color:#5b6675;margin:12px 0 0;min-width:0}' +
    '.nbt input{display:block;width:100%;box-sizing:border-box;margin-top:6px;min-height:52px;padding:12px 14px;font:400 17px Inter,system-ui,sans-serif;color:#0b1a2b;background:#fff;border:2px solid #d5dbe3;border-radius:12px}' +
    '.nbt input:focus{outline:none;border-color:#d9a441;background:#fdf8ec}' +
    '.nbt-two{display:grid;grid-template-columns:1fr 96px;gap:8px}' +
    '.nbt-found{margin-top:8px;border:2px solid #d9a441;border-radius:12px;overflow:hidden}' +
    '.nbt-found h3{margin:0;padding:8px 14px;background:#0b1a2b;color:#fff;font-size:13px;font-weight:600}' +
    '.nbt-hit{display:block;width:100%;min-height:56px;padding:8px 14px;border:0;border-top:1px solid #e4e8ee;background:#fff;color:#0b1a2b;text-align:left;font:600 16px Inter,system-ui,sans-serif;cursor:pointer}' +
    '.nbt-hit small{display:block;margin-top:2px;font-size:13px;font-weight:400;color:#5b6675}' +
    '.nbt-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}' +
    '.nbt-chip{min-height:48px;padding:0 18px;border:2px solid #0b1a2b;border-radius:24px;background:#fff;color:#0b1a2b;font:600 16px Inter,system-ui,sans-serif;cursor:pointer}' +
    '.nbt-chip.on{border-color:#d9a441;background:#fbf0d9}' +
    '.nbt-chip small{display:block;font-size:12px;font-weight:400;line-height:1}.nbt-chip:disabled{border-color:#d5dbe3;background:#f4f6f8;color:#6b7686;cursor:default}' +
    '.nbt-where{font-size:13px;font-weight:600;color:#5b6675;margin-top:12px}' +
    '.nbt-slips h3{margin:12px 0 6px;font-size:13px;font-weight:600;color:#5b6675}' +
    '.nbt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(68px,1fr));gap:8px}' +
    '.nbt-grid .nbt-chip{padding:0 4px;border-width:1px;border-radius:12px}' +
    '.nbt-grid .nbt-chip.on{border-width:2px}' +
    '.nbt-save{display:block;width:100%;min-height:60px;margin-top:20px;border:0;border-radius:14px;background:#d9a441;color:#2b1d00;font:600 18px Inter,system-ui,sans-serif;cursor:pointer}' +
    '.nbt-save:disabled{opacity:.45;cursor:default}';

  let ov = null;
  function close(){ if (ov){ ov.remove(); ov = null; document.removeEventListener('keydown', onKey); } }
  function onKey(e){ if (e.key === 'Escape') close(); }

  function open(opts){
    close();
    if (!document.getElementById('nbtCss')){
      const st = document.createElement('style'); st.id = 'nbtCss'; st.textContent = CSS; document.head.appendChild(st);
    }
    const data = opts.data, pre = clean(opts.prefill);
    const asModel = /\d/.test(pre); // "Sea Ray 240" is a model, "Salt Life" a name
    let place = '', slip = null; // a land spot, or { id, name }
    const places = [['stands', 'On stands', true], ['trailer', 'Trailer', true]].concat([['pad', 'Pad', zoneFree(data, 'pad')]]);
    const slips = freeSlips(data, opts.slipName);
    // The Crane Well is a slip in the Sheet, but not an A, B or C one: it goes with the lift well.
    const crane = (data.locations || []).find(l => opts.slipName(l.slipId) === 'Crane Well'), craneName = 'Crane Well';
    let craneFree = false;
    slips.forEach(g => { g.slips = g.slips.filter(s => { const is = s.name === craneName; if (is) craneFree = true; return !is; }); });
    // A spot with a boat in it stays in the list, greyed out, so it doesn't look forgotten.
    const spot = (attr, name, free) => '<button type="button" class="nbt-chip" ' + attr + ' data-name="' + esc(name) + '" aria-pressed="false"' + (free ? '>' : ' disabled>') + esc(name) + (free ? '' : '<small>Taken</small>') + '</button>';
    const docks = slips.filter(g => g.slips.length), zones = from => ZONES.filter(z => z[0].indexOf(from) === 0).map(z => spot('data-place="' + z[0] + '"', z[1], zoneFree(data, z[0]))).join('');
    const group = (title, html) => '<h3>' + esc(title) + '</h3><div class="nbt-grid">' + html + '</div>';
    const more = group(crane ? 'Lift well and Crane Well' : 'Lift well', zones('liftwell') + (crane ? spot('data-slip="' + esc(crane.slipId) + '"', craneName, craneFree) : '')) + group('Sluethway', zones('sluice'));
    ov = document.createElement('div');
    ov.className = 'nbt-ov';
    ov.innerHTML = '<form class="nbt" role="dialog" aria-modal="true" aria-label="New boat" autocomplete="off">' +
      '<div class="nbt-head"><h2>New boat</h2><button type="button" class="nbt-x" aria-label="Close">&times;</button></div>' +
      '<label>Boat name<input name="boatName" maxlength="60" enterkeyhint="next" autocapitalize="words" value="' + esc(asModel ? '' : pre) + '"></label>' +
      '<div class="nbt-two"><label>Make / model<input name="model" maxlength="60" enterkeyhint="next" autocapitalize="words" value="' + esc(asModel ? pre : '') + '"></label>' +
      '<label>Length<input name="loa" maxlength="12" inputmode="decimal" enterkeyhint="next"></label></div>' +
      '<div class="nbt-boats"></div>' +
      '<label>Owner<input name="owner" maxlength="80" enterkeyhint="done" autocapitalize="words"></label>' +
      '<div class="nbt-owners"></div>' +
      '<div class="nbt-where" id="nbtWhere">Location</div><div class="nbt-chips" role="group" aria-labelledby="nbtWhere">' + places.map(p => spot('data-place="' + p[0] + '"', p[1], p[2])).join('') +
        (docks.length || more ? '<button type="button" class="nbt-chip nbt-aslip" aria-expanded="false">A slip\u2026</button>' : '') + '</div>' +
      '<div class="nbt-slips" hidden>' + docks.map(g => group(g.title, g.slips.map(s => spot('data-slip="' + esc(s.id) + '"', s.name, true)).join(''))).join('') + more + '</div>' +
      '<button type="submit" class="nbt-save">Add boat</button></form>';
    document.body.appendChild(ov);
    document.addEventListener('keydown', onKey);
    const form = ov.querySelector('form'), f = form.elements, save = ov.querySelector('.nbt-save');
    const boatsBox = ov.querySelector('.nbt-boats'), ownersBox = ov.querySelector('.nbt-owners');
    const val = k => clean(f.namedItem(k).value);

    const owned = id => (data.boats || []).filter(b => b.customerId === id && b.boatId !== 'b999');
    const hit = b => {
      const c = (data.customers || []).find(x => x.customerId === b.customerId);
      return '<button type="button" class="nbt-hit" data-boat="' + esc(b.boatId) + '">' + esc(b.boatName || b.model || 'Boat') +
        '<small>' + [b.boatName ? b.model : '', b.loa, c && c.name].filter(Boolean).map(esc).join(' · ') + '</small></button>';
    };
    function look(){
      const found = boatMatches(data, val('boatName'), val('model'));
      boatsBox.innerHTML = found.length ? '<div class="nbt-found"><h3>Already on file?</h3>' + found.map(hit).join('') + '</div>' : '';
      const typed = val('owner'), who = ownerMatches(data, typed);
      const theirs = [].concat(...who.map(c => owned(c.customerId))).filter(b => found.indexOf(b) === -1).slice(0, 4);
      const names = who.filter(c => c.name !== typed);
      ownersBox.innerHTML = (names.length ? '<div class="nbt-chips">' + names.map(c => '<button type="button" class="nbt-chip" data-owner="' + esc(c.name) + '">' + esc(c.name) + '</button>').join('') + '</div>' : '') +
        (theirs.length ? '<div class="nbt-found"><h3>Already on file?</h3>' + theirs.map(hit).join('') + '</div>' : '');
      const named = val('boatName') || val('model'), placed = place || slip;
      save.disabled = !named || !placed;
      save.textContent = named && !placed ? 'Pick a location' : found.length || theirs.length ? 'Add as new boat' : 'Add boat';
    }
    form.addEventListener('input', look);
    const slipList = ov.querySelector('.nbt-slips'), aSlip = ov.querySelector('.nbt-aslip');
    const mark = (x, on) => { x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); };
    const listSlips = show => { slipList.hidden = !show; if (aSlip) aSlip.setAttribute('aria-expanded', show); };
    function showPlace(){
      form.querySelectorAll('[data-place]').forEach(x => mark(x, x.dataset.place === place));
      form.querySelectorAll('[data-slip]').forEach(x => mark(x, !!slip && x.dataset.slip === slip.id));
      const zone = ZONES.find(z => z[0] === place), name = slip ? slip.name : zone ? zone[1] : '';
      if (aSlip){ aSlip.classList.toggle('on', !!name); aSlip.textContent = slip && /^[A-Z]\d+$/.test(name) ? 'Slip ' + name : name || 'A slip\u2026'; }
      look();
    }
    // Enter moves on; only the last box (or the button) adds the boat.
    form.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.target.name === 'owner') return;
      e.preventDefault();
      const boxes = Array.from(form.querySelectorAll('input'));
      boxes[boxes.indexOf(e.target) + 1].focus();
    });
    form.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('nbt-x')) close();
      else if (b.dataset.boat){ close(); opts.onPick(b.dataset.boat); }
      else if (b.dataset.owner){ f.namedItem('owner').value = b.dataset.owner; look(); }
      else if (b.dataset.place){
        place = b.dataset.place; slip = null;
        listSlips(false); showPlace();
      }
      else if (b === aSlip){
        listSlips(slipList.hidden);
        if (!slipList.hidden) slipList.scrollIntoView({ block: 'nearest' });
      }
      else if (b.dataset.slip){
        slip = { id: b.dataset.slip, name: b.dataset.name }; place = '';
        listSlips(false); showPlace();
      }
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const boatName = val('boatName'), model = val('model'), loa = val('loa'), owner = val('owner');
      if ((!boatName && !model) || (!place && !slip)) return;
      const known = owner && (data.customers || []).find(c => norm(c.name) === norm(owner));
      const customerId = !owner ? '' : known ? known.customerId : 'c' + uuid();
      const boat = { boatId: 'b' + uuid(), customerId, model, boatName, loa, currentWorkOrder: '', thumbnailPhotoId: '', locType: place, addedBy: opts.who || '', addedAt: new Date().toISOString() };
      const customer = owner && !known ? { customerId, name: owner } : null;
      recent[boat.boatId] = { boat, customer, at: Date.now() };
      const slipId = slip ? slip.id : '', zone = ZONES.find(z => z[0] === place);
      recent[boat.boatId].slipId = slipId;
      put(data, boat, customer, slipId);
      close();
      opts.onSave(boat, { boatId: boat.boatId, customerId, boatName, model, loa, owner, locType: place, slipId, slipName: slip ? slip.name : '', employee: opts.who || '' },
        // addBoat itself only knows stands, trailer, Pad and slips.
        zone ? [['updateBoat', { id: boat.boatId, locType: place }],
          ['logBoatLocation', { boatId: boat.boatId, where: zone[1], type: place + '@none', slipId: '', employee: opts.who || '', at: boat.addedAt }]] : []);
    });
    ov.addEventListener('click', e => { if (e.target === ov && !val('boatName') && !val('model') && !val('owner')) close(); });
    look();
    f.namedItem(asModel ? 'model' : 'boatName').focus();
  }

  function put(data, boat, customer, slipId){
    if (!data || !data.boats || data.boats.some(b => b.boatId === boat.boatId)) return;
    data.boats.push(Object.assign({}, boat));
    const spot = slipId && (data.locations || []).find(l => l.slipId === slipId && !l.boatId);
    if (spot) spot.boatId = boat.boatId;
    if (customer && data.customers && !data.customers.some(c => c.customerId === customer.customerId)) data.customers.push(Object.assign({}, customer));
  }
  function apply(data, queue){
    if (!data || !data.boats) return;
    (queue || []).forEach(item => {
      if (item.action !== 'addBoat') return;
      const b = item.body;
      put(data, { boatId: b.boatId, customerId: b.customerId, model: b.model, boatName: b.boatName, loa: b.loa, currentWorkOrder: '', thumbnailPhotoId: '', locType: b.locType, addedBy: b.employee, addedAt: item.tapAt },
        b.owner ? { customerId: b.customerId, name: b.owner } : null, b.slipId);
    });
    Object.keys(recent).forEach(id => {
      const r = recent[id];
      if (Date.now() - r.at > 120000 || data.boats.some(b => b.boatId === id)){ delete recent[id]; return; } // the server has it now
      put(data, r.boat, r.customer, r.slipId);
    });
  }
  function drop(boatId, data){
    delete recent[boatId];
    if (data) (data.locations || []).forEach(l => { if (l.boatId === boatId) l.boatId = ''; });
    if (data && data.boats) data.boats = data.boats.filter(b => b.boatId !== boatId);
  }

  window.NMBoat = { open, apply, drop };
})();

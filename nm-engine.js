/* The Engine section of a boat page, shared by Shop, Mobile and Office, and its pop-up.
 *
 * A boat's first engine is named in the Boats tab's `engine` column (what the old one-line
 * field saved). `engineInfo` holds the rest as JSON: serial number, hours and the day they
 * were read for each engine, the name of a second or third one, and the parts each one takes.
 *
 * The boat page shows the engine icon; tapping it opens the engine's own page.
 */
window.NMEngine = (function(){
  const MAX = 3;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const str = v => String(v == null ? '' : v).trim();
  const filled = e => !!(e.name || e.serial || e.hours);
  const partList = v => (Array.isArray(v) ? v : []).map(p => ({ what: str(p && p.what), number: str(p && p.number) })).filter(p => p.what || p.number);
  // Our own drawing of a V engine, front on: air cleaner, valve covers, crank pulley, manifolds, oil pan.
  const ICON = '<svg class="nme-icon" viewBox="0 0 96 80" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' +
    '<g fill="currentColor" stroke="none"><rect x="31" y="2" width="34" height="11" rx="3"/><rect x="2" y="11" width="24" height="12" rx="3" transform="rotate(-42 14 17)"/>' +
    '<rect x="70" y="11" width="24" height="12" rx="3" transform="rotate(42 82 17)"/><circle cx="48" cy="52" r="4.2"/></g>' +
    '<path d="M40 13v6M56 13v6M19.5 21.5l4 4M76.5 21.5l-4 4M39 27h18"/>' +
    '<path d="M31 19h34q3 0 5 2l9 11q2 3 .5 6L69 62q-1.5 4-5 4H32q-3.5 0-5-4L16.5 38q-1.5-3 .5-6l9-11q2-2 5-2zM35 67v6q0 4 4 4h18q4 0 4-4v-6"/>' +
    '<circle cx="48" cy="52" r="9.5"/><path d="M35 38l6.5 7M61 38l-6.5 7" stroke-width="7"/><path d="M14 44C3 47 3 65 19 65M82 44c11 3 11 21-5 21" stroke-width="7"/></svg>';

  function list(boat){
    let info = [];
    try{ const v = JSON.parse(boat.engineInfo || '[]'); if (Array.isArray(v)) info = v; }catch(e){}
    const all = info.length ? info : [{}];
    return all.map((e, i) => ({ name: str(i ? e && e.name : boat.engine), serial: str(e && e.serial), hours: str(e && e.hours), hoursAt: str(e && e.hoursAt), parts: partList(e && e.parts) }))
      .filter(e => filled(e) || e.parts.length);
  }
  // What a save changes on the boat, so a page can show it before the Sheet answers.
  function local(patch){
    if (!patch.engines) return { engine: patch.engine };
    return { engine: patch.engine, engineInfo: patch.engines.length ? JSON.stringify(patch.engines.map((e, i) => i ? e : { serial: e.serial, hours: e.hours, hoursAt: e.hoursAt, parts: e.parts })) : '' };
  }
  function hoursText(e){
    if (!e.hours) return '';
    const n = Number(e.hours), d = new Date(e.hoursAt);
    const when = isNaN(d) ? '' : d.toLocaleDateString('en-US', Object.assign({ month: 'short', day: 'numeric' }, d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }));
    return (isFinite(n) ? n.toLocaleString('en-US') : e.hours) + ' hrs' + (when ? ' · ' + when : '');
  }
  const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.500 6.500l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>';

  // open: what a tap runs ('' when there's nothing to open).
  function section(boat, open){
    const engines = list(boat);
    if (!open && !engines.length) return '';
    const names = engines.map(e => '<b>' + esc(e.name || 'Engine') + '</b>').join('');
    return '<button type="button" class="nme' + (engines.length ? '' : ' nme-none') + '"' + (open ? ' onclick="' + open + '"' : ' disabled') + ' aria-label="Engine page">' +
      '<span class="nme-label">' + (engines.length > 1 ? 'Engines' : 'Engine') + '</span>' + ICON + '<span class="nme-names">' + (names || '+ Add') + '</span></button>';
  }

  // The engine's own page. opts.get() returns what to show now (or null once the boat is gone):
  // { boat, tasks, used (parts logged on the boat), full, parts, canEdit }; opts.save(patch) is a promise.
  // Engine work, by the words in a job's name.
  const WORK = /\b(engines?|motor|oil|fuel|impeller|antifreeze|coolant|belts?|spark ?plugs?|raw water|exhaust|alternator|starter|injectors?|thermostat|lower unit|outdrive|transmission|winteri[sz]e)\b/i;
  const NOT_WORK = /fresh ?water|holding|head\b|bottom/i;
  const COMMON = ['Oil filter', 'Fuel filter', 'Impeller', 'Belt', 'Zinc', 'Spark plugs'];
  let page = null, at = 0, opts_ = null;

  function open(opts){
    opts_ = opts; at = 0;
    const v = opts.get(); if (!v) return;
    if (!list(v.boat).length){ if (v.canEdit) edit(v.boat, editOpts(v)); return; }
    page = document.createElement('dialog');
    page.className = 'nme-page';
    page.dataset.nodirty = '';
    page.addEventListener('close', function(){ this.remove(); if (page === this) page = null; });
    page.addEventListener('click', tap);
    document.body.appendChild(page);
    draw();
    page.showModal();
  }
  const editOpts = v => ({ title: v.boat.boatName || v.boat.model || '', full: v.full, save: async patch => {
    const first = !page;
    const done = opts_.save(patch);
    refresh();
    await done;
    if (first) open(opts_); // the first engine: show its new page
  } });
  function refresh(){ if (page) draw(); }

  const box = (title, button, body) => '<section class="nme-card"><div class="nme-head"><span>' + title + '</span>' + button + '</div><div class="nme-body">' + body + '</div></section>';
  function draw(){
    const v = opts_.get(), engines = v ? list(v.boat) : [];
    if (!engines.length){ page.close(); return; }
    at = Math.min(at, engines.length - 1);
    const e = engines[at];
    const kept = Array.from(page.querySelectorAll('.nme-body'), b => b.scrollTop);
    const fact = (label, value) => '<div class="nme-fact"><span>' + label + '</span><b>' + (value ? esc(value) : '—') + '</b></div>';
    const about = '<div class="nme-about">' + ICON + '<h2>' + esc(e.name || 'Engine') + '</h2>' +
      (v.full ? fact('Serial number', e.serial) + fact('Hours', hoursText(e)) : '') + '</div>';
    const parts = e.parts.map((p, i) => '<div class="nme-row"><div><b>' + esc(p.what || p.number) + '</b>' + (p.what && p.number ? '<span class="nme-sn">' + esc(p.number) + '</span>' : '') + '</div>' +
      (v.canEdit ? '<button type="button" class="nme-x" data-drop="' + i + '" aria-label="Remove ' + esc(p.what || p.number) + '">&times;</button>' : '') + '</div>').join('');
    const work = (v.tasks || []).filter(t => WORK.test(t.name || '') && !NOT_WORK.test(t.name || ''))
      .sort((a, b) => (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0) || String(b.completedAt || '').localeCompare(String(a.completedAt || '')));
    const day = d => { const x = new Date(d); return isNaN(x) ? 'Done' : x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
    const jobs = work.map(t => '<div class="nme-row"><div><b>' + esc(t.name) + '</b><span>' + esc(t.status === 'done' ? day(t.completedAt) : 'Open') + '</span></div></div>').join('');
    page.innerHTML = '<div class="nme-top"><span>Engine · ' + esc(v.boat.boatName || v.boat.model || '') + '</span><button type="button" class="nme-close" aria-label="Close">&times;</button></div>' +
      (engines.length > 1 ? '<div class="nme-tabs">' + engines.map((x, i) => '<button type="button" data-tab="' + i + '"' + (i === at ? ' class="on" aria-current="true"' : '') + '>' + esc(x.name || 'Engine ' + (i + 1)) + '</button>').join('') + '</div>' : '') +
      '<div class="nme-cols' + (v.parts ? '' : ' two') + '">' +
        box('Details', v.canEdit ? '<button type="button" data-edit>Edit</button>' : '', about) +
        (v.parts ? box('Parts it takes · ' + e.parts.length, v.canEdit ? '<button type="button" data-part>+ Add part</button>' : '', parts || '<div class="nme-empty">No parts listed.</div>') : '') +
        box('Engine work · ' + work.length, '', jobs || '<div class="nme-empty">None yet.</div>') +
      '</div>';
    page.querySelectorAll('.nme-body').forEach((b, i) => { b.scrollTop = kept[i] || 0; });
  }
  function tap(ev){
    const b = ev.target.closest('button'); if (!b) return;
    const v = opts_.get();
    if (!v || b.classList.contains('nme-close')){ page.close(); return; }
    if (b.dataset.tab){ at = Number(b.dataset.tab); draw(); }
    else if (b.hasAttribute('data-edit')) edit(v.boat, editOpts(v));
    else if (b.hasAttribute('data-part')) addPart(v);
    else if (b.dataset.drop){
      const p = list(v.boat)[at].parts[Number(b.dataset.drop)];
      if (confirm('Remove ' + (p.what || p.number) + ' from this engine?')) saveParts(v.boat, at, parts => parts.filter((x, i) => i !== Number(b.dataset.drop))).catch(err => alert('Not saved: ' + (err && err.message ? err.message : err)));
    }
  }
  async function saveParts(boat, i, change){
    const engines = list(boat);
    engines[i].parts = change(engines[i].parts);
    const done = opts_.save({ engine: engines[0].name, engines });
    refresh();
    await done;
  }
  // A part the engine takes. What's been used on this boat before is one tap away.
  function addPart(v, typed, problem){
    const have = list(v.boat)[at].parts, key = p => (p.what + '|' + p.number).toLowerCase(), seen = {};
    have.forEach(p => { seen[key(p)] = true; });
    const used = (v.used || []).map(p => ({ what: str(p.partName), number: str(p.partNumber) }))
      .filter(p => p.what && !seen[key(p)] && (seen[key(p)] = true)).slice(0, 8);
    const i = at, picks = used.concat(COMMON.filter(n => !used.concat(have).some(p => p.what.toLowerCase() === n.toLowerCase())).map(n => ({ what: n, number: '' })));
    const d = dialog('<h3>Add a part</h3><p>' + esc(list(v.boat)[at].name || 'Engine') + '</p><div class="nme-chips">' +
      picks.map((p, n) => '<button type="button" data-pick="' + n + '">' + esc(p.what) + (p.number ? '<small>' + esc(p.number) + '</small>' : '') + '</button>').join('') + '</div>' +
      '<label><span>Part</span><input name="what" maxlength="60" autocomplete="off" value="' + esc(typed && typed.what || '') + '"></label>' +
      '<label><span>Part number</span><input name="number" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" value="' + esc(typed && typed.number || '') + '"></label>', problem);
    const what = d.querySelector('[name=what]'), number = d.querySelector('[name=number]');
    d.querySelector('.nme-chips').onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      const p = picks[Number(b.dataset.pick)]; what.value = p.what; number.value = p.number;
      if (!p.number) number.focus();
    };
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const p = { what: what.value.trim(), number: number.value.trim() };
      if (!p.what && !p.number){ what.focus(); return; }
      d.close();
      try{ await saveParts(v.boat, i, parts => parts.concat([p])); }
      catch(err){ const now = opts_.get(); if (now) addPart(now, p, 'Not saved: ' + (err && err.message ? err.message : err)); }
    };
  }
  function dialog(html, problem){
    const d = document.createElement('dialog');
    d.className = 'nme-box';
    d.dataset.nodirty = '';
    d.innerHTML = '<form>' + html + '<div class="nme-err" role="alert">' + esc(problem || '') + '</div>' +
      '<div class="nme-btns"><button type="button" class="nme-cancel">Cancel</button><button type="submit" class="nme-save">Save</button></div></form>';
    document.body.appendChild(d);
    d.querySelector('.nme-cancel').onclick = () => d.close();
    d.addEventListener('close', () => d.remove());
    d.showModal();
    return d;
  }

  // opts: title; full (this Code.gs saves serial and hours); save(patch), a promise.
  // A save that fails brings the pop-up back with what they typed.
  function edit(boat, opts, typed, problem){
    const before = list(boat), start = typed || (before.length ? before : [{}]);
    const field = (label, key, e, extra) => '<label><span>' + label + '</span><input data-k="' + key + '" autocomplete="off" value="' + esc(e[key] || '') + '"' + extra + '></label>';
    const group = (e, i) => '<fieldset>' + (i ? '<legend>Engine ' + (i + 1) + '</legend>' : '') +
      field('Make and model', 'name', e, ' maxlength="60" placeholder="e.g. Yamaha F150"') +
      (opts.full ? '<div class="nme-two">' + field('Serial number', 'serial', e, ' maxlength="40" autocapitalize="characters" spellcheck="false"') +
        field('Hours', 'hours', e, ' maxlength="8" inputmode="decimal"') + '</div>' : '') + '</fieldset>';
    const box = dialog('<h3>Engine</h3><p>' + esc(opts.title || '') + '</p><div class="nme-groups">' + start.map(group).join('') + '</div>' +
      (opts.full ? '<button type="button" class="nme-add">+ Add engine</button>' : ''), problem);
    const groups = box.querySelector('.nme-groups'), add = box.querySelector('.nme-add');
    const room = () => { if (add) add.hidden = groups.children.length >= MAX; };
    if (add) add.onclick = () => {
      groups.insertAdjacentHTML('beforeend', group({}, groups.children.length));
      groups.lastChild.querySelector('input').focus();
      room();
    };
    room();
    box.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const read = Array.from(groups.children, g => {
        const e = { name: '', serial: '', hours: '' };
        g.querySelectorAll('input').forEach(inp => { e[inp.dataset.k] = inp.value.trim(); });
        return e;
      });
      let patch;
      if (!opts.full){
        const name = read[0].name;
        if (name === str(boat.engine)){ box.close(); return; }
        patch = { engine: name };
      } else {
        const now = new Date().toISOString();
        const engines = read.map((e, i) => {
          const hours = e.hours.replace(/[,\s]|h(ou)?rs?$/gi, '');
          const old = before[i] || {};
          return { name: e.name, serial: e.serial, hours: hours, hoursAt: !hours ? '' : (hours === old.hours && old.hoursAt ? old.hoursAt : now), parts: old.parts || [] };
        });
        if (engines.some(e => e.hours && !(Number(e.hours) >= 0))){ box.querySelector('.nme-err').textContent = 'Hours is a number.'; return; }
        const kept = engines.filter(filled);
        if (JSON.stringify(kept) === JSON.stringify(before)){ box.close(); return; }
        patch = { engine: kept.length ? kept[0].name : '', engines: kept };
      }
      box.close();
      try{ await opts.save(patch); }
      catch(err){ edit(boat, opts, read, 'Not saved: ' + (err && err.message ? err.message : err)); }
    };
    if (!typed && !before.length) box.querySelector('input').focus();
  }

  const css = document.createElement('style');
  css.textContent =
    '.nme{ box-sizing:border-box; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; min-width:0; min-height:44px; margin:0; padding:10px 12px; border:2px solid #16365c; border-radius:14px; background:#fff; color:#16365c; font:inherit; text-align:center; cursor:pointer; }' +
    '.nme:disabled{ cursor:default; opacity:1; } .nme:active:not(:disabled){ background:#e3edf8; }' +
    '.nme-label{ color:#16365c; font-size:16px; font-weight:700; line-height:1.2; }' +
    '.nme .nme-icon{ flex:none; width:78px; height:65px; }' +
    '.nme-names{ display:flex; flex-direction:column; max-width:100%; color:#0b1a2b; font-size:15px; line-height:1.3; overflow-wrap:anywhere; } .nme-names b{ font-weight:600; }' +
    '.nme-none .nme-names{ color:#1d5fa8; font-weight:700; }' +
    '.nme-page{ box-sizing:border-box; width:100vw; height:100vh; height:100dvh; max-width:none; max-height:none; margin:0; padding:0 0 16px; border:0; background:#f2f5f9; color:#0b1a2b; font-family:Inter, system-ui, sans-serif; overflow:auto; }' +
    '.nme-page[open]{ display:flex; flex-direction:column; gap:16px; }' +
    '.nme-top{ flex:none; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 16px 10px 20px; background:#0b1a2b; border-bottom:4px solid #d9a441; color:#fff; font-size:24px; font-weight:700; }' +
    '.nme-close{ flex:none; width:48px; height:48px; border:0; border-radius:50%; background:#16365c; color:#fff; font-size:28px; line-height:1; cursor:pointer; }' +
    '.nme-tabs{ flex:none; display:flex; gap:8px; padding:0 16px; overflow-x:auto; }' +
    '.nme-tabs button{ flex:none; min-height:48px; padding:0 20px; border:2px solid #16365c; border-radius:999px; background:#fff; color:#16365c; font:700 17px Inter, system-ui, sans-serif; cursor:pointer; }' +
    '.nme-tabs button.on{ background:#16365c; color:#fff; }' +
    '.nme-cols, .nme-tabs{ box-sizing:border-box; width:100%; max-width:max(960px, 160vh); margin:0 auto; }' +
    '.nme-cols{ flex:1; display:flex; flex-direction:column; gap:16px; padding:0 16px; }' +
    '.nme-card{ display:flex; flex-direction:column; min-width:0; min-height:0; border:1px solid #d9a441; border-radius:16px; background:#fff; overflow:hidden; }' +
    '.nme-head{ flex:none; display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:64px; padding:0 14px 0 20px; background:#16365c; color:#fff; font-size:19px; font-weight:700; }' +
    '.nme-head button{ flex:none; min-height:44px; padding:0 16px; border:0; border-radius:10px; background:#d9a441; color:#2b1d00; font:700 16px Inter, system-ui, sans-serif; cursor:pointer; }' +
    '.nme-body{ flex:1; min-height:0; overflow-y:auto; padding:4px 20px 12px; }' +
    '.nme-about{ text-align:center; padding-top:16px; } .nme-about .nme-icon{ width:144px; height:120px; color:#16365c; }' +
    '.nme-about h2{ margin:8px 0 12px; font-size:30px; line-height:1.15; overflow-wrap:anywhere; }' +
    '.nme-fact{ padding:12px 0; border-top:1px solid #dbe2ea; } .nme-fact span{ display:block; color:#5b6b80; font-size:14px; font-weight:700; }' +
    '.nme-fact b{ display:block; margin-top:2px; font-size:22px; overflow-wrap:anywhere; user-select:text; -webkit-user-select:text; }' +
    '.nme-row{ display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:64px; border-bottom:1px solid #dbe2ea; }' +
    '.nme-row:last-child{ border-bottom:0; } .nme-row div{ min-width:0; padding:8px 0; overflow-wrap:anywhere; }' +
    '.nme-row b{ display:block; font-size:17px; font-weight:600; } .nme-row span{ display:block; color:#5b6b80; font-size:15px; }' +
    '.nme-row .nme-sn{ color:#0b1a2b; font-size:17px; user-select:text; -webkit-user-select:text; }' +
    '.nme-x{ flex:none; width:44px; height:44px; border:0; border-radius:10px; background:#f2f5f9; color:#5b6b80; font-size:24px; cursor:pointer; }' +
    '.nme-empty{ padding:16px 0; color:#5b6b80; font-size:16px; }' +
    '@media (min-width:901px){ .nme-cols{ display:grid; grid-template-columns:minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1.2fr); grid-template-rows:minmax(0, 1fr); min-height:0; } .nme-cols.two{ grid-template-columns:minmax(0, 1fr) minmax(0, 1.6fr); } }' +
    '.nme-chips{ display:flex; flex-wrap:wrap; gap:8px; margin-bottom:14px; }' +
    '.nme-chips button{ min-height:44px; max-width:100%; padding:4px 14px; border:2px solid #c8d2de; border-radius:12px; background:#fff; color:#16365c; font:700 15px Inter, system-ui, sans-serif; text-align:left; cursor:pointer; }' +
    '.nme-chips small{ display:block; color:#5b6b80; font-weight:600; }' +
    '.nme-box{ width:min(440px, 94vw); max-height:92vh; max-height:92dvh; padding:20px; border:0; border-radius:16px; background:#fff; color:#0b1a2b; box-shadow:0 20px 60px rgba(11,26,43,.35); overflow:auto; }' +
    '.nme-box::backdrop{ background:rgba(11,26,43,.55); }' +
    '.nme-box h3{ margin:0; font-size:22px; }' +
    '.nme-box p{ margin:2px 0 14px; color:#5b6b80; font-size:15px; }' +
    '.nme-box fieldset{ margin:0 0 12px; padding:0; border:0; min-width:0; }' +
    '.nme-box legend{ width:100%; margin:0 0 8px; padding:10px 0 0; border-top:2px solid #dbe2ea; font-size:14px; font-weight:700; color:#5b6b80; }' +
    '.nme-box label{ display:block; margin:0 0 10px; min-width:0; }' +
    '.nme-box label span{ display:block; margin-bottom:4px; font-size:13px; font-weight:700; color:#5b6b80; }' +
    '.nme-box input{ box-sizing:border-box; width:100%; height:48px; margin:0; padding:0 12px; border:2px solid #c8d2de; border-radius:10px; background:#fff; color:#0b1a2b; font:600 17px Inter, system-ui, sans-serif; }' +
    '.nme-box input:focus{ outline:none; border-color:#d9a441; background:#fbf3e2; }' +
    '.nme-two{ display:grid; grid-template-columns:minmax(0, 2fr) minmax(0, 1fr); gap:10px; }' +
    '.nme-add{ min-height:44px; padding:0; border:0; background:none; color:#1d5fa8; font:700 16px Inter, system-ui, sans-serif; cursor:pointer; }' +
    '.nme-err{ color:#b3261e; font-size:14px; font-weight:600; } .nme-err:not(:empty){ margin:6px 0; }' +
    '.nme-btns{ display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:8px; }' +
    '.nme-btns button{ height:52px; border-radius:12px; font:700 17px Inter, system-ui, sans-serif; cursor:pointer; }' +
    '.nme-cancel{ border:2px solid #16365c; background:#fff; color:#16365c; }' +
    '.nme-save{ border:2px solid #d9a441; background:#d9a441; color:#2b1d00; }';
  document.head.appendChild(css);

  return { list, local, section, open, refresh };
})();

/* The Engine section of a boat page, shared by Shop, Mobile and Office, and its pop-up.
 *
 * A boat's first engine is named in the Boats tab's `engine` column (what the old one-line
 * field saved). `engineInfo` holds the rest as JSON: serial number, hours and the day they
 * were read for each engine, and the name of a second or third one.
 */
window.NMEngine = (function(){
  const MAX = 3;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const str = v => String(v == null ? '' : v).trim();
  const filled = e => !!(e.name || e.serial || e.hours);

  function list(boat){
    let info = [];
    try{ const v = JSON.parse(boat.engineInfo || '[]'); if (Array.isArray(v)) info = v; }catch(e){}
    const all = info.length ? info : [{}];
    return all.map((e, i) => ({ name: str(i ? e && e.name : boat.engine), serial: str(e && e.serial), hours: str(e && e.hours), hoursAt: str(e && e.hoursAt) })).filter(filled);
  }
  // What a save changes on the boat, so a page can show it before the Sheet answers.
  function local(patch){
    if (!patch.engines) return { engine: patch.engine };
    return { engine: patch.engine, engineInfo: patch.engines.length ? JSON.stringify(patch.engines.map((e, i) => i ? e : { serial: e.serial, hours: e.hours, hoursAt: e.hoursAt })) : '' };
  }
  function hoursText(e){
    if (!e.hours) return '';
    const n = Number(e.hours), d = new Date(e.hoursAt);
    const when = isNaN(d) ? '' : d.toLocaleDateString('en-US', Object.assign({ month: 'short', day: 'numeric' }, d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }));
    return (isFinite(n) ? n.toLocaleString('en-US') : e.hours) + ' hrs' + (when ? ' · ' + when : '');
  }
  const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.500 6.500l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>';

  // open: what a tap runs ('' when the boat can't be changed from this page).
  function section(boat, open){
    const engines = list(boat);
    if (!engines.length) return open ? '<button type="button" class="nme nme-none" onclick="' + open + '">+ Engine</button>' : '';
    const body = engines.map(e => '<span class="nme-one"><b>' + esc(e.name || 'Engine') + '</b>' +
      (e.serial ? '<span>S/N <span class="nme-sn">' + esc(e.serial) + '</span></span>' : '') +
      (e.hours ? '<span>' + esc(hoursText(e)) + '</span>' : '') + '</span>').join('');
    return '<button type="button" class="nme"' + (open ? ' onclick="' + open + '" title="Change engine"' : ' disabled') + '>' +
      '<span class="nme-label">' + (engines.length > 1 ? 'Engines' : 'Engine') + (open ? PENCIL : '') + '</span>' + body + '</button>';
  }

  // opts: title; full (this Code.gs saves serial and hours); save(patch), a promise.
  // A save that fails brings the pop-up back with what they typed.
  function edit(boat, opts, typed, problem){
    const before = list(boat), start = typed || (before.length ? before : [{}]);
    const box = document.createElement('dialog');
    box.className = 'nme-box';
    box.dataset.nodirty = '';
    const field = (label, key, e, extra) => '<label><span>' + label + '</span><input data-k="' + key + '" autocomplete="off" value="' + esc(e[key] || '') + '"' + extra + '></label>';
    const group = (e, i) => '<fieldset>' + (i ? '<legend>Engine ' + (i + 1) + '</legend>' : '') +
      field('Make and model', 'name', e, ' maxlength="60" placeholder="e.g. Yamaha F150"') +
      (opts.full ? '<div class="nme-two">' + field('Serial number', 'serial', e, ' maxlength="40" autocapitalize="characters" spellcheck="false"') +
        field('Hours', 'hours', e, ' maxlength="8" inputmode="decimal"') + '</div>' : '') + '</fieldset>';
    box.innerHTML = '<form><h3>Engine</h3><p>' + esc(opts.title || '') + '</p><div class="nme-groups">' + start.map(group).join('') + '</div>' +
      (opts.full ? '<button type="button" class="nme-add">+ Add engine</button>' : '') +
      '<div class="nme-err" role="alert">' + esc(problem || '') + '</div>' +
      '<div class="nme-btns"><button type="button" class="nme-cancel">Cancel</button><button type="submit" class="nme-save">Save</button></div></form>';
    document.body.appendChild(box);
    const groups = box.querySelector('.nme-groups'), add = box.querySelector('.nme-add');
    const room = () => { if (add) add.hidden = groups.children.length >= MAX; };
    if (add) add.onclick = () => {
      groups.insertAdjacentHTML('beforeend', group({}, groups.children.length));
      groups.lastChild.querySelector('input').focus();
      room();
    };
    room();
    box.querySelector('.nme-cancel').onclick = () => box.close();
    box.addEventListener('close', () => box.remove());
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
          return { name: e.name, serial: e.serial, hours: hours, hoursAt: !hours ? '' : (hours === old.hours && old.hoursAt ? old.hoursAt : now) };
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
    box.showModal();
    if (!typed && !before.length) box.querySelector('input').focus();
  }

  const css = document.createElement('style');
  css.textContent =
    '.nme{ display:flex; flex-direction:column; gap:8px; align-items:flex-start; justify-content:flex-start; min-width:0; margin:0; padding:0; border:0; background:none; color:#0b1a2b; font:inherit; text-align:left; cursor:pointer; }' +
    '.nme:disabled{ cursor:default; opacity:1; color:#0b1a2b; }' +
    '.nme-label{ display:flex; align-items:center; gap:6px; font-size:12px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:#5b6b80; }' +
    '.nme-label svg{ width:14px; height:14px; color:#1d5fa8; }' +
    '.nme-one{ display:flex; flex-direction:column; max-width:100%; font-size:15px; line-height:1.35; color:#5b6b80; overflow-wrap:anywhere; }' +
    '.nme-one b{ font-size:18px; color:#0b1a2b; }' +
    '.nme-one + .nme-one{ padding-top:8px; border-top:1px solid #dbe2ea; align-self:stretch; }' +
    '.nme-sn{ color:#0b1a2b; font-weight:600; user-select:text; -webkit-user-select:text; }' +
    '.nme.nme-none{ min-height:40px; justify-content:center; color:#1d5fa8; font-size:18px; font-weight:600; }' +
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

  return { list, local, section, edit };
})();

// Job names: one wording for the same work, and what the crew does over and over,
// worked out from past jobs and parts. Shared by Mobile, Shop and Office.
(function(){
  const TEST_BOAT = 'b999', DAY = 86400000;
  // A boat move: "Launch", "Haul and block", "Move from A7 to B4". Not "Move battery".
  const isMoveName = name => /^\s*(launch|haul)\b/i.test(name || '') || /^\s*move\s*($|((the\s+)?boat|from|to|off|onto|into|out)\b)/i.test(name || '');
  const isMove = t => !!(t && (t.moveType || isMoveName(t.name)));

  // Service work, in the order a job name lists it. also: other ways people write the same thing.
  // verb: what it means with no verb picked, when that isn't Replace.
  const ITEMS = [
    { name: 'Oil', also: ['engine oil'] },
    { name: 'Oil filter', also: ['filter'] },
    { name: 'Gear oil', also: ['gear lube', 'lower unit oil'] },
    { name: 'Fuel filter' },
    { name: 'Fuel' },
    { name: 'Antifreeze' },
    { name: 'Fresh water system', also: ['freshwater system'], verb: 'Winterize' }
  ];
  const squash = s => String(s || '').toLowerCase().replace(/\b(change[ds]?|changing|the|new)\b/g, '').replace(/[^a-z0-9]+/g, '');
  const split = name => String(name || '').split(/,|&|\+|;|\band\b/i).map(squash).filter(Boolean);
  // "Oil change, oil filter & antifreeze." and "Oil, oil filter and antifreeze" are the same job.
  const jobKey = name => split(name).sort().join('|');
  const itemOf = {};
  ITEMS.forEach(it => [it.name].concat(it.also || []).forEach(n => { itemOf[squash(n)] = it.name; }));

  const clean = s => String(s || '').replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '');
  const upper = s => s.charAt(0).toUpperCase() + s.slice(1);
  // Makes keep their capital in the middle of a name; anything else loses it.
  const MAKES = /^(yamaha|mercury|mercruiser|honda|suzuki|evinrude|johnson|tohatsu|volvo|yanmar|westerbeke|universal|perkins|cummins|caterpillar|racor|garmin|raymarine|lowrance|simrad|furuno|bennett|lenco|jabsco|rule|shurflo)$/i;
  const lower = s => /^[A-Z][a-z]+\b/.test(s) && !MAKES.test(s.match(/^[A-Za-z]+/)[0]) ? s.charAt(0).toLowerCase() + s.slice(1) : s;

  const VERBS = ['Replace', 'Repair', 'Install', 'Check', 'Winterize'];
  const VERB = new RegExp('^\\s*(' + VERBS.join('|') + ')\\b\\s*', 'i');
  const verbOf = name => { const m = String(name || '').match(VERB); return m ? upper(m[1].toLowerCase()) : ''; };
  // The service items a name is made of ("Replace oil and oil filter", "Oil change"), or null when there's anything else in it.
  function parts(name){
    const keys = split(String(name || '').replace(VERB, '')), got = keys.map(k => itemOf[k]);
    // "Filter" on its own could be any filter.
    return got.length && got.every(Boolean) && (keys.indexOf('filter') === -1 || got.indexOf('Oil') !== -1) ? got : null;
  }
  // "Replace oil, oil filter, and antifreeze". Service items are replaced unless it says otherwise.
  const usual = names => { const v = ITEMS.filter(it => names.indexOf(it.name) !== -1).map(it => it.verb || 'Replace'); return v.every(x => x === v[0]) ? v[0] : 'Replace'; };
  function join(names, verb){
    const list = ITEMS.map(it => it.name).filter(n => names.indexOf(n) !== -1).map(lower);
    return list.length ? (verb || usual(names)) + ' ' + (list.length < 3 ? list.join(' and ') : list.slice(0, -1).join(', ') + ', and ' + list[list.length - 1]) : '';
  }

  // The standard wording for a name someone typed.
  // data: when given, a job done before keeps the wording it had.
  function std(name, data){
    const s = clean(name); if (!s) return '';
    if (!s.replace(VERB, '')) return ''; // "Replace" what?
    const got = parts(s); if (got) return join(got, verbOf(s));
    if (/^(splash|put (the )?(boat )?(back )?in(to)? (the )?water|launch (the )?boat)$/i.test(s)) return 'Launch';
    if (/^((pull|haul) ?(out)? ?(the )?boat( out)?|pull out|haul out|take (the )?boat out( of (the )?water)?)$/i.test(s)) return 'Haul';
    if (isMoveName(s)) return upper(s);
    let out = s;
    const m = s.match(/^([^,&+]+?)\s+(repair|replacement|replace|install|installation|installed|replaced|repaired)$/i);
    if (m && !/\band\b/i.test(s)) out = { rep: 'Repair ', repl: 'Replace ', inst: 'Install ' }[/^repl/i.test(m[2]) ? 'repl' : /^rep/i.test(m[2]) ? 'rep' : 'inst'] + lower(m[1]);
    out = upper(out);
    if (data){ const same = past(data).find(j => jobKey(j.name) === jobKey(out)); if (same) return same.name; }
    return out;
  }

  // Every different job the crew has had, most often first, in its standard wording.
  function past(data){
    const by = {}, seen = {};
    (data.completedTasks || []).concat(data.tasks || []).forEach(t => {
      const name = std(t.name), k = jobKey(name);
      if (!k || seen[t.taskId] || t.boatId === TEST_BOAT || isMove({ moveType: t.moveType, name })) return;
      seen[t.taskId] = true;
      const j = by[k] || (by[k] = { name, n: 0, done: 0, last: '' });
      j.n++; if (t.completedAt) j.done++;
      if (String(t.completedAt || '') > j.last) j.last = String(t.completedAt);
    });
    return Object.keys(by).map(k => by[k]).sort((a, b) => b.n - a.n || b.last.localeCompare(a.last));
  }
  // Jobs done at least twice that aren't made of service items, like "Spring commissioning".
  const regulars = data => past(data).filter(j => j.done > 1 && !parts(j.name)).slice(0, 4).map(j => j.name);
  // Jobs that fit what's being typed: every word starts a word in the name.
  function suggest(data, typed, max){
    const want = String(typed || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    if (!want.length || want.join('').length < 2) return [];
    return past(data).map(j => j.name).filter(n => {
      const have = n.toLowerCase().split(/[^a-z0-9]+/);
      return n.toLowerCase() !== clean(typed).toLowerCase() && want.every(w => have.some(h => h.indexOf(w) === 0));
    }).slice(0, max || 3);
  }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CSS = '.nmj{display:flex;flex-direction:column;gap:12px;margin:0 0 16px}.nmj:empty{display:none}' +
    '.nmj-row{display:flex;flex-wrap:wrap;gap:8px}.nmj-row:empty{display:none}.nmj-row+.nmj-row{padding-top:12px;border-top:1px solid #dde3ea}.nmj-hits:empty+.nmj-row{padding-top:0;border-top:0}' +
    '.nmj button{min-height:48px;padding:0 16px;border:2px solid #dde3ea;border-radius:999px;background:#fff;color:#16365c;font:600 16px Inter,system-ui,sans-serif;cursor:pointer}' +
    '.nmj button.on{border-color:#d9a441;background:#f8ecd2;color:#2b1d00}' +
    '.nmj button.nmj-move{display:inline-flex;align-items:center;gap:8px;border-color:#16365c;border-radius:12px;background:#16365c;color:#fff}' +
    '.nmj button.nmj-move.on{border-color:#d9a441;background:#d9a441;color:#2b1d00}.nmj-move.on .locico{filter:brightness(0)}' +
    '.nmj-hits{flex-direction:column;flex-wrap:nowrap}.nmj-hits button{border-radius:12px;padding:8px 16px;text-align:left}' +
    '@media(max-width:560px){.nmj button{font-size:15px;min-height:46px}.nmj-verbs{gap:4px}.nmj .nmj-verbs button{flex:1 1 auto;padding:0 3px;font-size:14px}}';
  // The buttons under a job name box. They write the name into the box, and light up to match what's in it.
  // o: { input, data(), moves: ['launch', 'haul', 'move'], pickSpot(done(name)), changed(name) }
  function picker(box, o){
    if (!document.getElementById('nmjCss')){ const st = document.createElement('style'); st.id = 'nmjCss'; st.textContent = CSS; document.head.appendChild(st); }
    const more = regulars(o.data());
    const btn = (kind, v, label) => '<button type="button" data-' + kind + '="' + esc(v) + '" aria-pressed="false">' + (label || esc(v)) + '</button>';
    const MOVE = { launch: ['Launch', 'sling'], haul: ['Haul', 'sling'], move: ['Move', 'slip'] };
    box.className = 'nmj';
    box.innerHTML = '<div class="nmj-row nmj-hits"></div><div class="nmj-row nmj-verbs">' + VERBS.map(v => btn('verb', v)).join('') + '</div>' +
      '<div class="nmj-row nmj-items">' + ITEMS.map(it => btn('item', it.name)).join('') + '</div>' +
      // Whole jobs, which Replace and the rest don't go in front of.
      '<div class="nmj-row">' + more.map(n => btn('job', n)).join('') + (o.moves || []).map(k => '<button type="button" class="nmj-move" data-move="' + k + '" aria-pressed="false"><i class="locico ' + MOVE[k][1] + '"></i>' + MOVE[k][0] + '</button>').join('') + '</div>';
    const hits = box.querySelector('.nmj-hits');
    const light = () => {
      const v = o.input.value, got = parts(v) || [], verb = verbOf(v) || (got.length ? usual(got) : ''), move = isMoveName(v) ? v.trim().split(/\s/)[0].toLowerCase() : '';
      box.querySelectorAll('button[aria-pressed]').forEach(b => {
        const d = b.dataset, on = d.item ? got.indexOf(d.item) !== -1 : d.job ? jobKey(d.job) === jobKey(v) : d.verb ? d.verb === verb : d.move === move;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      });
      hits.innerHTML = got.length || move || !v.replace(VERB, '').trim() ? '' : suggest(o.data(), v).map(n => '<button type="button" data-hit="' + esc(n) + '">' + esc(n) + '</button>').join('');
    };
    const set = v => { o.input.value = v; o.changed(v); light(); };
    if (o.input.nmjLight) o.input.removeEventListener('input', o.input.nmjLight); // the box outlives the buttons on Shop
    o.input.nmjLight = light;
    o.input.addEventListener('input', light);
    // Keeps the keyboard up while they tap around.
    box.addEventListener('mousedown', e => { if (document.activeElement === o.input) e.preventDefault(); });
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const v = o.input.value, d = b.dataset;
      if (d.hit) set(d.hit);
      else if (d.item){
        const got = parts(v) || [], at = got.indexOf(d.item), was = verbOf(v), own = got.length ? usual(got) : '';
        if (at === -1) got.push(d.item); else got.splice(at, 1);
        set(join(got, was) || (was && was !== own ? was + ' ' : '')); // a verb they picked stays
      } else if (d.job) set(b.classList.contains('on') ? '' : d.job);
      else if (d.verb){
        // Goes in front of what's there, in place of another one of these. The keyboard stays down: it would cover the items.
        const got = parts(v), rest = got || isMoveName(v) || more.some(n => jobKey(n) === jobKey(v)) ? '' : v.replace(VERB, '').trim();
        set(got ? join(got, d.verb) : !rest && verbOf(v) === d.verb ? '' : d.verb + ' ' + lower(rest));
        try{ if (document.activeElement === o.input) o.input.setSelectionRange(o.input.value.length, o.input.value.length); } catch(_){}
      } else if (d.move === 'move') o.pickSpot(set);
      else set(b.classList.contains('on') ? '' : MOVE[d.move][0]);
    });
    light();
  }

  const low = v => String(v || '').trim().toLowerCase();
  const partKey = p => low(p.partNumber) || low(p.partName) + '|' + low(p.supplier);
  // The parts this boat took the last time parts went on it, for the finish screen.
  // when: the day; parts: the ones not on this job yet; ids: all of them, already added or not.
  function lastParts(data, t){
    const none = { when: '', parts: [], ids: {} };
    if (!t || isMove(t)) return none;
    const open = {}, have = {};
    (data.tasks || []).forEach(x => { if (x.status !== 'done') open[x.taskId] = true; });
    const boat = (data.parts || []).filter(p => p.boatId === t.boatId && p.partName);
    boat.forEach(p => { if (p.taskId === t.taskId) have[partKey(p)] = true; });
    (data.partOrders || []).forEach(o => { if (o.taskId === t.taskId && o.status === 'held') have[partKey(o)] = true; });
    const past = boat.filter(p => p.taskId !== t.taskId && !open[p.taskId] && Date.now() - Date.parse(p.loggedAt) > DAY)
      .sort((a, b) => String(b.loggedAt).localeCompare(String(a.loggedAt)));
    if (!past.length) return none;
    const newest = Date.parse(past[0].loggedAt), visit = past.filter(p => newest - Date.parse(p.loggedAt) < 3 * DAY), ids = {};
    visit.forEach(p => { ids[p.partId] = true; });
    return { when: past[0].loggedAt, ids, parts: visit.filter(p => { const k = partKey(p); return have[k] ? false : (have[k] = true); }) };
  }
  window.NMBJobs = { isMove, isMoveName, std, past, picker, lastParts };
})();

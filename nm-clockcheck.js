// Catches clocks left running. Shared by Mobile (index.html) and Shop (board.html).
// Nothing here stops a clock by itself: the crew works odd hours, so it only asks.
// A clock counts as long once it has run LONG_MS without a break.
(function(){
  const HOUR = 3600000;
  const LONG_MS = 10 * HOUR;   // ask once a clock has run this long
  const AGAIN_MS = 4 * HOUR;   // after "I'm still working", leave them alone this long
  const KEY = 'nmbStillWorking_v1';

  function id_(seg){ return seg.taskId + '|' + seg.employee + '|' + Date.parse(seg.startedAt); }
  function answers_(){ try{ return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch(e){ return {}; } }
  function stillWorking(seg){
    const all = answers_(), now = NMTime.now();
    Object.keys(all).forEach(k => { if (now - all[k] > AGAIN_MS) delete all[k]; });
    all[id_(seg)] = now;
    try{ localStorage.setItem(KEY, JSON.stringify(all)); } catch(e){}
  }
  function isLong(seg){ return !!seg && !seg.endedAt && NMTime.now() - Date.parse(seg.startedAt) >= LONG_MS; }
  // Long, and not just answered "still working".
  function due(seg){ return isLong(seg) && !(NMTime.now() - (answers_()[id_(seg)] || 0) < AGAIN_MS); }
  function openSeg(data, taskId, who){
    return ((data && data.timeSegments) || []).find(s => s.taskId === taskId && s.employee === who && !s.endedAt) || null;
  }
  // This person's long clock, on any job but exceptTaskId.
  function dueFor(data, who, exceptTaskId){
    return ((data && data.timeSegments) || []).find(s => s.employee === who && s.taskId !== exceptTaskId && due(s)) || null;
  }

  // A clock tapped by mistake: this little time doesn't make someone part of a job.
  const STRAY_MS = 60000;
  // Everyone with time on a job: { name: { ms, open, done } }.
  function crew(data, t){
    const by = {}, tapped = String(t.doneRequested || '').split(',').map(x => x.trim());
    ((data && data.timeSegments) || []).forEach(s => {
      if (s.taskId !== t.taskId || !s.employee) return;
      const c = by[s.employee] || (by[s.employee] = { ms: 0, open: false, done: tapped.indexOf(s.employee) !== -1, last: '' });
      const from = Date.parse(s.startedAt);
      if (s.endedAt) c.ms += Number(s.ms) || Math.max(0, Date.parse(s.endedAt) - from) || 0;
      else { c.open = true; c.ms += Math.max(0, NMTime.now() - from); }
      if (String(s.startedAt) >= c.last){ c.last = String(s.startedAt); c.finished = !!s.finished; }
    });
    Object.keys(by).forEach(n => { const c = by[n]; c.done = !c.open && (c.done || c.finished); });
    return by;
  }
  // Who still has to tap Done before the job closes, besides "who". The same rule as
  // clockOut_ in Code.gs, which skips stray taps once it sends clockRules.
  function waitingOn(data, t, who){
    const by = crew(data, t);
    return Object.keys(by).filter(n => n !== who && !by[n].done && (by[n].open || !data.clockRules || by[n].ms >= STRAY_MS));
  }

  const day0 = ms => new Date(ms).setHours(0, 0, 0, 0);
  const clock = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  function dayName(ms){
    const days = Math.round((day0(NMTime.now()) - day0(ms)) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  const when = ms => dayName(ms) + ' at ' + clock(ms);
  const whenIn = ms => when(ms).replace(/^(Today|Yesterday)/, w => w.toLowerCase()); // inside a sentence
  function length(ms){
    const m = Math.max(0, Math.floor(ms / 60000)), h = Math.floor(m / 60);
    return h ? h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min';
  }
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

  const css = '.nmck{position:fixed;inset:0;z-index:10000;display:flex;align-items:flex-end;justify-content:center;padding:12px 12px calc(12px + env(safe-area-inset-bottom));background:rgba(11,26,43,.6)}' +
    '@media (min-width:700px){.nmck{align-items:center}}' +
    '.nmck-box{width:100%;max-width:456px;max-height:100%;overflow-y:auto;box-sizing:border-box;padding:24px;background:#fff;color:#0b1a2b;border-top:4px solid #d9a441;border-radius:24px;box-shadow:0 8px 32px rgba(11,26,43,.35);font-family:Inter,system-ui,sans-serif;text-align:left}' +
    '.nmck h2{margin:0 0 8px;font-family:"Space Grotesk",Inter,sans-serif;font-size:23px;font-weight:600;line-height:1.25;overflow-wrap:anywhere}' +
    '.nmck p{margin:0 0 20px;font-size:17px;line-height:24px;color:#4a5768;overflow-wrap:anywhere}' +
    '.nmck button{font-family:inherit;cursor:pointer}' +
    '.nmck-btn{display:block;width:100%;min-height:56px;margin-top:12px;border:0;border-radius:16px;font-size:18px;font-weight:600}' +
    '.nmck-btn.main{background:#d9a441;color:#2b1d00}.nmck-btn.alt{background:#16365c;color:#fff}' +
    '.nmck-btn:disabled{opacity:.4;cursor:default}' +
    '.nmck-link{display:block;width:100%;min-height:44px;margin-top:8px;border:0;background:none;color:#4a5768;font-size:16px;font-weight:600;text-decoration:underline}' +
    '.nmck-days{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}' +
    '.nmck-day{min-height:48px;padding:0 16px;border:2px solid #c9d9ea;border-radius:12px;background:#fff;color:#16365c;font-size:16px;font-weight:600}' +
    '.nmck-day.on{border-color:#16365c;background:#16365c;color:#fff}' +
    '.nmck input{box-sizing:border-box;width:100%;height:56px;padding:0 16px;border:2px solid #c9d9ea;border-radius:12px;background:#fff;color:#0b1a2b;font-family:inherit;font-size:22px;-webkit-appearance:none;appearance:none}' +
    '.nmck-hm{display:grid;grid-template-columns:1fr 1fr;gap:12px}.nmck-hm label{display:flex;align-items:center;gap:8px;font-size:17px;font-weight:600;color:#4a5768}' +
    '.nmck-sum{min-height:24px;margin-top:8px;font-size:16px;font-weight:600;color:#16365c}.nmck-sum.bad{color:#a8332a}';

  function addCss(){
    if (document.getElementById('nmckCss')) return;
    const st = document.createElement('style'); st.id = 'nmckCss'; st.textContent = css; document.head.appendChild(st);
  }

  let open_ = null;
  function busy(){ return !!open_; }
  function close(){ if (open_) open_(null); }

  // Asks about one running clock. o: { who, job, boat, startedAt, mine, where, now, later }
  //   mine: the person is being asked on their own phone ("you")
  //   now / later: wording of the "not earlier" button and of the way out
  // Gives null (backed out), { now: true }, or { at, note } for an earlier stop.
  function ask(o){
    if (open_) open_(null);
    addCss();
    const start = Date.parse(o.startedAt);
    const ov = document.createElement('div');
    ov.className = 'nmck';
    ov.innerHTML = '<div class="nmck-box" role="alertdialog" aria-modal="true" aria-labelledby="nmckT"></div>';
    document.body.appendChild(ov);
    const box = ov.firstChild;
    const head = (title, text) => '<h2 id="nmckT">' + esc(title) + '</h2><p>' + esc(text) + '</p>';
    const job = o.job + (o.boat ? ' on ' + o.boat : '');
    const you = o.mine ? 'you' : o.who;
    return new Promise(resolve => {
      open_ = out => { open_ = null; ov.remove(); resolve(out); };
      function first(){
        box.innerHTML = head(o.mine ? 'Still on ' + job + '?' : 'Is ' + o.who + ' still on ' + job + '?',
          (o.mine ? 'Your' : o.who + '\u2019s') + ' clock has been running ' + length(NMTime.now() - start) + ', since ' + whenIn(start) + '.') +
          '<button type="button" class="nmck-btn main" data-a="now">' + esc(o.now || (o.mine ? 'I\u2019m still working' : 'Still working')) + '</button>' +
          '<button type="button" class="nmck-btn alt" data-a="earlier">' + esc(o.mine ? 'I stopped earlier' : o.who + ' stopped earlier') + '</button>' +
          '<button type="button" class="nmck-link" data-a="later">' + esc(o.later || 'Not sure, ask me later') + '</button>';
        box.querySelector('[data-a=now]').onclick = () => open_({ now: true });
        box.querySelector('[data-a=earlier]').onclick = second;
        box.querySelector('[data-a=later]').onclick = () => open_(null);
      }
      function second(){
        const days = [];
        for (let d = new Date(day0(start)); d.getTime() <= day0(NMTime.now()); d.setDate(d.getDate() + 1)) days.push(d.getTime());
        const shown = days.length > 8 ? [days[0]].concat(days.slice(-7)) : days;
        let day = shown.length === 1 ? shown[0] : null;
        box.innerHTML = head('When did ' + you + ' stop?', job + '. Started ' + when(start) + '.') +
          '<div class="nmck-days">' + shown.map(d => '<button type="button" class="nmck-day' + (d === day ? ' on' : '') + '" data-d="' + d + '">' + esc(dayName(d)) + '</button>').join('') + '</div>' +
          '<input type="time" aria-label="Time stopped">' +
          '<div class="nmck-sum" role="status"></div>' +
          '<button type="button" class="nmck-btn main" data-a="save" disabled>Save</button>' +
          '<button type="button" class="nmck-link" data-a="back">Back</button>';
        const input = box.querySelector('input'), sum = box.querySelector('.nmck-sum'), save = box.querySelector('[data-a=save]');
        const picked = () => {
          if (day == null || !input.value) return null;
          const [h, m] = input.value.split(':').map(Number), d = new Date(day);
          d.setHours(h, m, 0, 0);
          return d.getTime();
        };
        const check = () => {
          const t = picked();
          let bad = '';
          if (t != null && t <= start) bad = 'That is before the clock started (' + when(start) + ').';
          else if (t != null && t > NMTime.now()) bad = 'That time hasn\u2019t happened yet.';
          sum.textContent = t == null ? '' : bad || length(t - start) + ' on this job';
          sum.classList.toggle('bad', !!bad);
          save.disabled = t == null || !!bad;
          return save.disabled ? null : t;
        };
        box.querySelectorAll('.nmck-day').forEach(b => b.onclick = () => {
          day = Number(b.dataset.d);
          box.querySelectorAll('.nmck-day').forEach(x => x.classList.toggle('on', x === b));
          check();
        });
        input.oninput = input.onchange = check;
        save.onclick = () => {
          const t = check(); if (t == null) return;
          const at = new Date(t).toISOString(), asked = new Date(NMTime.now());
          // Goes in the Event Log beside the stop, so the office can see it was
          // typed in later and what the clock said before.
          const stamp = ms => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          open_({ at, note: 'Stop time entered later (' + (o.where || 'app') + ', ' + stamp(asked.getTime()) + '): ' + o.who + ' stopped ' + stamp(t) +
            '. The clock had been running since ' + stamp(start) + ', ' + length(asked.getTime() - start) + ' when asked.' });
        };
        box.querySelector('[data-a=back]').onclick = first;
      }
      first();
    });
  }

  // Done on a job nobody started. o: { job, boat, who, where, endsAt }
  //   endsAt: when that work ended, if they've been timing another job since then
  // Gives null (backed out), { ms: 0 }, or { startedAt, at, note }.
  function askLength(o){
    if (open_) open_(null);
    addCss();
    const ov = document.createElement('div');
    ov.className = 'nmck';
    const picks = [15, 30, 45, 60, 90, 120, 180, 240];
    ov.innerHTML = '<form class="nmck-box" role="alertdialog" aria-modal="true" aria-labelledby="nmckT" autocomplete="off"><h2 id="nmckT">How long did it take?</h2><p>' + esc(o.job + (o.boat ? ' on ' + o.boat : '')) + '</p>' +
      '<div class="nmck-days">' + picks.map(m => '<button type="button" class="nmck-day" data-m="' + m + '">' + length(m * 60000) + '</button>').join('') + '</div>' +
      '<div class="nmck-hm"><label><input name="h" inputmode="numeric" maxlength="2">h</label><label><input name="m" inputmode="numeric" maxlength="3">min</label></div>' +
      '<button type="submit" class="nmck-btn main" disabled>Done</button>' +
      '<button type="button" class="nmck-link" data-a="none">No time to add</button>' +
      '<button type="button" class="nmck-link" data-a="back">Back</button></form>';
    document.body.appendChild(ov);
    const form = ov.firstChild, h = form.elements.namedItem('h'), m = form.elements.namedItem('m'), save = form.querySelector('[type=submit]');
    return new Promise(resolve => {
      open_ = out => { open_ = null; ov.remove(); resolve(out); };
      const mins = () => (parseInt(h.value, 10) || 0) * 60 + (parseInt(m.value, 10) || 0);
      const check = () => {
        const n = mins();
        save.disabled = !(n > 0 && n <= 24 * 60);
        form.querySelectorAll('.nmck-day').forEach(b => b.classList.toggle('on', Number(b.dataset.m) === n));
      };
      form.oninput = check;
      form.querySelectorAll('.nmck-day').forEach(b => b.onclick = () => { const n = Number(b.dataset.m); h.value = Math.floor(n / 60) || ''; m.value = n % 60 || ''; check(); });
      form.querySelector('[data-a=none]').onclick = () => open_({ ms: 0 });
      form.querySelector('[data-a=back]').onclick = () => open_(null);
      form.onsubmit = e => {
        e.preventDefault();
        if (save.disabled) return;
        const ms = mins() * 60000, end = o.endsAt ? Date.parse(o.endsAt) : NMTime.now();
        open_({ ms, startedAt: new Date(end - ms).toISOString(), at: new Date(end).toISOString(),
          note: 'Time typed in at Done (' + (o.where || 'app') + '): ' + o.who + ' said it took ' + length(ms) + '. ' + (o.ran ? 'The clock had only just been started.' : 'Nobody had started a clock.') });
      };
    });
  }

  // When this person last stopped a clock before "before": { at, job }, or null.
  function lastStop(data, who, before){
    let best = null;
    const see = (at, job) => { const x = Date.parse(at); if (x <= before && (!best || x > best.at)) best = { at: x, job }; };
    ((data && data.timeSegments) || []).forEach(s => {
      if (s.employee === who && s.endedAt) see(s.endedAt, (((data.tasks || []).find(t => t.taskId === s.taskId)) || {}).name || 'another job');
    });
    ((data && data.entries) || []).forEach(e => { if (e.employee === who && e.segEnd) see(e.segEnd, e.taskName || 'another job'); });
    return best;
  }
  // "I started at 2:30", for a clock that was started late.
  // o: { job, boat, who, mine, where, startedAt, after: lastStop() }. Gives null or { startedAt, note }.
  function askStart(o){
    if (open_) open_(null);
    addCss();
    const start = Date.parse(o.startedAt), ov = document.createElement('div');
    ov.className = 'nmck';
    ov.innerHTML = '<form class="nmck-box" role="alertdialog" aria-modal="true" aria-labelledby="nmckT" autocomplete="off"><h2 id="nmckT">When did ' + esc(o.mine ? 'you' : o.who) + ' start?</h2>' +
      '<p>' + esc(o.job + (o.boat ? ' on ' + o.boat : '')) + '. Clock started ' + esc(whenIn(start)) + '.</p>' +
      '<div class="nmck-days">' + [15, 30, 60, 120, 180].map(m => '<button type="button" class="nmck-day" data-m="' + m + '">' + length(m * 60000) + ' earlier</button>').join('') + '</div>' +
      '<input type="time" aria-label="Time started">' +
      '<div class="nmck-sum" role="status"></div>' +
      '<button type="submit" class="nmck-btn main" disabled>Save</button>' +
      '<button type="button" class="nmck-link" data-a="back">Back</button></form>';
    document.body.appendChild(ov);
    const form = ov.firstChild, input = form.querySelector('input'), sum = form.querySelector('.nmck-sum'), save = form.querySelector('[type=submit]');
    let at = null;
    return new Promise(resolve => {
      open_ = out => { open_ = null; ov.remove(); resolve(out); };
      const check = () => {
        const bad = at != null && o.after && at < o.after.at;
        save.disabled = at == null || bad;
        sum.classList.toggle('bad', !!bad);
        sum.textContent = at == null ? '' : bad ? (o.mine ? 'Your' : o.who + '\u2019s') + ' clock was on ' + o.after.job + ' until ' + clock(o.after.at) + '.'
          : 'Adds ' + length(start - at) + (dayName(at) === dayName(start) ? '' : ', from ' + whenIn(at));
      };
      const two = n => String(n).padStart(2, '0');
      form.querySelectorAll('.nmck-day').forEach(b => b.onclick = () => {
        at = start - Number(b.dataset.m) * 60000;
        const d = new Date(at); input.value = two(d.getHours()) + ':' + two(d.getMinutes());
        form.querySelectorAll('.nmck-day').forEach(x => x.classList.toggle('on', x === b)); check();
      });
      // A time later in the day than the clock's own start means the day before.
      input.oninput = () => {
        form.querySelectorAll('.nmck-day').forEach(x => x.classList.remove('on'));
        at = null;
        if (input.value){
          const [h, m] = input.value.split(':').map(Number), d = new Date(start); d.setHours(h, m, 0, 0);
          if (d.getTime() >= start) d.setDate(d.getDate() - 1);
          at = d.getTime();
        }
        check();
      };
      form.querySelector('[data-a=back]').onclick = () => open_(null);
      form.onsubmit = e => {
        e.preventDefault();
        if (save.disabled) return;
        open_({ startedAt: new Date(at).toISOString(), note: 'Start time typed in (' + (o.where || 'app') + '): ' + o.who + ' started ' + whenIn(at) + '. The clock was started ' + whenIn(start) + '.' });
      };
    });
  }
  // The moment this person last stopped on a job they've paused: Done on a paused job counts from then.
  function pausedAt(data, taskId, who){
    const mine = ((data && data.timeSegments) || []).filter(s => s.taskId === taskId && s.employee === who);
    return mine.length && mine.every(s => s.endedAt) ? new Date(Math.max.apply(null, mine.map(s => Date.parse(s.endedAt)))).toISOString() : '';
  }

  window.NMBClock = { LONG_MS, isLong, due, dueFor, openSeg, stillWorking, STRAY_MS, crew, waitingOn, lastStop, pausedAt, ask, askLength, askStart, busy, close, when, length };
})();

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
    const all = answers_(), now = Date.now();
    Object.keys(all).forEach(k => { if (now - all[k] > AGAIN_MS) delete all[k]; });
    all[id_(seg)] = now;
    try{ localStorage.setItem(KEY, JSON.stringify(all)); } catch(e){}
  }
  function isLong(seg){ return !!seg && !seg.endedAt && Date.now() - Date.parse(seg.startedAt) >= LONG_MS; }
  // Long, and not just answered "still working".
  function due(seg){ return isLong(seg) && !(Date.now() - (answers_()[id_(seg)] || 0) < AGAIN_MS); }
  function openSeg(data, taskId, who){
    return ((data && data.timeSegments) || []).find(s => s.taskId === taskId && s.employee === who && !s.endedAt) || null;
  }
  // This person's long clock, on any job but exceptTaskId.
  function dueFor(data, who, exceptTaskId){
    return ((data && data.timeSegments) || []).find(s => s.employee === who && s.taskId !== exceptTaskId && due(s)) || null;
  }

  const day0 = ms => new Date(ms).setHours(0, 0, 0, 0);
  const clock = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  function dayName(ms){
    const days = Math.round((day0(Date.now()) - day0(ms)) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  const when = ms => dayName(ms) + ' at ' + clock(ms);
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
    '.nmck-sum{min-height:24px;margin-top:8px;font-size:16px;font-weight:600;color:#16365c}.nmck-sum.bad{color:#a8332a}';

  let open_ = null;
  function busy(){ return !!open_; }
  function close(){ if (open_) open_(null); }

  // Asks about one running clock. o: { who, job, boat, startedAt, mine, where, now, later }
  //   mine: the person is being asked on their own phone ("you")
  //   now / later: wording of the "not earlier" button and of the way out
  // Gives null (backed out), { now: true }, or { at, note } for an earlier stop.
  function ask(o){
    if (open_) open_(null);
    if (!document.getElementById('nmckCss')){
      const st = document.createElement('style'); st.id = 'nmckCss'; st.textContent = css; document.head.appendChild(st);
    }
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
          (o.mine ? 'Your' : o.who + '\u2019s') + ' clock has been running ' + length(Date.now() - start) + ', since ' + when(start).replace(/^(Today|Yesterday)/, w => w.toLowerCase()) + '.') +
          '<button type="button" class="nmck-btn main" data-a="now">' + esc(o.now || (o.mine ? 'I\u2019m still working' : 'Still working')) + '</button>' +
          '<button type="button" class="nmck-btn alt" data-a="earlier">' + esc(o.mine ? 'I stopped earlier' : o.who + ' stopped earlier') + '</button>' +
          '<button type="button" class="nmck-link" data-a="later">' + esc(o.later || 'Not sure, ask me later') + '</button>';
        box.querySelector('[data-a=now]').onclick = () => open_({ now: true });
        box.querySelector('[data-a=earlier]').onclick = second;
        box.querySelector('[data-a=later]').onclick = () => open_(null);
      }
      function second(){
        const days = [];
        for (let d = new Date(day0(start)); d.getTime() <= day0(Date.now()); d.setDate(d.getDate() + 1)) days.push(d.getTime());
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
          else if (t != null && t > Date.now()) bad = 'That time hasn\u2019t happened yet.';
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
          const at = new Date(t).toISOString(), asked = new Date();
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

  window.NMBClock = { LONG_MS, isLong, due, dueFor, openSeg, stillWorking, ask, busy, close, when, length };
})();

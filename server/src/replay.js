'use strict';
// Works out everyone's clocks from the taps, in the order they were tapped,
// whatever order they arrived in. No database here, so it is easy to test.
//
// A tap: { id (arrival order), kind, task, emp, at, rec (when it arrived), p (the rest) }, times in ms.
//   start, stop, done          one person's own clock. done.p.from: they typed in when they started
//   earlier                    "I started at p.to": moves a running clock's start back
//   set, complete              the older whole-job buttons: p.status, p.end, p.who / p.by
//   reset, archive, delete     the Test button; replaced by a new work order; deleted
//   istart, idone, icomplete   what the Sheet already had when it was loaded
const NEAR = 60000;     // two devices' clocks can differ by this much
const STRAY = 60000;    // under a minute on a job doesn't count as working on it
const DAY = 86400000;

// A tap that arrives within a minute of a later one by the same person counts as
// coming after it, because their devices' clocks may not agree.
function inOrder(taps, corrections = []) {
  const mine = {};
  return [...taps].sort((a, b) => a.id - b.id).map(x => {
    let eff = x.at;
    if (x.emp && !x.p.imported) {
      const list = mine[x.emp] = mine[x.emp] || { all: [], max: -Infinity };
      if (list.max > x.at) for (const y of list.all) if (y.at > x.at && y.at <= x.at + NEAR && y.eff > eff) eff = y.eff;
      list.all.push({ at: x.at, eff }); if (x.at > list.max) list.max = x.at;
    }
    return { x, eff };
  }).concat(corrections.map((c, i) => ({ x: { ...c, id: 1e12 + i, kind: 'fix', p: {} }, eff: c.at }))).sort((a, b) => a.eff - b.eff || a.x.id - b.x.id).map(o => o.x);
}

// tasks: [{ id, earlier, status }]. Returns { taskId: { status, segs, done, completed, ... } }.
function replay(tasks, taps, corrections = []) {
  const T = {}, open = {}, lastEnd = {}, fixed = {};
  for (const t of tasks) T[t.id] = { id: t.id, status: t.status || 'pending', earlier: Number(t.earlier) || 0, segs: [], done: new Set(), completed: null, archived: false, deleted: false, noNameMs: 0, noNameSince: null, adjust: 0, lostClock: false };

  const running = t => t.segs.filter(s => s.end === null);
  const refresh = t => { t.status = running(t).length ? 'active' : 'paused'; };
  const close = (s, at) => { s.end = Math.max(s.start, at); lastEnd[s.emp] = Math.max(lastEnd[s.emp] || 0, s.end); if (open[s.emp] === s) delete open[s.emp]; };
  const stopNoName = (t, at) => { if (t.noNameSince !== null) { t.noNameMs += Math.max(0, at - t.noNameSince); t.noNameSince = null; } };
  const closeAll = (t, at) => { const r = running(t); if (r.length) { r.forEach(s => close(s, at)); t.noNameSince = null; } else stopNoName(t, at); };
  const workers = t => [...new Set(t.segs.map(s => s.emp))];
  const reopen = (t, status, except) => { t.completed = null; t.archived = false; t.status = status; t.done = new Set(except === undefined ? [] : workers(t).filter(e => e !== except)); };
  // Loaded time this tap cuts short: they had already moved on.
  const ranPast = (emp, at) => (fixed[emp] || []).filter(s => !s.gone && s.start < at && s.end > at + NEAR);
  const begin = (t, emp, at) => {
    const s = { task: t.id, emp, start: Math.max(at, lastEnd[emp] > at && lastEnd[emp] <= at + NEAR ? lastEnd[emp] : at), end: null, src: 'tap' };
    t.segs.push(s); open[emp] = s; return s;
  };

  // The office's corrections go back on at the time they were made, each to the clock it was
  // made for, so a tap that arrives later can't undo one.
  const fix = (t, c) => {
    if (c.start === null) { t.adjust += c.adjust; if (c.newEmp && t.completed) t.completed.by = c.newEmp; return; }
    const s = t.segs.find(y => y.emp === c.emp && Math.abs(y.start - c.start) < 1000);
    if (!s) return;
    if (c.removed) { t.segs.splice(t.segs.indexOf(s), 1); s.gone = true; return; }
    if (c.newEmp) { if (open[s.emp] === s) { delete open[s.emp]; open[c.newEmp] = open[c.newEmp] || s; } s.emp = c.newEmp; s.src = 'corrected'; }
    if (c.newStart !== null) { s.start = c.newStart; s.end = c.newEnd; s.src = 'corrected'; }
  };

  for (const x of inOrder(taps, corrections)) {
    const t = T[x.task], e = x.emp, at = x.at;
    if (!t || t.deleted) continue;
    const cur = e ? open[e] : null, here = cur && cur.task === t.id;
    switch (x.kind) {
      case 'fix': fix(t, x); break;
      case 'start': {
        if (here) { t.done.delete(e); break; }
        if (t.segs.some(s => s.emp === e && Math.abs(s.start - at) < 1000)) break; // the same tap again
        if (cur) { close(cur, at); refresh(T[cur.task]); }
        const past = x.p.imported ? [] : ranPast(e, at);
        if (past.some(s => s.task === t.id)) break; // already counted
        past.forEach(s => { s.end = at; });
        if (t.completed) reopen(t, 'paused', e);
        stopNoName(t, at);
        begin(t, e, at).loaded = !!x.p.imported; t.status = 'active'; t.done.delete(e);
        break;
      }
      case 'stop': case 'done': {
        let stopped = !!here;
        if (here) close(cur, at);
        else if (x.p.from && at > x.p.from && at - x.p.from <= DAY && !t.segs.some(s => s.emp === e && Math.abs(s.start - x.p.from) < 1000)) {
          t.segs.push({ task: t.id, emp: e, start: x.p.from, end: at, src: 'typed' }); stopped = true;
          if (t.completed) break;
        }
        ranPast(e, at).filter(s => s.task === t.id).forEach(s => { s.end = at; });
        if (t.completed) break;
        if (stopped) refresh(t);
        t.done = new Set([...t.done].filter(w => t.segs.some(s => s.emp === w))); // Done from someone who never worked on it doesn't last
        if (x.kind === 'stop') { if (stopped) t.done.delete(e); break; }
        t.done.add(e);
        if (running(t).length) break;
        const ms = {}; t.segs.forEach(s => { ms[s.emp] = (ms[s.emp] || 0) + s.end - s.start; });
        if (!Object.keys(ms).every(k => t.done.has(Number(k)) || ms[k] < STRAY)) break;
        const c = { at, by: e, rec: x.rec }; // finished when the last clock on it stopped
        t.segs.forEach(s => { if (s.end > c.at) { c.at = s.end; c.by = s.emp; } });
        t.completed = c; t.status = 'done';
        break;
      }
      case 'earlier':
        if (here && x.p.to < cur.start - 999 && cur.start - x.p.to <= DAY) { cur.start = x.p.to; cur.src = 'typed'; }
        break;
      case 'set': {
        const s = x.p.status;
        if (t.completed) { reopen(t, s); if (s === 'active') t.noNameSince = at; break; }
        if (s === 'active') {
          if (!x.p.who) { if (!running(t).length && t.noNameSince === null) t.noNameSince = at; }
          else if (!running(t).some(y => y.emp === x.p.who)) {
            const other = open[x.p.who];
            if (other) { close(other, at); refresh(T[other.task]); }
            stopNoName(t, at); begin(t, x.p.who, at);
          }
        } else closeAll(t, x.p.end);
        t.status = s;
        break;
      }
      case 'complete':
        if (t.completed) break;
        closeAll(t, x.p.end);
        t.completed = { at, by: x.p.by || null, rec: x.rec }; t.status = 'done';
        break;
      case 'archive':
        if (t.completed) break;
        t.lostClock = running(t).length > 0 || t.noNameSince !== null;
        { const was = t.status; closeAll(t, at); t.status = was; }
        t.completed = { at, by: null, rec: x.rec }; t.archived = true;
        break;
      case 'delete':
        closeAll(t, at); t.deleted = true;
        break;
      case 'reset':
        if (t.completed) break;
        running(t).forEach(s => { delete open[s.emp]; });
        t.segs.forEach(s => { s.gone = true; });
        t.segs = []; t.done.clear(); t.earlier = 0; t.noNameMs = 0; t.noNameSince = null; t.adjust = 0; t.resetAt = at;
        if (t.status === 'active' || t.status === 'paused') t.status = 'pending';
        break;
      case 'istart': {
        if (cur && !cur.loaded) { close(cur, at); refresh(T[cur.task]); } // a late start from before this one
        const s = { task: t.id, emp: e, start: at, end: Math.max(at, x.p.end), src: 'import' };
        t.segs.push(s); (fixed[e] = fixed[e] || []).push(s);
        break;
      }
      case 'idone': t.done.add(e); break;
      case 'icomplete': {
        const still = new Set(running(t).map(s => s.emp));
        t.done = new Set(workers(t).filter(w => !still.has(w)));
        if (still.size) break; // a start that was still on its way when this was loaded
        t.completed = { at, by: x.p.by || null, rec: x.rec }; t.archived = !!x.p.archived; t.status = x.p.status || 'done';
        break;
      }
    }
  }

  for (const t of Object.values(T)) t.total = t.earlier + t.noNameMs + t.adjust + t.segs.reduce((n, s) => n + (s.end === null ? 0 : s.end - s.start), 0);
  return T;
}
module.exports = { replay, inOrder, NEAR, STRAY };

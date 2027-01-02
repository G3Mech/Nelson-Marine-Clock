'use strict';
// Saves taps, works out the clocks again and writes only what changed.
const { replay } = require('./replay');
const { ms } = require('./text');

async function addTap(x, t) {
  await x.q(`insert into tap (op_id, kind, task_id, employee_id, tapped_at, received_at, payload) values ($1, $2, $3, $4, $5, $6, $7)`,
    [t.op || null, t.kind, t.task, t.emp || null, new Date(t.at), t.rec ? new Date(t.rec) : x.at, JSON.stringify(t.p || {})]);
}

// A finished job's line on the time sheet. What the office typed stays until the job's time changes.
function sheetLine(r, t, c, names, name) {
  const iso = n => new Date(n).toISOString();
  if (r && r.at === c.at && r.total === t.total) return r;
  if (r && r.deleted && r.at === c.at) return { ...r, total: t.total };
  const same = r && r.at === c.at && ms(r.segEnd), end = same ? ms(r.segEnd) : c.at;
  return { at: c.at, total: t.total, taskName: same ? r.taskName : name, employee: same ? r.employee : names[c.by] || 'Unknown', durationMin: Math.round(t.total / 60000), segStart: iso(end - t.total), segEnd: iso(end) };
}

// ponytail: reads every tap each time. About 12,000 a year at today's pace, a few
// hundredths of a second. Start from a saved point if it ever gets slow.
async function retime(x) {
  const rows = await x.q('select * from tap order by id');
  const taps = rows.map(r => ({ id: Number(r.id), kind: r.kind, task: r.task_id, emp: r.employee_id, at: +r.tapped_at, rec: +r.received_at, p: r.payload }));
  const tasks = await x.q('select * from task');
  const fixes = (await x.q('select * from time_correction order by id')).map(c => ({ task: c.task_id, start: c.segment_start ? +c.segment_start : null, emp: c.segment_employee,
    newEmp: c.new_employee, newStart: c.new_start ? +c.new_start : null, newEnd: c.new_end ? +c.new_end : null, removed: c.removed, adjust: Number(c.adjust_ms), at: +c.made_at }));
  const now = replay(tasks.map(t => ({ id: t.id, earlier: t.earlier_ms, status: t.base_status })), taps, fixes);

  // Clocks: take out the ones that changed first, then put the new ones in.
  const key = s => [s.task, s.emp, s.start, s.end, s.src].join('|');
  const want = new Map();
  for (const t of Object.values(now)) for (const s of t.segs) { let k = key(s); while (want.has(k)) k += '+'; want.set(k, s); }
  const gone = [];
  for (const s of await x.q('select id, task_id as task, employee_id as emp, started_at, ended_at, source as src from time_segment order by id')) {
    let k = key({ task: s.task, emp: s.emp, start: +s.started_at, end: s.ended_at ? +s.ended_at : null, src: s.src });
    while (!want.has(k) && want.has(k + '+')) k += '+';
    if (want.has(k)) want.delete(k); else gone.push(s.id);
  }
  if (gone.length) await x.q('delete from time_segment where id = any($1)', [gone]);
  for (const s of want.values()) await x.q('insert into time_segment (task_id, employee_id, started_at, ended_at, source) values ($1, $2, $3, $4, $5)', [s.task, s.emp, new Date(s.start), s.end === null ? null : new Date(s.end), s.src]);

  const people = new Map();
  for (const p of await x.q('select task_id, employee_id, done_at is not null as done from task_person')) people.set(p.task_id + '|' + p.employee_id, p.done);
  const lastDone = {}; // when each person last tapped Done on each job
  for (const t of taps) if (t.kind === 'done' || t.kind === 'idone') lastDone[t.task + '|' + t.emp] = Math.max(lastDone[t.task + '|' + t.emp] || 0, t.at);
  const changed = [], names = Object.fromEntries((await x.q('select id, name from employee')).map(e => [e.id, e.name]));
  for (const old of tasks) {
    const t = now[old.id], c = t.completed;
    for (const e of new Set([...t.segs.map(s => s.emp), ...t.done])) {
      const k = old.id + '|' + e, done = t.done.has(e);
      if (people.get(k) !== done) await x.q(`insert into task_person (task_id, employee_id, done_at) values ($1, $2, $3) on conflict (task_id, employee_id) do update set done_at = excluded.done_at`,
        [old.id, e, done ? new Date(lastDone[k] || (c ? c.at : +x.at)) : null]);
      people.delete(k);
    }
    for (const k of [...people.keys()].filter(k => k.startsWith(old.id + '|'))) { await x.q('delete from task_person where task_id = $1 and employee_id = $2', k.split('|')); people.delete(k); }
    const rec = c && !t.archived && old.billing_basis !== 'complete' ? sheetLine(old.recorded, t, c, names, old.name) : old.recorded;
    if (rec !== old.recorded) await x.q('update task set recorded = $2 where id = $1', [old.id, JSON.stringify(rec)]);
    const was = [old.status, +old.completed_at || 0, old.completed_by, +old.archived_at || 0, Number(old.no_name_ms), +old.no_name_since || 0, Number(old.adjust_ms), old.lost_clock].join('|');
    const is = [t.status, c ? c.at : 0, c ? c.by : null, c && t.archived ? c.at : 0, t.noNameMs, t.noNameSince || 0, t.adjust, t.lostClock].join('|');
    if (was === is) continue;
    let order = old.sort_order; // a job that comes back goes to the end of the boat's list
    if (old.completed_at && !c && !old.deleted_at) order = Number((await x.one('select count(*) n from task where boat_id = $1 and id <> $2 and completed_at is null and deleted_at is null', [old.boat_id, old.id])).n) + 1;
    await x.q(`update task set status = $2, completed_at = $3, completed_by = $4, archived_at = $5, no_name_ms = $6, no_name_since = $7, adjust_ms = $8, lost_clock = $9, sort_order = $10 where id = $1`,
      [old.id, t.status, c ? new Date(c.at) : null, c ? c.by : null, c && t.archived ? new Date(c.at) : null, t.noNameMs, t.noNameSince ? new Date(t.noNameSince) : null, t.adjust, t.lostClock, order]);
    changed.push({ id: old.id, boat: old.boat_id, finished: !old.completed_at && !!c, reopened: !!old.completed_at && !c });
  }
  for (const c of changed) if (c.reopened) { // it was on an unnumbered bill: what comes now goes on the next one
    const w = await x.one('select w.id from task t join work_order w on w.id = t.work_order_id where t.id = $1 and t.deleted_at is null and w.number is null and w.billed_at is not null', [c.id]);
    if (!w) continue;
    const next = await x.blankWo(c.boat);
    await x.q('update task set work_order_id = $2 where id = $1', [c.id, next.id]);
    await x.q('update part_usage set work_order_id = $3 where task_id = $1 and work_order_id = $2', [c.id, w.id, next.id]);
  }
  for (const b of new Set(changed.map(c => c.boat))) await x.woStatus(b);
  return changed;
}

// The office changed a job's hours. Every clock that made up the old total gets its
// share, and each new start and stop is saved, so a tap that arrives later can't undo it.
async function correct(x, taskId, typed) { // typed: null when the line was deleted
  const t = await x.task(taskId), r = t && t.recorded;
  if (!t) return; // the job was deleted, so its hours count nowhere
  if (!r || r.deleted) return x.problem('hours changed on a job with no time sheet line', taskId, taskId);
  const before = { taskName: t.name, ...r }, after = typed && { ...before };
  if (typed) for (const f of ['employee', 'taskName', 'segStart', 'segEnd', 'durationMin']) if (typed[f] !== undefined) after[f] = typed[f];
  const sum0 = { emp: await x.emp(before.employee), ms: Math.round((Number(before.durationMin) || 0) * 60000) };
  const newEmp = after && before.employee !== after.employee ? await x.emp(after.employee) : null;
  const same = f => (ms(before[f]) === null ? before[f] === after[f] : ms(before[f]) === ms(after[f]));
  const timeChanged = !after || Number(before.durationMin) !== Number(after.durationMin) || !same('segStart') || !same('segEnd');
  const segs = await x.q('select * from time_segment where task_id = $1 order by started_at, id', [taskId]);
  const save = c => x.q(`insert into time_correction (task_id, segment_start, segment_employee, new_employee, new_start, new_end, removed, adjust_ms, old_total_ms, new_total_ms, made_by, made_at)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Office', $11)`, [taskId, c.start || null, c.emp || null, c.newEmp || null, c.newStart || null, c.newEnd || null, !!c.removed, c.adjust || 0, c.was, c.now, x.at]);
  const total = Number((await x.one('select ms from task_time where task_id = $1', [taskId])).ms);
  const closed = segs.filter(s => s.ended_at), len = s => +s.ended_at - +s.started_at, sum = closed.reduce((n, s) => n + len(s), 0);
  const afterMs = after ? Math.round((Number(after.durationMin) || 0) * 60000) : 0;
  const now = !timeChanged ? total : t.completed_at ? afterMs : Math.max(0, total + afterMs - sum0.ms);
  let covered = 0;
  if (timeChanged && sum && Math.abs(sum - total) <= 120000) {
    const last = Math.max(...closed.map(s => +s.ended_at)), from = after ? ms(after.segStart) : null, to = after ? ms(after.segEnd) : null;
    const shift = from !== null && from > last ? (to - ms(before.segEnd)) || 0 : 0;
    let left = now;
    for (const [i, s] of closed.entries()) {
      if (!now) { await save({ start: s.started_at, emp: s.employee_id, removed: true, was: total, now }); continue; }
      const share = i === closed.length - 1 ? left : Math.round(len(s) * now / sum);
      left -= share;
      let end = +s.ended_at + shift;
      if (to) end = Math.min(end, to);
      await save({ start: s.started_at, emp: s.employee_id, newEmp: s.employee_id === sum0.emp ? newEmp : null, newStart: new Date(end - share), newEnd: new Date(end), was: total, now });
    }
    covered = now - sum;
  } else if (newEmp) for (const s of closed) if (s.employee_id === sum0.emp) await save({ start: s.started_at, emp: s.employee_id, newEmp, was: total, now: total });
  if (newEmp) for (const s of segs) if (!s.ended_at && s.employee_id === sum0.emp) await save({ start: s.started_at, emp: s.employee_id, newEmp, was: total, now });
  // The whole job: who finished it, and any part of the change no clock explains.
  await save({ emp: sum0.emp, newEmp, adjust: now - total - covered, was: total, now });
  const line = after ? { at: r.at, total: now, taskName: String(after.taskName), employee: String(after.employee), durationMin: after.durationMin, segStart: after.segStart, segEnd: after.segEnd } : { at: r.at, total: now, deleted: true };
  await x.q('update task set name = $2, recorded = $3 where id = $1', [taskId, t.completed_at && after && after.taskName !== before.taskName ? String(after.taskName) : t.name, JSON.stringify(line)]);
  await retime(x);
}
module.exports = { addTap, retime, correct };

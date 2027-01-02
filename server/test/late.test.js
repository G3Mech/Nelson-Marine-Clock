'use strict';
// Dead spots, two devices, repeated sends, billed work, and things going wrong along the way.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), vm = require('vm');
const { setup, MIN, HOUR } = require('./harness');
const { replay } = require('../src/replay');
const iso = t => new Date(t).toISOString();

test('late and crossed taps: the server gives the same hours as if every tap had arrived at once', async () => {
  const h = await setup(); let wrong = 0, sheetWrong = 0, unexplained = [];
  for (let day = 0; day < 25; day++) {
    const live = await h.fresh(), T0 = live.clock.t, calm = h.make(); calm.clock.t = T0;
    let s = 1000 + day; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const P = ['Nick', 'Cory'], J = [1, 2, 3].map(i => live.post({ action: 'addTask', boatId: 'b1', name: 'Job ' + i, opId: `d${day}j${i}` }, T0).id);
    h.copyJobs(live, calm);
    await h.start(live);
    const taps = []; let t = T0 + HOUR;
    for (let i = 0; i < 24; i++) { t += (2 + r() * 25) * MIN; taps.push({ n: i, who: P[Math.floor(r() * 2)], job: J[Math.floor(r() * 3)], k: ['in', 'in', 'pause', 'done'][Math.floor(r() * 4)], at: Math.round(t), late: r() < .3 ? r() * 3 * HOUR : 0 }); }
    const send = (g, x, at) => g.post({ action: x.k === 'in' ? 'clockIn' : 'clockOut', taskId: x.job, employee: x.who, done: x.k === 'done', at: iso(x.at), opId: `d${day}t${x.n}` }, at);
    for (const x of taps) send(calm, x, x.at);
    // Each tap may wait on its device. Some are sent twice.
    for (const x of [...taps].sort((a, b) => a.at + a.late - b.at - b.late)) { const at = Math.round(x.at + x.late); send(live, x, at); if (r() < .2) send(live, x, at + 1000); }
    const problems = await h.follow(live);
    const mine = await h.hours(), right = h.sheetHours(calm), sheet = h.sheetHours(live);
    const ok = (a, b) => Object.keys({ ...a, ...b }).every(k => Math.abs((a[k] || 0) - (b[k] || 0)) <= 2 * MIN);
    if (!ok(sheet, right)) sheetWrong++;
    if (!ok(mine, right)) { wrong++; if (process.env.SHOW) console.log(day, 'right', right, 'server', mine, 'sheet', sheet, taps.map(x => [x.n, x.who, x.job === J[0] ? 1 : x.job === J[1] ? 2 : 3, x.k, iso(x.at).slice(11, 19), Math.round(x.late / MIN)].join(' ')).join('\n')); }
    const d = await h.check(live); unexplained.push(...d.differences); void problems;
  }
  console.log(`25 days with late taps: server off on ${wrong}, Sheet off on ${sheetWrong}, unexplained differences ${unexplained.length}`, unexplained.slice(0, 4));
  assert.equal(wrong, 0); assert.ok(sheetWrong > 0); assert.deepEqual(unexplained, []);
});

test('a tap sent again after six hours counts once here', async () => {
  const h = await setup(), g = await h.fresh(), T0 = g.clock.t; await h.start(g);
  const add = { action: 'addTask', boatId: 'b1', name: 'Haul', opId: 'twice-1' };
  g.post(add, T0); g.post(add, T0 + HOUR); g.post(add, T0 + 8 * HOUR);
  await h.follow(g);
  assert.equal(g.rows('Active Tasks').length, 2); assert.equal((await h.db.query('select * from task')).rows.length, 1);
  const d = await h.check(g); assert.deepEqual(d.differences, []); assert.equal(d.explained.length, 1);
});

test('time that arrives after the bill shows up as not billed', async () => {
  const h = await setup(), g = await h.fresh(), T0 = g.clock.t; await h.start(g);
  const id = g.post({ action: 'addTask', boatId: 'b1', name: 'Haul', opId: 'b0' }, T0).id, at = m => iso(T0 + m * MIN);
  g.post({ action: 'clockIn', taskId: id, employee: 'Nick', at: at(0), opId: 'b1' }, T0); g.post({ action: 'clockOut', done: true, taskId: id, employee: 'Nick', at: at(60), opId: 'b2' }, T0 + HOUR);
  const office = (op, ...args) => g.post({ action: 'admin', key: 'office', op, args });
  office('adminNumberWork', { boatId: 'b1', workOrder: '77' }); office('adminSetBilled', { boatId: 'b1', workOrder: '77', billed: true });
  g.post({ action: 'clockIn', taskId: id, employee: 'Cory', at: at(10), opId: 'b3' }, T0 + 5 * HOUR); g.post({ action: 'clockOut', done: true, taskId: id, employee: 'Cory', at: at(70), opId: 'b4' }, T0 + 5 * HOUR + 1000);
  await h.follow(g);
  const u = (await h.db.query('select * from unbilled_time')).rows[0];
  assert.equal(Number(u.worked), 2); assert.equal(Number(u.billed), 1); assert.deepEqual((await h.check(g)).differences, []);
});

test('a wrong number in either place is found', async () => {
  const h = await setup(), g = await h.fresh(), T0 = g.clock.t; await h.start(g);
  const id = g.post({ action: 'addTask', boatId: 'b1', name: 'Haul', opId: 'w0' }, T0).id;
  g.post({ action: 'clockIn', taskId: id, employee: 'Nick', at: iso(T0), opId: 'w1' }, T0); g.post({ action: 'clockOut', done: true, taskId: id, employee: 'Nick', at: iso(T0 + HOUR), opId: 'w2' }, T0 + HOUR);
  g.post({ action: 'addPart', taskId: id, boatId: 'b1', partName: 'Zinc', quantity: '2', listPrice: '6', employee: 'Nick', opId: 'w3' });
  await h.follow(g); assert.deepEqual((await h.check(g)).differences, []);
  const cell = (tab, col, v) => { const d = g.sheets[tab].d; d[1][d[0].indexOf(col)] = v; };
  cell('Completed Tasks', 'accumulatedMs', 30 * MIN); cell('Parts', 'listPrice', 7); cell('Boats', 'loa', '33'); cell('Customers', 'phone', '555-9999'); g.sheets.Slips.d[3][1] = 'b2';
  const d = (await h.check(g)).differences, has = (t, f) => d.some(x => x.tab === t && x.field === f);
  for (const [t, f] of [['Completed Tasks', 'accumulatedMs'], ['Parts', 'listPrice'], ['Boats', 'loa'], ['Boats', 'place'], ['Slips', 'boatId'], ['Customers', 'phone']]) assert.ok(has(t, f), t + ' ' + f);
  assert.equal(d.length, 6); assert.ok(!JSON.stringify(d).includes('555-'), 'a phone number got into the report');
});

test('the oddities the live Sheet has', async () => {
  const h = await setup(), g = await h.fresh(), T = g.clock.t, at = m => iso(T - 5 * 24 * HOUR + m * MIN), tab = n => g.sheets[n].d;
  g.ctx.segSheet_(); const done = tab('Completed Tasks'), head = ['taskId', 'boatId', 'workOrder', 'name', 'status', 'note', 'billMode', 'priority', 'completedAt', '', 'accumulatedMs', 'source', 'employee', 'estimateMin'];
  const row = (id, blank, ms, o = {}) => head.map(k => ({ taskId: id, boatId: 'b1', name: 'Old ' + id, status: 'done', billMode: 'timed', priority: 2, completedAt: new Date(at(60)), accumulatedMs: ms, source: 'mobile', employee: 'Nick', ...o }[k] ?? (k === '' ? blank : '')));
  done.splice(0, done.length, head, row('t1', 1800000, ''), row('t2', '', 3600000), row('t2', '', 3600000), row('t3', '', 7200000, { boatId: 'gone', employee: '' }),
    row('t5', 3600000, 'mobile', { source: 'Nick', employee: '' }), row('t6', 60000, 'mobile', { source: '', employee: '' }), row('t7', 60000, '', { source: '', employee: '' }));
  tab('Recorded Times').push(['t1', 'b1', '', 'Nick', 'Old t1', at(30), at(60), 30, at(60)], ['t2', 'b1', '', 'Nick', 'Old t2', at(0), at(60), 60, at(60)], ['t9', 'b2', '', 'Nick', 'No such job', at(0), at(60), 60, at(60)]);
  tab('Time Segments').push(['seg1', 't2', 'b1', 'Nick', at(0), at(40), 40 * MIN], ['seg2', 't2', 'b1', 'Nick', at(30), at(50), 20 * MIN], ['seg3', 't9', 'b2', 'Nick', at(0), '', '']);
  g.add('Active Tasks', { taskId: 't4', boatId: 'b2', name: 'Running the old way', status: 'active', activeSince: at(100), accumulatedMs: 600000, activeEmployee: 'Cory', order: 1, billMode: 'timed', priority: 2, source: 'admin' });
  g.add('Employees', { name: 'Nick' }); g.sheets.Slips.d[4][1] = 'b1'; g.sheets.Boats.d[2][1] = 'nobody';
  await h.start(g); const d = await h.check(g);
  const seen = d.differences.map(x => [x.tab, x.id, x.field, x.sheet, x.server].join(' '));
  assert.deepEqual(seen.filter(x => !/^Active Tasks t4 clocks|^Slips slip4 boatId/.test(x)), [], 'differences');
  const jobs = (await h.db.query("select t.id, source, e.who, ms::int from task t join task_time m on m.task_id = t.id left join lateral (select e.name as who from employee e where e.id = t.completed_by) e on true where t.id in ('t5', 't6', 't7') order by t.id")).rows;
  assert.deepEqual(jobs.map(j => [j.source, j.who, j.ms]), [['mobile', 'Nick', 3600000], ['mobile', null, 60000], ['', null, 60000]]);
  const m = (id, p, t) => g.post({ action: 'clockOut', taskId: id, employee: p, done: true, at: iso(t), opId: 'odd' + id }, t);
  m('t4', 'Cory', T + HOUR); g.post({ action: 'importFromQuickBooks', qbNum: '5', qbDate: '01/02/2027', lineItems: [], opId: 'odd1' }); const qb = tab('QB Pending Imports'); qb[1][2] = '2027-01-02T05:00:00.000Z';
  await h.follow(g); assert.deepEqual((await h.check(g)).differences.filter(x => x.id !== 'slip4'), []);
});

test('the feed: needs its own key, keeps secrets and pictures out, and says when a line is missing', async () => {
  const h = await setup(), g = await h.fresh();
  for (const key of ['', 'office', undefined, 'x'.repeat(64)]) assert.equal(g.post({ action: 'serverFeed', key, op: 'snapshot' }).error, 'bad_key');
  g.props.CREW_KEY = 'crew-secret';
  assert.ok(g.post({ action: 'addTask', boatId: 'b1', name: 'x', opId: 'f0' }).error); // no passcode, so no line
  g.post({ action: 'uploadPhoto', key: 'crew-secret', boatId: 'b1', imageData: 'AQIDBAUG', mimeType: 'image/jpeg', opId: 'f1' });
  g.post({ action: 'admin', key: 'office', op: 'adminAddEmployee', args: ['New'] });
  g.post({ action: 'addTask', key: 'crew-secret', boatId: 'b1', name: 'y'.repeat(120000), opId: 'f2' });
  g.post({ action: 'importFromQuickBooks', key: 'crew-secret', qbNum: '9', lineItems: Array.from({ length: 900 }, (_, i) => ({ name: 'Item ' + i + ' "quoted" \\ ' + 'z'.repeat(60) })), opId: 'f3' });
  const r = h.feed(g, 'changes', { after: 0 }), all = JSON.stringify(g.sheets['Change List'].d);
  assert.equal(r.lines.length, 4); assert.ok(!/crew-secret|\\?"key\\?"|AQIDBAUG/.test(all), 'a secret is in the list');
  assert.equal(JSON.parse(r.lines[2].sent).name.length, 120000); assert.equal(JSON.parse(r.lines[3].sent).lineItems.length, 900);
  assert.ok(g.sheets['Change List'].d.every(row => row.every(c => String(c).length < 50000)));
  assert.equal(r.gap, '');
  const sheet = g.sheets['Change List'], keep = sheet.appendRow; sheet.appendRow = () => { throw new Error('Service error'); };
  assert.ok(g.post({ action: 'addTask', key: 'crew-secret', boatId: 'b1', name: 'still saved', opId: 'f4' }).ok); sheet.appendRow = keep;
  assert.match(h.feed(g, 'changes', { after: 4 }).gap, /Service error/);
  assert.equal(h.feed(g, 'snapshot', { clearGap: true }).gap, ''); assert.equal(h.feed(g, 'changes', { after: 4 }).gap, '');
});

test('the crew and the office get the same answers as from the script that runs today', { skip: !process.env.OLD_CODE_GS }, async () => {
  const { crewOf, seed } = require('./work'), h = await setup();
  const run = src => { const g = h.make(src); seed(g); const w = crewOf(g, 4242), names = Object.keys(w.acts); let at = g.clock.t; const post = g.post, out = [];
    g.post = (b, t) => { const res = post(b, t); out.push(b.action + (b.op || '') + ' ' + JSON.stringify(res)); return res; };
    for (let i = 0; i < 1200; i++) { at = Math.max(at + w.r() * 20 * MIN, g.clock.t + 1000); w.acts[w.pick(names)](Math.round(at)); } const sheets = {}; for (const n of Object.keys(g.sheets)) if (n !== 'Change List') sheets[n] = g.sheets[n].d; return { out, sheets }; };
  const ids = {}, clean = (v, k) => JSON.stringify(v).replace(/[a-z]+[0-9a-f]{8}-[0-9a-f-]{27}/g, u => (ids[k] = ids[k] || new Map(), ids[k].has(u) || ids[k].set(u, 'id' + ids[k].size), ids[k].get(u)));
  const a = run(process.env.OLD_CODE_GS), b = run();
  assert.equal(clean(a.out, 'a'), clean(b.out, 'b')); assert.equal(clean(a.sheets, 'a'), clean(b.sheets, 'b'));
});

test('clock rules on their own', () => {
  const T = 1e12, M = 60000, tap = (id, kind, emp, at, p = {}, task = 'a') => ({ id, kind, emp, at: T + at * M, rec: T + at * M, p, task }), jobs = [{ id: 'a' }, { id: 'b' }];
  const ms = (taps, fixes) => { const r = replay(jobs, taps, fixes); return [r.a.total / M, r.b.total / M, r.a.status, r.b.status]; };
  assert.deepEqual(ms([tap(1, 'start', 1, 0), tap(2, 'start', 1, 30, {}, 'b'), tap(3, 'done', 1, 50, {}, 'b')]), [30, 20, 'paused', 'done']); // one clock each
  assert.deepEqual(ms([tap(1, 'done', 1, 50), tap(2, 'start', 1, 0)]), [50, 0, 'done', 'pending']); // the Start came last
  assert.deepEqual(ms([tap(1, 'start', 1, 0), tap(2, 'start', 2, 10), tap(3, 'done', 1, 20), tap(4, 'stop', 2, 40)]), [50, 0, 'paused', 'pending']); // Pause never finishes a job
  assert.deepEqual(ms([tap(1, 'done', 1, 45, { from: T })]), [45, 0, 'done', 'pending']); // typed in
  assert.deepEqual(ms([tap(1, 'start', 1, 20), tap(2, 'earlier', 1, 30, { to: T }), tap(3, 'done', 1, 40)]), [40, 0, 'done', 'pending']);
  const fix = [{ task: 'a', start: T, emp: 1, newEmp: null, newStart: T, newEnd: T + 30 * M, removed: false, adjust: 0, at: T + 90 * M }];
  assert.deepEqual(ms([tap(1, 'start', 1, 0), tap(2, 'done', 1, 60), tap(3, 'start', 2, 10), tap(4, 'done', 2, 25)], fix), [45, 0, 'done', 'pending']); // a fix survives a late tap
});

'use strict';
// The server as a phone sees it: signing in, refusals, repeats, many phones at once, and trouble.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Pool } = require('pg'), { setup, MIN } = require('./harness'), { serve } = require('../src/web'), access = require('../src/access'), { change } = require('../src/live');
const ROOT = path.join(__dirname, '../..'), iso = t => new Date(t).toISOString();
let w;
test.after(async () => { if (w) { w.server.close(); w.server.closeAllConnections(); await w.pool.end(); } });
async function web() {
  if (w) return w;
  const h = await setup(), g = await h.fresh(); g.clock.t = Date.now() - 3600000;
  await h.db.query(fs.readFileSync(path.join(__dirname, '../live.sql'), 'utf8')); await h.start(g);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres@127.0.0.1:5544/postgres', max: 4, options: `-c search_path=databasin_test_${process.pid},public` }), photos = fs.mkdtempSync(path.join(os.tmpdir(), 'ph'));
  const server = serve({ db: pool, dir: ROOT, photos, oldPhotos: photos, info: { id: 'practice-test01', practice: true } });
  await new Promise(r => server.listen(0, r)); const base = 'http://127.0.0.1:' + server.address().port;
  const codes = { crew: await access.setPasscode(pool, 'crew'), office: await access.setPasscode(pool, 'office') };
  const phone = ip => { const p = { cookie: '',
    async raw(method, url, body, head = {}) { const r = await fetch(base + url, { method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), headers: { 'X-Forwarded-For': ip || '10.0.0.1', 'User-Agent': 'iPhone', ...(p.cookie ? { Cookie: p.cookie } : {}), ...head } }); const c = r.headers.get('set-cookie'); if (c) p.cookie = /=;/.test(c) ? '' : c.split(';')[0]; return r; },
    post: async (body, head) => (await p.raw('POST', '/api', body, head)).json(), get: async q => (await p.raw('GET', '/api?' + new URLSearchParams(q))).json(),
    signIn: async role => (role === 'office' ? p.post({ action: 'admin', op: 'checkKey', key: codes.office }) : p.get({ action: 'checkCrewKey', key: codes.crew })), office: (op, ...args) => p.post({ action: 'admin', op, key: 'this-device', args }) }; return p; };
  return w = { h, g, pool, server, base, codes, phone, photos };
}

test('signing in, and staying out', async () => {
  const { phone, codes, pool } = await web(), p = phone();
  assert.ok((await p.get({ action: 'getAll' })).authRequired); assert.ok((await p.get({ action: 'getAll', key: codes.crew })).authRequired, 'the passcode alone opens nothing but the sign-in');
  assert.ok((await p.post({ action: 'addTask', boatId: 'b1', name: 'No', key: codes.crew })).authRequired);
  assert.equal((await p.raw('GET', '/photo/ph1')).status, 403);
  assert.ok((await p.get({ action: 'checkCrewKey', key: ' ' + codes.crew.toUpperCase().replace(/-/g, ' ') + ' ' })).ok); assert.ok(p.cookie);
  const d = await p.get({ action: 'getAll' }); assert.ok(d.boats.length && d.serverNow && d.version); assert.ok(!/555-0100/.test(JSON.stringify(d)));
  assert.deepEqual(await p.get({ action: 'getAll', since: d.version }).then(r => r.unchanged), true);
  assert.equal((await p.office('adminGetAllData')).error, 'bad_key', 'a crew phone gets nothing from the office');
  assert.equal((await p.office('adminAddTask', { boatId: 'b1', name: 'x' })).error, 'bad_key');
  const o = phone(); assert.ok((await o.signIn('office')).ok); assert.match(JSON.stringify(await o.office('adminGetAllData')), /555-0100/);
  // Another site can't use a signed-in browser.
  assert.equal((await p.raw('POST', '/api', { action: 'clockIn' }, { Origin: 'https://g3mech.github.io' })).status, 403);
  await assert.rejects(access.setPasscode(pool, 'office', codes.crew), /different/);
  // A new passcode leaves phones signed in; turning one off signs out only that one.
  const was = codes.crew; codes.crew = await access.setPasscode(pool, 'crew');
  assert.ok((await p.get({ action: 'getAll' })).boats); assert.ok((await phone('10.0.0.5').get({ action: 'checkCrewKey', key: was })).error);
  const q = phone(); await q.signIn(); const list = (await o.office('phones')).result.phones; assert.equal(list.length, 3);
  await o.office('phoneOff', list.filter(x => x.role === 'crew').sort((a, b) => a.id - b.id)[0].id);
  assert.ok((await p.get({ action: 'getAll' })).authRequired); assert.ok((await q.get({ action: 'getAll' })).boats);
  // Ten wrong tries and that device waits; the others don't.
  const bad = phone('10.0.0.9'); for (let i = 0; i < 10; i++) await bad.get({ action: 'checkCrewKey', key: 'guess ' + i });
  assert.match((await bad.signIn()).message, /15 minutes/); assert.ok((await phone('10.0.0.8').signIn()).ok);
  const nope = phone('10.0.0.7'); assert.equal((await nope.post('x'.repeat(200000))).authRequired, true, 'strangers can\'t send big things');
});

test('every refusal reads the same as today', async () => {
  const { h, g } = await web(), ask = async (body, now) => { const isOffice = !!body.op, a = g.post(isOffice ? { action: 'admin', key: 'office', op: body.op, args: JSON.parse(JSON.stringify(body.args)) } : { ...body }), b = await change(h.db, isOffice ? { who: 'office', action: body.op, sent: body.args } : { who: 'crew', action: body.action, sent: body }, { now: g.clock.t });
    const x = isOffice ? a.result : a; return [x.error, b.error, JSON.stringify(body)]; };
  const t = g.post({ action: 'addTask', boatId: 'b2', name: 'Refusals' }).id, t2 = g.post({ action: 'admin', key: 'office', op: 'adminAddTask', args: [{ boatId: 'b2', name: 'Office one' }] }).result.id, now = g.clock.t;
  g.post({ action: 'clockIn', taskId: t, employee: 'Nick', at: iso(now - 30 * MIN) });
  g.post({ action: 'requestParts', employee: 'Nick', items: [{ orderId: 'o1', partName: 'Belt', quantity: 1 }] });
  g.post({ action: 'admin', key: 'office', op: 'adminSetSlipOutOfOrder', args: [{ locationId: 'slip5', outOfOrder: true }] });
  g.post({ action: 'savePartInfo', partName: 'Aaa', inStock: 3 }); g.post({ action: 'savePartInfo', partName: 'Bbb', inStock: 2 }); g.post({ action: 'addPart', partName: 'Bbb', quantity: '1', boatId: 'b1' });
  await h.follow(g);
  const list = [{ action: 'clockIn', taskId: t, employee: '' }, { action: 'clockIn', taskId: 'nope', employee: 'Nick' }, { action: 'clockOut', taskId: 'nope', employee: 'Nick' }, { action: 'clockOut', taskId: t, employee: 'Cory', startedAt: iso(now), at: iso(now - MIN) },
    { action: 'startedEarlier', taskId: t, employee: 'Cory', startedAt: iso(now - 50 * MIN) }, { action: 'startedEarlier', taskId: t, employee: 'Nick', startedAt: iso(now) }, { action: 'startedEarlier', taskId: 'nope', employee: 'Nick', startedAt: iso(now) },
    { action: 'updateTask', taskId: 'nope', note: 'x' }, { action: 'deleteTask', taskId: t2 }, { action: 'deleteTask', taskId: t }, { action: 'deleteTask', taskId: 'nope' }, { action: 'uploadPhoto', boatId: 'b1', mimeType: 'text/html', imageData: 'AA' }, { action: 'uploadPhoto', boatId: 'b1' },
    { action: 'deletePhoto', photoId: 'nope' }, { action: 'updatePart', partId: 'nope', quantity: 2 }, { action: 'deletePart', partId: 'nope' }, { action: 'requestParts', items: [] }, { action: 'setPartOrder', orderId: 'nope' }, { action: 'savePartInfo' }, { action: 'savePartInfo', partName: 'Aaa', addStock: 'x' },
    { action: 'addPartPrice' }, { action: 'addPartPrice', partName: 'Aaa', price: 'lots' }, { action: 'combineParts', fromKey: 'aaa', toKey: 'aaa' }, { action: 'combineParts', fromKey: 'gone', toKey: 'bbb', partName: 'Bbb' }, { action: 'undoCombine', mergeId: 'nope' },
    { action: 'setSlipPosition', slipId: 'nope', gridRow: 1, gridCol: 1 }, { action: 'deletePierSegment', pierId: 'nope' }, { action: 'moveBoat', fromLocationId: 'slip1', toLocationId: 'nope' }, { action: 'moveBoat', fromLocationId: 'slip1', toLocationId: 'slip1' }, { action: 'moveBoat', fromLocationId: 'slip1', toLocationId: 'slip5' }, { action: 'moveBoat', fromLocationId: 'slip3', toLocationId: 'slip4' },
    { action: 'placeBoatInSlip', boatId: 'b2', toLocationId: 'slip1' }, { action: 'placeBoatInSlip', boatId: 'b2', toLocationId: 'slip5' }, { action: 'clearSlip', locationId: 'slip3' }, { action: 'clearSlip', locationId: 'nope' }, { action: 'updateBoat', id: 'nope', loa: '3' }, { action: 'addBoat', owner: 'X' }, { action: 'logBoatLocation' }, { action: 'updateBoatNote', noteId: 'nope' }, { action: 'deleteBoatNote', noteId: 'nope' }, { action: 'nonsense' },
    { op: 'adminEditEntry', args: [{ id: 'nope' }] }, { op: 'adminDeleteEntry', args: ['nope'] }, { op: 'adminDeleteLocation', args: ['nope'] }, { op: 'adminSetSlipOutOfOrder', args: [{}] }, { op: 'adminSetSlipOutOfOrder', args: [{ locationId: 'slip1', outOfOrder: true }] }, { op: 'adminAssignWorkOrder', args: [{ locationId: 'nope', boatId: 'b1', tasks: [] }] }, { op: 'adminDeleteWorkOrder', args: ['nope'] },
    { op: 'adminNumberWork', args: [{ boatId: 'b1' }] }, { op: 'adminNumberWork', args: [{ boatId: 'nope', workOrder: '9' }] }, { op: 'adminNumberWork', args: [{ boatId: 'b4', workOrder: '9' }] }, { op: 'adminSetBilled', args: [{ boatId: 'nope', billed: true }] }, { op: 'adminDeleteTask', args: ['nope'] }, { op: 'adminUpdateCustomer', args: [{ id: 'nope', name: 'x' }] }, { op: 'adminDeleteCustomer', args: ['c1'] }, { op: 'adminDeleteCustomer', args: ['nope'] },
    { op: 'adminCheckBoat', args: [{ id: 'b1' }] }, { op: 'adminCheckBoat', args: [{ id: 'nope', model: 'x' }] }, { op: 'adminUpdateBoat', args: [{ id: 'nope' }] }, { op: 'adminDeleteBoat', args: ['b1'] }, { op: 'adminDeleteBoat', args: ['nope'] }, { op: 'adminDismissQBImport', args: ['nope'] }, { op: 'adminMarkQBImportUsed', args: ['nope'] }, { op: 'adminUpdateQBImport', args: ['nope', {}] }];
  for (const r of list) { const [theirs, ours, what] = await ask(r); assert.ok(theirs, 'the script allowed ' + what); assert.equal(ours, theirs, what); }
  const kept = Number((await h.db.query('select count(*) n from refused')).rows[0].n); assert.equal(kept, list.filter(r => r.action && r.action !== 'nonsense').length, 'every one from a phone is kept');
  assert.equal((await h.check(g)).differences.length, 0, 'and none of them changed anything');
});

test('sent twice, out of order, and something broken', async () => {
  const { phone, h, pool } = await web(), p = phone(); await p.signIn();
  const now = Date.now(), add = { action: 'addTask', boatId: 'b3', name: 'Twice', employee: 'Nick', opId: 'opA', tapAt: iso(now) }, [a, b, c] = await Promise.all([p.post(add), p.post(add), p.post(add)]);
  assert.ok(a.id); assert.equal(a.id, b.id); assert.equal(a.id, c.id); assert.equal((await h.db.query("select 1 from task where name = 'Twice'")).rows.length, 1);
  // Cory's Pause gets here before the Start that was stuck on another phone.
  await p.post({ action: 'clockIn', taskId: a.id, employee: 'Cory', at: iso(now - 40 * MIN), opId: 'opB' }); await p.post({ action: 'clockOut', taskId: a.id, employee: 'Doug', at: iso(now - 5 * MIN), opId: 'opD' }); await p.post({ action: 'clockIn', taskId: a.id, employee: 'Doug', at: iso(now - 25 * MIN), opId: 'opC' });
  assert.deepEqual((await h.db.query("select e.name, round(extract(epoch from ended_at - started_at) / 60) m from time_segment s join employee e on e.id = employee_id where task_id = $1 order by 1", [a.id])).rows.map(r => [r.name, r.m === null ? null : Number(r.m)]), [['Cory', null], ['Doug', 20]]);
  // Finished by someone else before this tap arrived: still counted, never refused.
  await p.post({ action: 'clockOut', taskId: a.id, employee: 'Cory', done: true, at: iso(now), opId: 'opE' }); await p.post({ action: 'clockOut', taskId: a.id, employee: 'Doug', done: true, at: iso(now), opId: 'opF' });
  assert.deepEqual(await p.post({ action: 'clockOut', taskId: a.id, employee: 'Nick', done: true, startedAt: iso(now - 90 * MIN), at: iso(now - 60 * MIN), opId: 'opG' }), { ok: true, completed: true, othersStillRunning: 0 });
  assert.equal((await h.db.query("select 1 from time_segment s join employee e on e.id = employee_id where e.name = 'Nick' and task_id = $1", [a.id])).rows.length, 1);
  // A phone whose clock says 2031 doesn't make a five-year job.
  const f = (await p.post({ action: 'addTask', boatId: 'b3', name: 'Future', opId: 'opH' })).id; await p.post({ action: 'clockIn', taskId: f, employee: 'Nick', at: '2031-01-01T00:00:00Z', opId: 'opI' });
  assert.ok(Math.abs(+(await h.db.query('select started_at s from time_segment where task_id = $1', [f])).rows[0].s - Date.now()) < 60000);
  // Something the server can't use is kept, and the next tap goes through.
  const odd = await p.post({ action: 'addTask', boatId: 'b3', name: 'Odd\u0000one\ud800', priority: 1e12, opId: 'opJ' }); assert.ok(odd.error && !odd.transient, JSON.stringify(odd)); 
  assert.ok((await p.post({ action: 'addBoatNote', boatId: 'b3', text: 'after', opId: 'opK' })).ok);
  for (const bad of ['[]', 'null', '5', '{"action":{"a":1}}', '{"action":"__proto__"}', '{"action":"updateTask","taskId":{"x":1},"note":["y"]}', '{"action":"reorderTasks","orderedIds":"x"}', '{"action":"requestParts","items":{"a":1}}', '{"action":"admin","op":"constructor"}']) { const r = await p.post(bad); assert.ok(r.error && !r.transient, bad + JSON.stringify(r)); }
  // A photo comes back exactly as it was sent, only to someone signed in.
  const pic = Buffer.from(Array.from({ length: 50000 }, (_, i) => i % 251)), ph = await p.post({ action: 'uploadPhoto', boatId: 'b3', imageData: pic.toString('base64'), opId: 'opL', employee: 'Nick' });
  assert.ok(Buffer.from(await (await p.raw('GET', '/' + ph.url)).arrayBuffer()).equals(pic)); assert.equal((await phone().raw('GET', '/' + ph.url)).status, 403);
  // The database goes away in the middle of things.
  const real = pool.connect; pool.connect = cb => { const e = Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); return cb ? cb(e) : Promise.reject(e); }; const down = await p.post({ action: 'addBoatNote', boatId: 'b3', text: 'later', opId: 'opM' }).catch(e => e); pool.connect = real;
  assert.ok(down.transient, JSON.stringify(down)); assert.ok((await p.post({ action: 'addBoatNote', boatId: 'b3', text: 'later', opId: 'opM' })).ok);
  // The history page: each clock once, with its time.
  const ev = (await p.get({ action: 'getEventLog' })).events.filter(e => e.taskId === a.id).map(e => e.action + ' ' + e.employee); for (const e of ['add Nick', 'clockIn Doug', 'clockOut Doug', 'clockIn Cory', 'clockOut Cory', 'complete Cory']) assert.equal(ev.filter(x => x === e || (e[2] === 'm' && /^complete/.test(x))).length, 1, e + ' in ' + ev.join(', '));
});

test('fifteen phones at once, every tap sent at least twice', async () => {
  const { phone, h, pool } = await web(), now = Date.now(), jobs = [], N = 15;
  const seed = phone(); await seed.signIn(); for (let i = 0; i < 6; i++) jobs.push((await seed.post({ action: 'addTask', boatId: 'b4', name: 'Crowd ' + i, opId: 'crowd' + i })).id);
  let worst = 0, sent = 0;
  await Promise.all(Array.from({ length: N }, async (_, i) => {
    const p = phone(), who = 'Person ' + i; await p.signIn(); const taps = [];
    for (let k = 0; k < 8; k++) taps.push({ action: 'clockIn', taskId: jobs[(i + k) % 6], employee: who, at: iso(now - (50 - k * 5) * MIN), opId: `c${i}-${k}` });
    taps.push({ action: 'clockOut', taskId: jobs[(i + 7) % 6], employee: who, at: iso(now - 10 * MIN), opId: `c${i}-end` });
    for (const t of taps) for (const again of [0, 1]) { const t0 = Date.now(), r = await p.post(t); worst = Math.max(worst, Date.now() - t0); sent++; assert.ok(r.ok, JSON.stringify(r)); }
  }));
  const rows = (await h.db.query("select e.name, sum(extract(epoch from ended_at - started_at)) / 60 m, count(*) n, count(*) filter (where ended_at is null) o from time_segment s join employee e on e.id = employee_id where e.name like 'Person %' group by 1")).rows;
  assert.equal(rows.length, N); for (const r of rows) assert.deepEqual([Math.round(Number(r.m)), Number(r.n), Number(r.o)], [40, 8, 0], r.name);
  console.log(`# ${sent} taps, slowest answer ${worst} ms`);
});

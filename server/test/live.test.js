'use strict';
// The pages' requests go to the real Google script and straight to this server's own answers.
// Both must say the same thing back, and end up with the same records.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { crewOf } = require('./work'), { setup, MIN, HOUR } = require('./harness');
const { change } = require('../src/live'), reads = require('../src/reads');

const blank = v => v === '' || v === null || v === undefined || v === false;
const time = v => (v instanceof Date || (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v)) ? +new Date(v) : null);
const parse = v => { if (typeof v === 'string' && /^[[{]/.test(v)) { try { return JSON.parse(v); } catch { /* text */ } } return v; };
function same(a, b, f) {
  if (blank(a) && blank(b)) return true;
  if (/^(doneRequested|activeEmployee)$/.test(f)) { const l = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean).sort().join(); return l(a) === l(b); }
  if (time(a) !== null && time(b) !== null) return Math.abs(time(a) - time(b)) < 3000;
  if (/Ms$|^ms$/.test(f)) return Math.abs(Number(a) - Number(b)) <= 2000;
  if (f === 'durationMin') return Math.abs(Number(a) - Number(b)) < 1.01;
  a = parse(a); b = parse(b);
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(sort(a)) === JSON.stringify(sort(b));
  return String(a).trim().replace(/^'(?=[=+@-])/, '') === String(b).trim() || (Number.isFinite(Number(a)) && Number(a) === Number(b));
}
const sort = o => (Array.isArray(o) ? o.map(sort) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map(k => [k, sort(o[k])])) : o);
const ID = { locations: 'slipId', tasks: 'taskId', completedTasks: 'taskId', entries: 'taskId', customers: 'customerId', boats: 'boatId', photos: 'photoId', parts: 'partId', pierLayout: 'pierId', boatNotes: 'noteId', boatLocations: 'logId', partOrders: 'orderId', partsInventory: 'partKey', partMerges: 'mergeId' };
const SKIP = { photos: ['url', 'driveFileId'], entries: ['loggedAt'], partsInventory: ['updatedAt'], tasks: ['createdAt'], parts: ['boatId_'] };
// Where the two may differ, and why: see explain() in compare.js and the notes in live.js.
function differ(theirs, ours, name) {
  const out = [], key = o => (ID[name] ? String(o[ID[name]]) : name === 'workOrders' ? o.boatId + '/' + o.workOrder : name === 'partPrices' ? o.partKey + '|' + String(o.supplier).trim().toLowerCase() : name === 'quotes' ? o.qbNum : o.taskId + o.employee + Math.round(+new Date(o.startedAt) / 4000));
  const A = new Map(theirs.map(o => [key(o), o])), B = new Map(ours.map(o => [key(o), o]));
  for (const k of new Set([...A.keys(), ...B.keys()])) {
    const a = A.get(k), b = B.get(k);
    if (!a || !b) { out.push(`${name} ${k}: ${a ? 'only the Sheet has it' : 'only the server has it'}`); continue; }
    for (const f of Object.keys(a)) if (f && !(SKIP[name] || []).includes(f) && f !== 'segmentId' && !(f === 'createdBy' && !a[f]) && !same(a[f], b[f], f)) out.push(`${name} ${k} ${f}: Sheet ${JSON.stringify(a[f])} server ${JSON.stringify(b[f])}`);
  }
  return out;
}
const get = (g, q) => JSON.parse(g.ctx.doGet({ parameter: q }).t);

test('same answers as the Google script, and the same records after', async t => {
  const h = await setup(), says = {}, used = {};
  await h.db.query(fs.readFileSync(path.join(__dirname, '../live.sql'), 'utf8'));
  for (const s of (process.env.SEEDS || '7,8,9').split(',').map(Number)) {
    const g = await h.fresh(); await h.db.query('truncate answer, refused, device'); await h.start(g);
    const post = g.post, log = []; let queue = [];
    const mint = p => { const i = queue.findIndex(id => id.startsWith(p) && /^[0-9a-f]{8}-/.test(id.slice(p.length))); return i < 0 ? p + require('crypto').randomUUID() : queue.splice(i, 1)[0]; };
    g.post = (body, at) => { // the script answers first, then the server, later, with the same ids
      if (body.action === 'serverFeed') return post(body, at);
      const n = g.rows('Change List').length, sent = JSON.parse(JSON.stringify(body)), a = post(body, at), lines = g.rows('Change List').slice(n);
      log.push({ sent, a, now: g.clock.t, ids: lines.flatMap(l => String(l.ids).split(',')) });
      return a;
    };
    const w = crewOf(g, s), names = Object.keys(w.acts), steps = Number(process.env.STEPS || 400); let at = g.clock.t, last = [];
    const now = () => g.clock.t;
    async function catchUp(step, name) {
      for (const l of log.splice(0)) {
        queue = l.ids.slice(); const isOffice = l.sent.action === 'admin', label = isOffice ? l.sent.op : l.sent.action; used[label] = 1;
        let b = await change(h.db, isOffice ? { who: 'office', action: l.sent.op, sent: l.sent.args } : { who: 'crew', action: l.sent.action, sent: l.sent }, { now: l.now, mint, savePhoto: (id, data, ext) => { assert.equal(data.length, 3); return id + ext; } });
        const a = isOffice && !l.a.error ? l.a.result : l.a;
        if (b.error) says[b.error] = 1;
        // A tap on a job that is already finished is kept and counted here; the script turns some of them away.
        if (a.error === 'task not found' && /^clock/.test(label) && b.ok) continue;
        // The script keeps the hours of a job that was put back and then deleted. Here they go with the job.
        if (/Entry$/.test(label) && b.error === 'entry not found' && (await h.db.query('select 1 from task where id = any($1) and deleted_at is not null', [[].concat(l.sent.args).map(x => x.taskId || x)])).rows[0]) continue;
        if (label === 'uploadPhoto') { assert.ok(b.ok && b.url === 'photo/' + b.photoId); assert.equal(a.photoId, b.photoId); continue; }
        if (label === 'clockOut' && a.ok) { assert.equal(!!a.completed, b.completed, JSON.stringify([l, b])); continue; }
        if (label === 'clockIn' && a.ok && b.ok) continue;
        if (label === 'adminNumberWork' && a.ok) delete a.count, delete b.count;
        assert.deepEqual(sort(b), sort(a), `seed ${s} step ${step}: ${JSON.stringify(l.sent)}`);
      }
    }
    for (let i = 0; i < steps; i++) {
      at += w.r() * 20 * MIN + 2 * MIN; if (i % 60 === 59) at += 14 * HOUR;
      if (at < g.clock.t) at = g.clock.t + 1000;
      const name = w.pick(names); w.acts[name](Math.round(at));
      await catchUp(i, name);
      if (process.env.EVERY || i % 40 === 39) {
        const d = await h.check(g); d.differences = d.differences.filter(x => x.field !== 'driveFileId'); // a photo sent here stays here
        assert.equal(d.differences.length, 0, `seed ${s}, step ${i} (${name}):\n` + JSON.stringify(d.differences.slice(0, 6), null, 1));
        const gone = (await h.db.query('select id from task where deleted_at is not null')).rows.map(r => r.id), excused = new Set([...d.explained.map(e => e.id), ...gone]), pub = get(g, { action: 'getAll' }), lean = g.ctx.getAllDataLean_();
        for (const [who, theirs, ours] of [['crew', pub, await reads.getAll(h.db, false, now())], ['office', JSON.parse(JSON.stringify(lean)), await reads.getAll(h.db, true, now())]]) {
          for (const k of Object.keys(theirs)) {
            if (['version', 'serverNow'].includes(k)) continue;
            assert.ok(k in ours, who + ' is missing ' + k);
            if (!Array.isArray(theirs[k])) { assert.deepEqual(ours[k], theirs[k], k); continue; }
            if (k === 'employees') { assert.deepEqual([...ours[k]].sort(), [...theirs[k]].sort()); continue; }
            const bad = differ(theirs[k], ours[k], k).filter(x => ![...excused].some(id => x.includes(id)));
            if (k === 'jobSegments') continue; // the Sheet keeps clocks of deleted jobs
            assert.deepEqual(bad.slice(0, 8), [], `${who} ${k}, seed ${s}, step ${i}`);
          }
          if (who === 'crew') assert.ok(!/555-0100|example\.com"|"phone|"email/.test(JSON.stringify(ours.customers)), 'a phone number went to the crew');
        }
        assert.deepEqual(differ(JSON.parse(JSON.stringify(g.ctx.adminGetCompletedTasks())), await reads.completed(h.db), 'completedTasks').filter(x => ![...excused].some(id => x.includes(id))).slice(0, 5), []);
        for (const [f, key] of [['partPrices', 'sae30'], ['stockHistory', '18-7906-2']]) {
          const a = g.ctx[f + '_']({ partKey: key }), b = await reads[f](h.db, { partKey: key });
          if (f === 'partPrices') { assert.equal(b.prices.length, a.prices.length, `prices, seed ${s} step ${i}`); a.prices.forEach((p, n) => assert.equal(b.prices[n].price, Number(p.price))); } else { assert.equal(b.total, a.total, `stock, seed ${s} step ${i}: `); a.changes.forEach((c, n) => assert.deepEqual([b.changes[n].why, b.changes[n].before, b.changes[n].after], [c.why, c.before, c.after])); }
        }
      }
    }
  }
  t.diagnostic('refusals seen: ' + Object.keys(says).join(' | ')); t.diagnostic('kinds of change: ' + Object.keys(used).length);
});

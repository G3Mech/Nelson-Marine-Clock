'use strict';
// What the pages ask to see, in the same shape the Google script gives it.
const { ms, str } = require('./text');
const at = v => (v ? new Date(v).toISOString() : ''), n = v => (v === null || v === undefined ? '' : Number(v)), s = v => (v === null || v === undefined ? '' : v);
const E = (c, as) => `(select name from employee where id = ${c}) as "${as}"`;
const DAY = 86400000, photoUrl = p => (p.storage_key && p.storage_key !== 'failed' ? 'photo/' + p.id : p.drive_file_id ? 'https://drive.google.com/thumbnail?id=' + p.drive_file_id + '&sz=w1000' : '');

const JOB = `select t.*, w.number, m.ms, ${E('t.created_by', 'maker')}, ${E('t.completed_by', 'finisher')}, b.hit as known,
    (select string_agg(e.name, ',' order by p.done_at) from task_person p join employee e on e.id = p.employee_id where p.task_id = t.id and p.done_at is not null) as did
  from task t join task_time m on m.task_id = t.id left join work_order w on w.id = t.work_order_id left join lateral (select 1 as hit from boat where id = t.boat_id) b on true where t.deleted_at is null`;
const open = (t, segs) => {
  const on = segs.filter(c => !c.endedAt);
  return { taskId: t.id, boatId: t.boat_id, name: t.name, status: t.status, note: t.note, order: n(t.sort_order), createdAt: at(t.created_at), billMode: t.billing_basis, priority: n(t.priority) || 2, workOrder: s(t.number),
    activeSince: on.length ? on.map(c => c.startedAt).sort()[0] : at(t.no_name_since), accumulatedMs: Number(t.ms), source: t.source, activeEmployee: on.map(c => c.employee).join(', '), doneRequested: s(t.did), estimateMin: n(t.est_minutes), createdBy: s(t.maker) };
};
const finished = t => ({ taskId: t.id, boatId: t.boat_id, workOrder: s(t.number), name: t.name, status: t.status, note: t.note, billMode: t.billing_basis, priority: n(t.priority) || 2, completedAt: at(t.completed_at), accumulatedMs: Number(t.ms), source: t.source, employee: s(t.finisher), estimateMin: n(t.est_minutes) });

async function jobs(db) {
  const q = async sql => (await db.query(sql)).rows, segs = {};
  const all = await q(JOB + ' order by t.created_at, t.id');
  const boat = Object.fromEntries(all.map(t => [t.id, t.boat_id])), segments = (await q('select s.id, s.task_id, e.name, s.started_at, s.ended_at from time_segment s join employee e on e.id = s.employee_id order by s.started_at, s.id')).filter(r => boat[r.task_id] !== undefined).map(r => {
    const c = { segmentId: 'seg' + r.id, taskId: r.task_id, boatId: boat[r.task_id], employee: r.name, startedAt: at(r.started_at), endedAt: at(r.ended_at), ms: r.ended_at ? r.ended_at - r.started_at : '' };
    (segs[c.taskId] = segs[c.taskId] || []).push(c); return c;
  });
  const done = all.filter(t => t.completed_at).sort((a, b) => a.completed_at - b.completed_at);
  return { segs, segments, tasks: all.filter(t => !t.completed_at).map(t => open(t, segs[t.id] || [])), completed: done.map(finished),
    entries: done.concat(all.filter(t => !t.completed_at)).filter(t => t.recorded && !t.recorded.deleted).map(t => ({ taskId: t.id, boatId: t.boat_id, workOrder: s(t.number), employee: t.recorded.employee, taskName: t.recorded.taskName, segStart: t.recorded.segStart, segEnd: t.recorded.segEnd, durationMin: t.recorded.durationMin, loggedAt: at(t.completed_at || t.recorded.at) })) };
}
// office: with customers' contact details and billing. The crew never gets those.
async function getAll(db, office, now = Date.now()) {
  const q = async sql => (await db.query(sql)).rows, j = await jobs(db), out = {
    locations: (await q(`select s.*, l.boat_id from spot s left join boat_location l on l.spot_id = s.id and l.to_at is null where kind = 'slip' and deleted_at is null order by length(s.id), s.id`)).map(r => ({ slipId: r.id, boatId: s(r.boat_id), gridRow: s(r.grid_row), gridCol: s(r.grid_col), outOfOrder: r.out_of_order ? true : '' })),
    tasks: j.tasks,
    employees: (await q('select name from employee where active order by id')).map(r => r.name),
    entries: j.entries,
    customers: (await q(`select c.id, display_name, from_yard ${office ? ', k.*' : ''} from customer c ${office ? 'left join customer_contact k on k.customer_id = c.id' : ''} where deleted_at is null order by length(c.id), c.id`)).map(r => (office ? { customerId: r.id, name: r.display_name, phone: s(r.phone), phoneType: s(r.phone_type), email: s(r.email), address: s(r.address), fromYard: s(r.from_yard) } : { customerId: r.id, name: r.display_name })),
    boats: (await q(`select b.*, o.customer_id, w.number, ${E('b.added_by', 'adder')}, (select json_agg(details order by position) from boat_engine e where e.boat_id = b.id) as engines
      from boat b left join boat_owner o on o.boat_id = b.id and o.to_at is null left join work_order w on w.id = b.current_work_order_id where b.deleted_at is null order by length(b.id), b.added_at nulls first, b.id`)).map(r => ({ boatId: r.id, customerId: s(r.customer_id), model: r.model, boatName: r.boat_name, loa: r.loa_text,
      currentWorkOrder: s(r.number), thumbnailPhotoId: s(r.thumbnail_photo_id), locType: r.land_place, addedBy: s(r.adder), addedAt: at(r.added_at), checkedAt: at(r.checked_at), engine: s(r.engine_name), engineInfo: r.engines ? JSON.stringify(r.engines) : '' })),
    photos: (await q(`select p.*, ${E('taken_by', 'who')} from photo p where deleted_at is null order by taken_at nulls first, id`)).map(p => ({ photoId: p.id, boatId: s(p.boat_id), taskId: s(p.task_id), driveFileId: '', url: photoUrl(p), caption: s(p.caption), employee: s(p.who), uploadedAt: at(p.taken_at) })),
    parts: (await q(`select u.*, w.number as wo, ${E('logged_by', 'who')} from part_usage u left join work_order w on w.id = u.work_order_id where deleted_at is null order by u.n`)).map(p => ({ partId: p.id, taskId: s(p.task_id), boatId: s(p.boat_id), workOrder: s(p.wo), partName: s(p.name), partNumber: s(p.number), supplier: s(p.supplier), quantity: p.qty_text, employee: s(p.who), loggedAt: at(p.logged_at), listPrice: n(p.unit_cost), fromStock: Number(p.from_stock) || '', barcode: s(p.barcode) })),
    pierLayout: (await q('select * from pier order by id')).map(p => ({ pierId: p.id, label: p.label, type: p.type, dir: p.dir, row: p.row, col: p.col, count: p.count, height: p.height })),
    boatNotes: (await q(`select b.*, ${E('employee_id', 'who')} from boat_note b where deleted_at is null order by at nulls first, id`)).map(b => ({ noteId: b.id, boatId: s(b.boat_id), text: s(b.text), employee: s(b.who), loggedAt: at(b.at), taskId: s(b.task_id), pinned: b.pinned ? 'yes' : '' })),
    canEngine: true, canEngineProfile: true
  };
  if (office) return Object.assign(out, {
    jobSegments: j.segments,
    workOrders: (await q('select distinct on (boat_id, coalesce(number, \'\')) * from work_order where billed_at is not null order by boat_id, coalesce(number, \'\'), billed_at desc')).map(w => ({ boatId: w.boat_id, workOrder: s(w.number), billedAt: at(w.billed_at), wasCurrent: w.was_current ? 'yes' : '', billedBefore: at(w.billed_before) })),
    quotes: (await estimates(db, 'used')).map(e => ({ qbNum: e.qbNum, lineItems: e.lineItems.map(li => ({ name: li.name, quotedAmount: li.quotedAmount })) })),
    canBill: true
  });
  const live = new Set(j.tasks.map(t => t.taskId));
  return Object.assign(out, {
    completedTasks: j.completed,
    timeSegments: j.segments.filter(c => live.has(c.taskId)),
    boatLocations: (await q(`select m.*, ${E('employee_id', 'who')} from boat_move m order by m.n`)).map(m => ({ logId: m.id, boatId: m.boat_id, where: s(m.place), type: s(m.type), slipId: s(m.slip_id), employee: s(m.who), at: at(m.moved_at), recordedAt: at(m.recorded_at) })),
    partOrders: (await q(`select o.*, ${E('requested_by', 'r')}, ${E('ordered_by', 'o')}, ${E('received_by', 'c')}, ${E('used_by', 'u')} from part_order o where status in ('toorder', 'ordered', 'held', 'stock') order by o.n`)).filter(o => o.status !== 'stock' || now - o.received_at < 3 * DAY)
      .map(o => ({ orderId: o.id, status: o.status, partName: s(o.name), partNumber: s(o.number), supplier: s(o.supplier), quantity: n(o.qty), unit: s(o.uom), listPrice: n(o.unit_cost), link: s(o.link), boatId: s(o.boat_id), taskId: s(o.task_id), requestedBy: s(o.r), requestedAt: at(o.requested_at), orderedBy: s(o.o), orderedAt: at(o.ordered_at), receivedBy: s(o.c), receivedAt: at(o.received_at), usedBy: s(o.u), usedAt: at(o.used_at), partId: s(o.part_usage_id) })),
    partsInventory: (await q(`select p.*, (select string_agg(code, ',' order by c.id) from part_code c where c.part_id = p.id) as codes from part p where listed and merged_into is null order by id`)).map(p => ({ partKey: p.key, partName: p.name, partNumber: p.number, supplier: p.usual_supplier, unit: p.uom, inStock: Number(p.in_stock), link: p.link, listPrice: n(p.cost), updatedAt: at(p.updated_at), barcode: s(p.codes) })),
    partPrices: latest(await prices(db)),
    partMerges: (await q('select * from part_merge where undone_at is null order by at, id')).filter(m => now - m.at < 60 * DAY).map(m => ({ mergeId: m.id, at: at(m.at), toKey: m.to_key, fromName: s(m.from_name), fromNumber: s(m.from_number) })),
    canAddBoat: true, clockRules: 3, canAddPrice: true, canResetTest: true, canScanIn: true, canStockHistory: true
  });
}
const prices = async (db, key) => (await db.query(`select r.*, p.key, ${E('r.employee_id', 'who')} from part_price r join part p on p.id = r.part_id ${key === undefined ? '' : 'where p.key = $1'} order by r.at, r.n`, key === undefined ? [] : [key])).rows
  .map(r => ({ partKey: r.key, partNumber: s(r.number), supplier: r.supplier, price: Number(r.price), at: at(r.at), employee: s(r.who) }));
function latest(list) { const last = {}; for (const p of list) last[p.partKey + '|' + p.supplier.trim().toLowerCase()] = p; return Object.values(last); }
const keyOf = b => str(b.partKey).trim().toLowerCase();
async function partPrices(db, b) { return { ok: true, prices: (await prices(db, keyOf(b))).map(({ partKey, ...p }) => p) }; }
async function stockHistory(db, b) {
  const all = (await db.query(`select r.*, ${E('r.employee_id', 'who')} from stock_move r join part p on p.id = r.part_id where p.key = $1 order by r.n desc`, [keyOf(b)])).rows;
  return { ok: true, total: all.length, changes: all.slice(0, 200).map(r => ({ at: at(r.at), why: r.why, before: Number(r.before), after: Number(r.after), unit: s(r.uom), employee: s(r.who), supplier: s(r.supplier), boatId: s(r.boat_id), taskId: s(r.task_id), note: s(r.note) })) };
}
async function estimates(db, status) {
  return (await db.query('select e.*, (select json_agg(raw order by line) from estimate_line l where l.estimate_id = e.id) as items from estimate e where status = $1 order by imported_at, id', [status])).rows
    .map(e => ({ importId: e.id, qbNum: s(e.qb_ref), qbDate: s(e.sent_on), rawCustomerName: s(e.customer_text), lineItemsJson: JSON.stringify(e.items || []), status: e.status, importedAt: at(e.imported_at), lineItems: e.items || [] }));
}

// The history the Task history page reads. What the Sheet had written down stays as it was; what came
// after is worked out from the clocks themselves, so a tap that arrives late shows in its right place.
async function eventLog(db, filter = {}) {
  const q = async sql => (await db.query(sql)).rows, old = (await q('select detail from audit_event where sheet_id is not null order by id')).map(r => r.detail);
  const had = new Map(old.map(e => [e.action + '|' + e.taskId + '|' + (/^clock/.test(e.action) ? e.employee : ''), []]));
  for (const e of old) had.get(e.action + '|' + e.taskId + '|' + (/^clock/.test(e.action) ? e.employee : '')).push(ms(e.timestamp) || 0);
  const all = await q(JOB.replace(' where t.deleted_at is null', '')), by = Object.fromEntries(all.map(t => [t.id, t])), fresh = [], sum = {};
  const add = (action, id, when, more = {}) => {
    const t = by[id]; if (!t || !when) return;
    const key = action + '|' + id + '|' + (/^clock/.test(action) ? more.employee : ''), time = +new Date(when);
    if ((had.get(key) || []).some(x => Math.abs(x - time) < (/^clock/.test(action) ? 2000 : 120000)) || (action === 'add' && had.has(key))) return;
    const before = sum[id] || 0, after = before + (more.ms || 0); sum[id] = after; delete more.ms;
    fresh.push({ eventId: 'live' + fresh.length, timestamp: at(when), action, taskId: id, boatId: t.boat_id, workOrder: s(t.number), taskName: t.name, employee: '', statusBefore: '', statusAfter: '', accumulatedMsBefore: before, accumulatedMsAfter: after, note: '', ...more });
  };
  const taps = await q(`select p.*, e.name from tap p left join employee e on e.id = p.employee_id where not (payload ? 'imported') order by p.id`), said = (kind, id, who, when) => (taps.find(p => p.kind === kind && p.task_id === id && p.name === who && Math.abs(p.tapped_at - when) < 2000) || { payload: {} }).payload.note || '';
  for (const t of all) add('add', t.id, t.created_at, { employee: s(t.maker) });
  for (const p of taps) if (p.kind === 'earlier' && p.payload.to) add('startedEarlier', p.task_id, p.payload.to, { employee: p.name, note: p.payload.note || '' });
  for (const c of await q(`select c.*, e.name from time_segment c join employee e on e.id = c.employee_id where source <> 'import' order by started_at, c.id`)) {
    add('clockIn', c.task_id, c.started_at, { employee: c.name });
    if (c.ended_at) add('clockOut', c.task_id, c.ended_at, { employee: c.name, ms: c.ended_at - c.started_at, note: said('stop', c.task_id, c.name, c.ended_at) || said('done', c.task_id, c.name, c.ended_at) });
  }
  const was = {}; // a job put back after it was finished
  for (const p of taps) {
    if (p.kind === 'done' || p.kind === 'complete') was[p.task_id] = true;
    if (p.kind === 'set') { const st = p.payload.status; add(st === 'flagged' ? 'flag' : st === 'paused' ? 'pause' : st === 'active' ? 'start' : was[p.task_id] ? 'undo' : 'unflag', p.task_id, p.tapped_at, { employee: p.payload.who ? s((await db.query('select name from employee where id = $1', [p.payload.who])).rows[0].name) : '', note: '' }); was[p.task_id] = false; }
    if (p.kind === 'reset') add('reset', p.task_id, p.tapped_at, { note: 'Test button' });
  }
  for (const t of all) {
    if (t.completed_at) add(t.archived_at ? 'archive' : 'complete', t.id, t.completed_at, { employee: s(t.finisher), statusAfter: 'done', note: t.archived_at ? 'Replaced by a new work order for this boat' : '' });
    if (t.deleted_at) add('delete', t.id, t.deleted_at);
  }
  for (const c of await q('select * from time_correction where segment_start is null order by id')) { const m = v => Math.round(Number(v) / 60000) + ' min'; add(Number(c.new_total_ms) || !Number(c.old_total_ms) ? 'time edited' : 'time deleted', c.task_id, c.made_at, { employee: 'Office', note: 'Was: ' + m(c.old_total_ms) + '. Now: ' + m(c.new_total_ms) }); }
  const ok = e => (filter.taskId ? e.taskId === filter.taskId : filter.boatId ? e.boatId === filter.boatId : filter.workOrder ? str(e.workOrder) === str(filter.workOrder) : true);
  return old.concat(fresh).filter(ok).sort((a, b) => (str(a.timestamp) < str(b.timestamp) ? -1 : str(a.timestamp) > str(b.timestamp) ? 1 : 0));
}
async function completed(db) { return (await jobs(db)).completed; }
module.exports = { getAll, completed, partPrices, stockHistory, estimates, eventLog };

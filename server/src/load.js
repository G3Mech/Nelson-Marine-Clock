'use strict';
// Loads everything the Sheet holds, as the starting point for following its changes.
const { Base } = require('./base');
const { addTap, retime } = require('./time');
const { saveEngines, saveEstimateLines, setOwner } = require('./apply');
const { str, ms, date, int, num, price, woKey, partKey, qty, feet } = require('./text');

// A tab as a list of { column: value }. A column with no header is kept as ''.
function rows(tabs, name) {
  const [head, ...list] = tabs[name] || [];
  if (!head) return [];
  return list.filter(r => r.some(v => v !== '' && v !== null)).map(r => unshift(name, Object.fromEntries(head.map((h, i) => [str(h), r[i] === null || r[i] === undefined ? '' : r[i]]))));
}
// The oldest finished jobs were written one column to the left: the time, where it came from, and who did it.
function unshift(name, r) {
  if (name !== 'Completed Tasks' || !/^(mobile|admin)$/.test(str(r.accumulatedMs))) return r;
  return { ...r, '': '', accumulatedMs: r[''], source: r.accumulatedMs, employee: str(r.employee) || r.source };
}
const firstOf = (list, id) => { const seen = new Map(); for (const r of list) if (str(r[id]) && !seen.has(str(r[id]))) seen.set(str(r[id]), r); return [...seen.values()]; };
// Older rows hold their total under the blank column.
const total = t => int(t.accumulatedMs) || int(t['']) || 0;
const names = v => str(v).split(',').map(s => s.trim()).filter(Boolean);

const WIPE = ['customer', 'customer_contact', 'boat', 'boat_owner', 'boat_engine', 'engine_hours', 'pier', 'spot', 'boat_location', 'boat_move', 'work_order', 'work_order_status', 'estimate', 'estimate_line', 'task', 'task_service',
  'task_person', 'tap', 'time_segment', 'time_correction', 'part', 'part_code', 'part_price', 'part_order', 'part_usage', 'stock_move', 'part_merge', 'billed_line', 'invoice_link', 'photo', 'boat_note', 'audit_event', 'sync_problem'];

const LOADER = '2'; // change this when loading changes, and every server loads again by itself
async function load(client, snap) {
  const at = snap.at, x = new Base(client, { at, seq: snap.seq, ids: [] }), T = name => rows(snap.tabs, name), now = new Date(at);
  await client.query('begin');
  try {
    const files = await x.q('select id, storage_key from photo where storage_key <> \'failed\''); // already copied over
    await x.q(`truncate ${WIPE.join(', ')} restart identity`);
    await x.q('update employee set active = false');
    for (const e of T('Employees')) await x.q('insert into employee (name) values ($1) on conflict (name) do update set active = true', [str(e.name).trim()]);

    for (const c of firstOf(T('Customers'), 'customerId')) {
      await x.q('insert into customer (id, display_name, from_yard) values ($1, $2, $3)', [str(c.customerId), str(c.name), str(c.fromYard) || null]);
      await x.q('insert into customer_contact (customer_id, phone, phone_type, email, address) values ($1, $2, $3, $4, $5)', [str(c.customerId), str(c.phone), str(c.phoneType), str(c.email), str(c.address)]);
    }
    const boats = firstOf(T('Boats'), 'boatId'), jobs = [...T('Active Tasks'), ...T('Completed Tasks')];
    for (const b of boats) {
      await x.q('insert into boat (id, boat_name, model, loa_text, loa_ft, thumbnail_photo_id, land_place, added_by, added_at, checked_at, engine_name) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [str(b.boatId), str(b.boatName), str(b.model), str(b.loa), feet(b.loa), str(b.thumbnailPhotoId), str(b.locType).trim(), await x.emp(b.addedBy), date(b.addedAt), date(b.checkedAt), str(b.engine)]);
      if (str(b.customerId)) {
        if (!await x.one('select 1 from customer where id = $1', [str(b.customerId)])) await x.q('insert into customer (id, deleted_at) values ($1, $2)', [str(b.customerId), now]);
        await setOwner(x, str(b.boatId), b.customerId);
      }
      let engines = []; try { engines = JSON.parse(str(b.engineInfo) || '[]'); } catch { x.problem('engine page could not be read', b.boatId, b.boatId); }
      if (engines.length) { await saveEngines(x, str(b.boatId), engines); await x.q('update boat set engine_name = $2 where id = $1', [str(b.boatId), str(b.engine)]); }
    }
    const known = new Set(boats.map(b => str(b.boatId))); // jobs on boats that are gone keep their boat
    for (const id of new Set([...jobs, ...T('Parts')].map(t => str(t.boatId)))) if (id && !known.has(id)) await x.q('insert into boat (id, deleted_at) values ($1, $2)', [id, now]);

    // Where everything is
    for (const p of firstOf(T('Pier Layout'), 'pierId')) await x.q('insert into pier (id, label, type, dir, row, col, count, height) values ($1, $2, $3, $4, $5, $6, $7, $8)', [str(p.pierId), str(p.label), str(p.type), str(p.dir), num(p.row), num(p.col), num(p.count), num(p.height)]);
    const since = {};
    for (const m of T('Boat Locations')) {
      if (ms(m.at)) since[str(m.boatId)] = date(m.at);
      await x.q('insert into boat_move (id, boat_id, place, type, slip_id, employee_id, moved_at, recorded_at) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing', [str(m.logId), str(m.boatId), str(m.where), str(m.type), str(m.slipId), await x.emp(m.employee), date(m.at), date(m.recordedAt)]);
    }
    for (const s of firstOf(T('Slips'), 'slipId')) {
      await x.q("insert into spot (id, kind, label, grid_row, grid_col, out_of_order) values ($1, 'slip', $1, $2, $3, $4)", [str(s.slipId), str(s.gridRow) || null, str(s.gridCol) || null, /^(true|yes|1)$/i.test(str(s.outOfOrder).trim())]);
      const id = str(s.boatId);
      if (!id) continue;
      if (!known.has(id)) x.problem('a slip holds a boat that is not on file', str(s.slipId), id);
      else if (await x.inSlip(id)) x.problem('a boat is in two slips', str(s.slipId), id);
      else await x.putAt(id, str(s.slipId), since[id] || now);
    }
    for (const b of boats) if (str(b.locType).trim() && !await x.inSlip(str(b.boatId))) await x.putAt(str(b.boatId), await x.landSpot(b.locType), since[str(b.boatId)] || now);

    // Work orders. Unnumbered work that was already billed stays apart from what came after.
    const billedBlank = {};
    for (const w of T('Work Orders')) {
      const boat = str(w.boatId), wo = woKey(w.workOrder) ? await x.woFor(boat, w.workOrder, date(w.billedAt) || now) : await x.newWo(boat, null, date(w.billedAt) || now);
      if (!wo) continue;
      if (!woKey(w.workOrder)) billedBlank[boat] = { id: wo.id, at: ms(w.billedAt) };
      await x.q('update work_order set billed_at = $2, billed_before = $3, was_current = $4 where id = $1', [wo.id, date(w.billedAt), date(w.billedBefore), str(w.wasCurrent) === 'yes']);
    }
    const woOf = async (boat, number, when, oldest) => {
      const b = billedBlank[str(boat)];
      if (!woKey(number) && b && when && when <= b.at) return b.id;
      const w = str(boat) ? await x.woFor(str(boat), number, oldest) : null; return w && w.id;
    };
    for (const b of boats) if (woKey(b.currentWorkOrder)) await x.setCurrent(str(b.boatId), b.currentWorkOrder);

    // Jobs and time
    const active = firstOf(T('Active Tasks'), 'taskId'), openIds = new Set(active.map(t => str(t.taskId)));
    const done = firstOf(T('Completed Tasks'), 'taskId').filter(t => !openIds.has(str(t.taskId)));
    const segs = {}; for (const s of T('Time Segments')) (segs[str(s.taskId)] = segs[str(s.taskId)] || []).push(s);
    const times = Object.fromEntries(firstOf(T('Recorded Times'), 'taskId').map(r => [str(r.taskId), r]));
    const all = [...active.map(t => ({ t, c: null })), ...done.map(t => ({ t, c: ms(t.completedAt) || +now }))], lines = [];
    for (const { t, c } of all) {
      const id = str(t.taskId), mine = (segs[id] || []).map(s => ({ emp: str(s.employee).trim(), from: ms(s.startedAt), to: ms(s.endedAt) })).filter(s => s.emp && s.from);
      const counted = mine.filter(s => s.to).reduce((n, s) => n + Math.max(0, s.to - s.from), 0), status = str(t.status).trim() || 'pending';
      const wo = await woOf(t.boatId, t.workOrder, c, date(t.createdAt) || date(t.completedAt) || now);
      await x.q(`insert into task (id, boat_id, work_order_id, name, status, base_status, note, sort_order, billing_basis, priority, est_minutes, source, created_by, created_at, earlier_ms) values ($1, $2, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [id, str(t.boatId), wo, str(t.name), status === 'active' ? 'paused' : status, str(t.note), num(t.order), str(t.billMode) || 'timed', num(t.priority), num(t.estimateMin), str(t.source), await x.emp(t.createdBy), date(t.createdAt), total(t) - counted]);
      const tap = o => addTap(x, { task: id, rec: o.at, ...o, p: { imported: true, ...(o.p || {}) } });
      for (const s of mine) if (s.to) lines.push(() => x.emp(s.emp).then(emp => tap({ kind: 'istart', emp, at: s.from, p: { end: s.to } })));
      if (c) { lines.push(async () => tap({ kind: 'icomplete', at: c, p: { by: await x.emp(t.employee), status, archived: status !== 'done' } })); }
      else {
        const open = mine.filter(s => !s.to);
        const running = open.length ? open.map(s => ({ n: s.emp, at: s.from })) : status === 'active' && ms(t.activeSince) ? names(t.activeEmployee).map(n => ({ n, at: ms(t.activeSince) })) : [];
        for (const n of names(t.doneRequested)) { const ends = mine.filter(s => s.emp === n && s.to).map(s => s.to); lines.push(async () => tap({ kind: 'idone', emp: await x.emp(n), at: ends.length ? Math.max(...ends) : +now })); }
        for (const r of running) lines.push(async () => tap({ kind: 'start', emp: await x.emp(r.n), at: r.at }));
        if (!running.length && status === 'active') lines.push(async () => tap({ kind: 'set', at: ms(t.activeSince) || +now, p: { status: 'active', who: null, end: +now } }));
      }
      const r = times[id];
      const line = r ? { at: c || 0, total: total(t), taskName: str(r.taskName), employee: str(r.employee), durationMin: Number(r.durationMin) || 0, segStart: r.segStart, segEnd: r.segEnd } : c && str(t.billMode).toLowerCase() !== 'complete' ? { at: c, total: total(t), deleted: true } : null;
      if (line) await x.q('update task set recorded = $2 where id = $1', [id, JSON.stringify(line)]);
    }
    for (const add of lines) await add();
    const ids = new Set(all.map(a => str(a.t.taskId)));
    for (const id of Object.keys(times)) if (!ids.has(id)) x.problem('hours for a job that is not on either list', str(times[id].taskName), id);
    await retime(x);

    // Parts
    for (const i of firstOf(T('Parts Inventory'), 'partKey')) {
      const p = await x.one('insert into part (key, name, number, usual_supplier, uom, in_stock, link, cost, listed, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8, true, $9) returning id',
        [str(i.partKey), str(i.partName), str(i.partNumber), str(i.supplier), str(i.unit), num(i.inStock) || 0, str(i.link), price(i.listPrice) || null, date(i.updatedAt)]);
      for (const code of names(i.barcode)) await x.q('insert into part_code (part_id, code) values ($1, $2) on conflict do nothing', [p.id, code]);
    }
    for (const u of firstOf(T('Parts'), 'partId')) {
      const p = await x.part(u), q = qty(u.quantity), job = str(u.taskId) ? await x.one('select work_order_id from task where id = $1', [str(u.taskId)]) : null;
      await x.q(`insert into part_usage (id, part_id, task_id, boat_id, work_order_id, name, number, supplier, qty_text, qty, uom, unit_cost, from_stock, barcode, logged_by, logged_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [str(u.partId), p && p.id, str(u.taskId), str(u.boatId), !woKey(u.workOrder) && job ? job.work_order_id : await woOf(u.boatId, u.workOrder, ms(u.loggedAt), date(u.loggedAt) || now), str(u.partName), str(u.partNumber), str(u.supplier), str(u.quantity), q.n, q.unit, price(u.listPrice) || null, num(u.fromStock) || 0, str(u.barcode), await x.emp(u.employee), date(u.loggedAt)]);
    }
    for (const o of firstOf(T('Part Orders'), 'orderId')) {
      const p = await x.part(o);
      await x.q(`insert into part_order (id, part_id, status, name, number, supplier, qty, uom, unit_cost, link, boat_id, task_id, requested_by, requested_at, ordered_by, ordered_at, received_by, received_at, used_by, used_at, part_usage_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
        [str(o.orderId), p && p.id, str(o.status), str(o.partName), str(o.partNumber), str(o.supplier), num(o.quantity), str(o.unit), price(o.listPrice) || null, str(o.link), str(o.boatId), str(o.taskId), await x.emp(o.requestedBy), date(o.requestedAt), await x.emp(o.orderedBy), date(o.orderedAt), await x.emp(o.receivedBy), date(o.receivedAt), await x.emp(o.usedBy), date(o.usedAt), str(o.partId) || null]);
    }
    const byKey = async r => await x.one('select * from part where key = $1 and merged_into is null', [str(r.partKey)]) || x.one('insert into part (key, name, number, usual_supplier) values ($1, $2, $3, $4) returning *', [str(r.partKey), str(r.partName), str(r.partNumber), str(r.supplier)]);
    for (const r of firstOf(T('Part Prices'), 'priceId')) if (price(r.price)) await x.q('insert into part_price (id, part_id, name, number, supplier, price, at, employee_id, order_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [str(r.priceId), (await byKey(r)).id, str(r.partName), str(r.partNumber), str(r.supplier), price(r.price), date(r.at) || new Date(0), await x.emp(r.employee), str(r.orderId)]);
    for (const s of firstOf(T('Stock History'), 'stockId')) await x.q('insert into stock_move (id, part_id, at, why, before, after, uom, employee_id, supplier, boat_id, task_id, note) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
      [str(s.stockId), (await byKey(s)).id, date(s.at) || now, str(s.why), num(s.before) || 0, num(s.after) || 0, str(s.unit), await x.emp(s.employee), str(s.supplier), str(s.boatId), str(s.taskId), str(s.note)]);
    for (const m of firstOf(T('Part Merges'), 'mergeId')) {
      let d = {}; try { d = JSON.parse(str(m.details) || '{}'); } catch { x.problem('a combined part could not be read', m.mergeId, m.mergeId); }
      const into = await byKey({ partKey: m.toKey, partName: m.toName });
      // The combined part keeps a row of its own, in case someone takes them apart again.
      const from = str(d.fromKey) && !str(m.undoneAt) ? await x.one('insert into part (key, name, number, merged_into) values ($1, $2, $3, $4) returning *', [str(d.fromKey), str(m.fromName), str(m.fromNumber), into.id]) : null;
      const keep = r => ({ id: r.id, name: str(r.partName), number: str(r.partNumber), supplier: str(r.supplier), part: from && from.id }), side = s => s && { name: str(s.partName), number: str(s.partNumber), supplier: str(s.supplier), uom: str(s.unit), in_stock: num(s.inStock) || 0, link: str(s.link), cost: price(s.listPrice) || null };
      await x.q('insert into part_merge (id, at, employee_id, from_name, from_number, to_name, to_key, undone_at, details) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [str(m.mergeId), date(m.at), await x.emp(m.employee), str(m.fromName), str(m.fromNumber), str(m.toName), str(m.toKey), date(m.undoneAt),
        JSON.stringify({ fromKey: d.fromKey, fromPart: from && from.id, toPart: into.id, parts: (d.parts || []).map(keep), orders: (d.orders || []).map(keep), prices: (d.prices || []).map(keep), from: side(d.from), to: side(d.to) })]);
    }

    // The rest
    for (const p of firstOf(T('Photos'), 'photoId')) await x.q('insert into photo (id, boat_id, task_id, drive_file_id, storage_key, caption, taken_by, taken_at) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [str(p.photoId), str(p.boatId), str(p.taskId), str(p.driveFileId) || null, (files.find(f => f.id === str(p.photoId)) || {}).storage_key || null, str(p.caption), await x.emp(p.employee), date(p.uploadedAt)]);
    for (const n of firstOf(T('Boat Notes'), 'noteId')) await x.q('insert into boat_note (id, boat_id, task_id, text, employee_id, at, pinned) values ($1, $2, $3, $4, $5, $6, $7)', [str(n.noteId), str(n.boatId), str(n.taskId), str(n.text), await x.emp(n.employee), date(n.loggedAt), str(n.pinned) === 'yes']);
    for (const e of firstOf(T('QB Pending Imports'), 'importId')) {
      await x.q('insert into estimate (id, qb_ref, sent_on, customer_text, status, imported_at) values ($1, $2, $3, $4, $5, $6)', [str(e.importId), str(e.qbNum), str(e.qbDate), str(e.rawCustomerName), str(e.status), date(e.importedAt)]);
      let items = []; try { items = JSON.parse(str(e.lineItemsJson) || '[]'); } catch { x.problem('an estimate could not be read', e.importId, e.importId); }
      await saveEstimateLines(x, str(e.importId), items);
    }
    for (const e of T('Event Log')) await x.q('insert into audit_event (sheet_id, at, who, employee_id, action, entity_id, detail) values ($1, $2, $3, $4, $5, $6, $7)', [str(e.eventId), date(e.timestamp) || now, 'sheet', await x.emp(e.employee), str(e.action) || '?', str(e.taskId), JSON.stringify(e)]);
    for (const b of await x.q('select distinct boat_id from work_order')) await x.woStatus(b.boat_id);
    for (const p of x.problems) await x.q('insert into sync_problem (seq, kind, detail, entity_id) values ($1, $2, $3, $4)', [snap.seq, p.kind, p.detail, p.entity]);
    for (const [k, v] of [['seq', String(snap.seq)], ['loaded_at', at]]) await x.q('insert into sync_state values ($1, $2) on conflict (key) do update set value = excluded.value', [k, v]);
    await client.query('commit');
  } catch (err) { await client.query('rollback'); throw err; }
  return x.problems;
}
module.exports = { load, LOADER, rows, firstOf, total, names };

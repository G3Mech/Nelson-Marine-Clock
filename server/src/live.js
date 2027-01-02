'use strict';
// Takes changes straight from the pages. The same rules and the same refusals as the Google
// script, and then the same handlers that follow the Sheet make the change.
const { randomUUID } = require('crypto');
const { Base } = require('./base');
const { crew, office, audit } = require('./apply');
const { rowKey } = require('./parts');
const { str, ms, price, woKey, partKey, clip } = require('./text');
const MIN = 60000, DAY = 86400000, UUID = '[0-9a-f-]{36}$';
const no = error => ({ error });
const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

class Live extends Base {
  constructor(client, line, mint) { super(client, line); this.mint = mint || (p => p + randomUUID()); this.made = {}; }
  takeId(prefix) { const id = this.mint(prefix); (this.made[prefix] = this.made[prefix] || []).push(id); return id; }
  slip(id) { return this.one("select s.*, l.boat_id from spot s left join boat_location l on l.spot_id = s.id and l.to_at is null where s.id = $1 and s.kind = 'slip' and s.deleted_at is null", [str(id)]); }
  async time(id) { return Number((await this.one('select ms from task_time where task_id = $1', [id])).ms); }
}
const there = (table, error, id) => async (x, b) => { if (!await x.one(`select 1 from ${table} where id = $1 and deleted_at is null`, [str(id(b))])) return no(error); };
const boatThere = f => async (x, b) => { if (!await x.boat((b || {})[f])) return no('boat not found'); };
const freeSlip = s => (!s ? no('slip not found') : s.boat_id ? no('destination is already occupied') : s.out_of_order ? no('that slip is Out of Order') : null);
const named = b => (clip(b.boatName || '', 60) || clip(b.model || '', 60) ? null : no('The boat needs a name or a model.'));

// Why a change can't be made, if it can't. { answer } means there is nothing left to do.
const crewCheck = {
  async clockIn(x, b) {
    if (!str(b.employee).trim()) return no('Who is clocking in?');
    if (!await x.task(b.taskId)) return no('task not found');
  },
  async clockOut(x, b) {
    if (!str(b.employee).trim()) return no('Who is clocking out?');
    if (!await x.task(b.taskId)) return no('task not found');
    if (!b.startedAt) return;
    const from = ms(b.startedAt), to = ms(b.at) || +x.at;
    if (!(from < to) || to - from > DAY) return no('That time doesn\'t add up.');
  },
  async startedEarlier(x, b) {
    const t = await x.task(b.taskId), from = ms(b.startedAt);
    if (!t || t.completed_at) return no('task not found');
    const s = await x.one('select * from time_segment where task_id = $1 and employee_id = $2 and ended_at is null', [t.id, await x.emp(b.employee)]);
    if (!s) return no('That clock isn\'t running.');
    if (Math.abs(+s.started_at - from) < 1000) return { answer: { ok: true } };
    if (!(from < +s.started_at) || +s.started_at - from > DAY) return no('That start time doesn\'t add up.');
  },
  async resetTestTimers(x) { x.count = Number((await x.one(`select count(*) n from task t join task_time m on m.task_id = t.id where t.boat_id = 'b999' and t.completed_at is null and t.deleted_at is null
    and (t.status in ('active', 'paused') or m.ms <> 0 or exists (select 1 from time_segment s where s.task_id = t.id) or exists (select 1 from task_person p where p.task_id = t.id and p.done_at is not null))`)).n); },
  async updateTask(x, b) { const t = await x.task(b.taskId || b.id); if (!t || (t.completed_at && !b.status)) return no('task not found'); },
  async deleteTask(x, b) {
    const t = await x.task(b.taskId || b.id);
    if (!t || t.completed_at) return no('task not found');
    if (t.source !== 'mobile') return no('This task was assigned from the office and can only be deleted from the Admin Dashboard.');
    if (t.status === 'active' || await x.time(t.id) >= MIN) return no('This job has time on it. Only the office can delete it.');
  },
  async reorderTasks(x, b) { if (!Array.isArray(b.orderedIds)) return no('no order given'); },
  async uploadPhoto(x, b) {
    if (!PHOTO_TYPES[str(b.mimeType || 'image/jpeg').toLowerCase()]) return no('Only photos can be uploaded.');
    if (!b.imageData) return no('No photo was received.');
    if (Buffer.byteLength(str(b.imageData), 'base64') > 8 * 1024 * 1024) return no('That photo is too large to upload (over 8 MB).');
  },
  deletePhoto: there('photo', 'photo not found', b => b.photoId),
  updatePart: there('part_usage', 'part not found', b => b.partId),
  deletePart: there('part_usage', 'part not found', b => b.partId),
  async requestParts(x, b) { if (!(Array.isArray(b.items) ? b.items : []).some(i => i && i.orderId && str(i.partName || i.partNumber).trim())) return no('no parts to order'); },
  async setPartOrder(x, b) {
    const o = await x.one('select status from part_order where id = $1', [str(b.orderId)]);
    if (!o) return no('order not found');
    if (o.status === 'used') return no('That part is already on a boat.');
  },
  async savePartInfo(x, b) {
    if (!partKey(b)) return no('no part given');
    if (b.addStock !== undefined && !(Number(b.addStock) >= 0 && Number(b.addStock) <= 10000)) return no('That count is not a number.');
  },
  async addPartPrice(x, b) {
    if (!partKey(b)) return no('no part given');
    if (b.price && !price(b.price)) return no('That price is not a number.');
  },
  async combineParts(x, b) {
    const from = str(b.fromKey), to = str(b.toKey);
    if (!from || !to || from === to || partKey(b) !== to) return no('no parts given');
    const old = await x.item(from), into = await x.item(to), rows = [...await x.q('select name, number from part_usage where deleted_at is null'), ...await x.q("select name, number from part_order where status in ('toorder', 'ordered', 'held', 'stock')")];
    if (!old && !rows.some(r => rowKey(r) === from)) return no('That part has already changed. Close this and look again.');
    if (old && into && Number(old.in_stock) && Number(into.in_stock) && old.uom !== into.uom) return no('These are counted in different units.');
  },
  async undoCombine(x, b) {
    const m = await x.one('select * from part_merge where id = $1', [str(b.mergeId)]);
    if (!m) return no('That was not found.');
    if (m.undone_at) return { answer: { ok: true } };
    if (m.details.from && !await x.item(m.to_key)) return no('The part was renamed since, so this can no longer be undone here.');
  },
  async setSlipPosition(x, b) { if (!await x.slip(b.slipId)) return no('slip not found'); },
  async deletePierSegment(x, b) { if (!await x.one('select 1 from pier where id = $1', [str(b.pierId)])) return no('pier segment not found'); },
  async moveBoat(x, b) {
    const from = await x.slip(b.fromLocationId), to = await x.slip(b.toLocationId);
    return !from ? no('slip not found') : freeSlip(to) || (from.boat_id ? null : no('source slip is empty -- nothing to move'));
  },
  async clearSlip(x, b) { const s = await x.slip(b.locationId); return !s ? no('slip not found') : s.boat_id ? null : no('that slip is already empty'); },
  async placeBoatInSlip(x, b) { return freeSlip(await x.slip(b.toLocationId)) || (await x.boat(b.boatId) ? null : no('boat not found')); },
  updateBoat: boatThere('id'),
  async addBoat(x, b) {
    const bad = named(b); if (bad) return bad;
    const id = new RegExp('^b' + UUID, 'i').test(str(b.boatId)) ? str(b.boatId) : x.takeId('b');
    if (await x.one('select 1 from boat where id = $1', [id])) return { answer: { ok: true, id } };
    // The phone made up ids for the boat and a new owner, so it can show them with no signal.
    const c = str(b.customerId), known = await x.one('select * from customer where id = $1', [c]), flat = v => str(v).toLowerCase().replace(/[^a-z0-9]/g, '');
    const mine = known ? !known.deleted_at && flat(known.display_name) === flat(b.owner) : new RegExp('^c' + UUID, 'i').test(c);
    x.result = { id, customerId: mine ? c : clip(b.owner || '', 80) ? x.takeId('c') : '' };
  },
  async logBoatLocation(x, b) { if (!b.boatId) return no('boatId required'); return boatThere('boatId')(x, b); },
  async addBoatNote() {},
  updateBoatNote: there('boat_note', 'note not found', b => b.noteId),
  deleteBoatNote: there('boat_note', 'note not found', b => b.noteId)
};
const entry = async (x, id) => { const t = await x.task(id); if (!t || !t.recorded || t.recorded.deleted) return no('entry not found'); };
const estimate = async (x, id) => x.one('select * from estimate where id = $1', [str(id)]);
const officeCheck = {
  adminEditEntry: (x, d) => entry(x, d.taskId || d.id), adminDeleteEntry: (x, id) => entry(x, id),
  adminDeletePhoto: (x, id) => crewCheck.deletePhoto(x, { photoId: id }), adminDeletePart: (x, id) => crewCheck.deletePart(x, { partId: id }),
  async adminAddLocation(x, d) { if (!str(d.id).trim()) return no('The slip needs a name.'); if (await x.slip(d.id)) return no('There is already a slip with that name.'); },
  async adminDeleteLocation(x, id) { if (!await x.slip(id)) return no('slip not found'); },
  adminMoveBoat: crewCheck.moveBoat, adminClearSlip: crewCheck.clearSlip, adminPlaceBoatInSlip: crewCheck.placeBoatInSlip,
  async adminSetSlipOutOfOrder(x, d) {
    if (!d || !d.locationId) return no('locationId required');
    const s = await x.slip(d.locationId);
    return !s ? no('slip not found') : d.outOfOrder && s.boat_id ? no('That slip has a boat in it. Move the boat out first.') : null;
  },
  async adminGenerateSlips(x, n) {
    if (!(Number(n) >= 0 && Number(n) <= 500)) return no('That count is not a number.');
    x.slips = Number((await x.one("select count(*) n from spot where kind = 'slip' and deleted_at is null")).n);
  },
  async adminAssignWorkOrder(x, d) { if (d.locationId && !await x.slip(d.locationId)) return no('slip not found'); return boatThere('boatId')(x, d); },
  adminDeleteWorkOrder: (x, id) => boatThere('id')(x, { id }),
  async adminNumberWork(x, d) {
    const number = str((d || {}).workOrder).trim();
    if (!number) return no('Type a work order number.');
    if (!await x.boat(d.boatId)) return no('boat not found');
    const old = await x.findWo(d.boatId, number);
    if (old && old.billed_at) return no('That work order is already marked billed for this boat. Use a new number.');
    const n = await x.one(`select (select count(*) + count(*) filter (where t.recorded is not null and not t.recorded ? 'deleted' and t.completed_at is not null) from task t where t.work_order_id = w.id and t.deleted_at is null)
      + (select count(*) from part_usage p where p.work_order_id = w.id and p.deleted_at is null) as n from work_order w where w.boat_id = $1 and w.number is null and w.billed_at is null order by w.opened_at limit 1`, [d.boatId]);
    x.count = Number((n || {}).n || 0);
    if (!x.count) return no('This boat has no work waiting for a number.');
  },
  adminSetBilled: boatThere('boatId'),
  adminUpdateTask: crewCheck.updateTask,
  async adminDeleteTask(x, id) { const t = await x.task(id); if (!t || t.completed_at) return no('task not found'); },
  async adminAddEmployee(x, name) { if (!str(name).trim()) return no('The name is missing.'); },
  adminUpdateCustomer: there('customer', 'customer not found', d => d.id),
  async adminDeleteCustomer(x, id) {
    const n = Number((await x.one('select count(*) n from boat_owner o join boat b on b.id = o.boat_id where o.customer_id = $1 and o.to_at is null and b.deleted_at is null', [str(id)])).n);
    return n ? no('This customer still has ' + n + ' boat(s) on file. Remove those first.') : there('customer', 'customer not found', i => i)(x, id);
  },
  async adminCheckBoat(x, d) { return named(d || {}) || boatThere('id')(x, d); },
  adminUpdateBoat: boatThere('id'),
  async adminDeleteBoat(x, id) { return await x.inSlip(str(id)) ? no('This boat is currently assigned to a slip. Move it out first.') : boatThere('id')(x, { id }); },
  async adminDismissQBImport(x, id) { if (!await estimate(x, id)) return no('import not found'); },
  async adminMarkQBImportUsed(x, id) { if (!await estimate(x, id)) return no('import not found'); },
  async adminUpdateQBImport(x, id, ch) {
    const e = await estimate(x, id);
    if (!e) return no('import not found');
    if (e.status !== 'pending') return no('this estimate was already posted or deleted');
    if (!str((ch || {}).rawCustomerName).trim()) return no('customer name is required');
    if (!(Array.isArray(ch.lineItems) ? ch.lineItems : []).some(li => li && str(li.name || '').trim())) return no('at least one task is required');
  }
};
// What goes back besides ok. A page reads these.
const first = p => x => ({ id: (x.made[p] || [])[0] });
const answers = {
  addTask: first('t'), adminAddTask: first('t'), adminAddCustomer: first('c'), adminAddBoat: first('b'),
  addPart: x => ({ partId: x.made.pt[0] }), addBoatNote: x => ({ noteId: x.made.bn[0] }), combineParts: x => ({ mergeId: x.made.pm[0] }),
  savePierSegment: (x, b) => ({ pierId: b.pierId || x.made.pier[0] }),
  uploadPhoto: x => ({ photoId: x.made.ph[0], url: 'photo/' + x.made.ph[0] }),
  async addBoat(x) { const o = await x.one('select customer_id from boat_owner where boat_id = $1 and to_at is null', [x.result.id]); return { id: x.result.id, customerId: o ? o.customer_id : '' }; },
  async clockOut(x, b) {
    const t = await x.task(b.taskId), n = Number((await x.one('select count(*) n from time_segment where task_id = $1 and ended_at is null', [t.id])).n);
    return t.completed_at ? { completed: true, othersStillRunning: n } : { completed: false, othersStillRunning: n };
  },
  adminNumberWork: x => ({ count: x.count }), resetTestTimers: x => ({ reset: x.count }),
  async adminGenerateSlips(x) { return { created: Number((await x.one("select count(*) n from spot where kind = 'slip' and deleted_at is null")).n) - x.slips }; }
};

// A phone whose clock is far off can't put a tap in the future or years back. What it sent is kept either way.
function sane(body, now) {
  const b = { ...body };
  for (const f of ['at', 'tapAt', 'activeSince', 'segmentEndedAt']) if (b[f] !== undefined) { const t = ms(b[f]); if (t === null || t > now + 5 * MIN || t < now - 60 * DAY) b[f] = new Date(now).toISOString(); }
  return b;
}
const slim = sent => JSON.parse(JSON.stringify(sent, (k, v) => (k === 'key' || k === 'imageData' ? undefined : v)) || '{}');

// Makes one change. req: { who: 'crew' | 'office', action, sent (a body, or the office's list of arguments), device }
// opts: now, mint(prefix) and savePhoto(id, buffer, extension), which the tests and the web server give.
async function change(db, req, opts = {}) {
  const isOffice = req.who === 'office', handlers = isOffice ? office : crew, action = str(req.action), now = opts.now || Date.now();
  if (!Object.hasOwn(handlers, action) || ['logEntry', 'adminMoveTask'].includes(action)) return no(isOffice ? 'unknown op' : 'unknown action');
  const sent = slim(req.sent), opId = isOffice ? '' : str(req.sent.opId).replace(/[^\w.:-]/g, '').slice(0, 60);
  const args = isOffice ? sent : [{ ...sane(req.sent, now), opId: opId || null }];
  await db.query('begin');
  try {
    if (opId) {
      const before = (await db.query('select result from answer where op_id = $1', [opId])).rows[0];
      if (before) { await db.query('commit'); return before.result; }
      if ((await db.query('select 1 from op_seen where op_id = $1', [opId])).rows[0]) { await db.query('commit'); return { ok: true }; } // it came in through the Sheet
    }
    const x = new Live(db, { at: new Date(now).toISOString(), who: req.who, action, opId, ids: [] }, opts.mint), check = (isOffice ? officeCheck : crewCheck)[action];
    const stop = check && await check(x, ...args);
    if (stop && stop.error) {
      await db.query('rollback');
      if (!isOffice) await refuse(db, req, sent, stop.error, now);
      return stop;
    }
    let result = stop && stop.answer;
    if (!result) {
      x.result = x.result || {};
      await handlers[action](x, ...args);
      if (x.problems.length) throw new Error(x.problems.map(p => p.kind + ': ' + p.detail).join('; '));
      result = { ok: true, ...(answers[action] ? await answers[action](x, ...args) : {}) };
      if (action === 'uploadPhoto') {
        const name = opts.savePhoto(result.photoId, Buffer.from(args[0].imageData, 'base64'), PHOTO_TYPES[str(args[0].mimeType || 'image/jpeg').toLowerCase()]);
        await x.q('update photo set storage_key = $2 where id = $1', [result.photoId, name]);
      }
      if (opId && req.device) await x.q('update tap set device = $2 where op_id = $1', [opId, String(req.device)]);
      await audit(x, x.line, sent, isOffice ? {} : args[0]);
    }
    if (opId) await x.q('insert into answer (op_id, at, result) values ($1, $2, $3)', [opId, x.at, JSON.stringify(result)]);
    await x.q("insert into sync_state values ('live', '1') on conflict (key) do update set value = (sync_state.value::bigint + 1)::text");
    await db.query('commit');
    return result;
  } catch (err) { await db.query('rollback'); throw err; }
}
const refuse = (db, req, sent, error, now) => db.query(`insert into refused (at, device_id, person, action, op_id, error, body) select $1, $2, $3, $4, $5, $6, $7
  where $5 = '' or not exists (select 1 from refused where op_id = $5)`, [new Date(now), req.device || null, clip(sent.employee, 60), str(req.action), str(sent.opId), error, JSON.stringify(slim(sent))]);
module.exports = { change, refuse, slim, PHOTO_TYPES };

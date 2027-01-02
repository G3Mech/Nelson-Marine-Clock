'use strict';
// One line of the Change List in, the same change made here, by this server's own rules.
const { randomUUID } = require('crypto');
const { Base } = require('./base');
const { addTap, retime, correct } = require('./time');
const parts = require('./parts');
const { str, ms, date, int, num, woKey, clip, feet, tapped } = require('./text');
const TEST_BOAT = 'b999';
const noQuote = s => s.replace(/^'(?=[=+@-])/, '');
const sameName = s => str(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// ---------- clocks and jobs ----------
const clock = kind => async (x, b) => {
  const t = await x.task(b.taskId), e = await x.emp(b.employee);
  if ((!t || !e) && x.result && x.result.error) return; // the Sheet turned it away too
  if (!t || !e) return x.problem(t ? 'a tap with no name' : 'job not found', b.taskId, b.taskId);
  const at = ms(b.at) || +x.at;
  const p = kind === 'done' || kind === 'stop' ? { ...(b.startedAt ? { from: ms(b.startedAt) } : {}), ...(b.note ? { note: clip(b.note, 500) } : {}) } : {};
  await addTap(x, { op: b.opId, kind, task: t.id, emp: e, at, p });
  await finish(x, await retime(x), b.employee, at);
};
// A job that was just finished takes the parts being held for it.
async function finish(x, changed, who, at) {
  for (const c of changed) if (c.finished) {
    const t = await x.one('select t.completed_at, e.name from task t left join employee e on e.id = t.completed_by where t.id = $1', [c.id]);
    await parts.installHeld(x, c.id, t.name || who || '', +t.completed_at || at);
  }
}
async function updateTask(x, b) {
  const t = await x.task(b.taskId || b.id);
  if (!t) return x.problem('job not found', b.taskId || b.id, b.taskId || b.id);
  if (!t.completed_at) {
    const ch = { name: b.name, note: b.note, billing_basis: b.billMode, priority: b.priority === undefined ? undefined : num(b.priority) };
    for (const f of Object.keys(ch)) if (ch[f] !== undefined) await x.q(`update task set ${f} = $2 where id = $1`, [t.id, ch[f]]);
  }
  if (b.status === undefined) return;
  const at = tapped(b, +x.at), end = ms(b.segmentEndedAt) || +x.at;
  if (b.status === 'done') await addTap(x, { op: b.opId, kind: 'complete', task: t.id, at, p: { end, by: await x.emp(b.employee) } });
  else await addTap(x, { op: b.opId, kind: 'set', task: t.id, at, p: { status: str(b.status), end, who: b.status === 'active' ? await x.emp(b.activeEmployee) : null } });
  await finish(x, await retime(x), b.employee, at);
}
async function openJobs(x, boatId) { return x.q('select * from task where boat_id = $1 and completed_at is null and deleted_at is null order by sort_order, created_at, id', [boatId]); }
async function newJob(x, j) {
  const id = x.takeId('t');
  await x.q(`insert into task (id, boat_id, work_order_id, name, sort_order, billing_basis, priority, est_minutes, source, created_by, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [id, str(j.boatId), j.wo, str(j.name), j.order, j.billMode || 'timed', num(j.priority) || 2, num(j.estimateMin) || null, j.source, await x.emp(j.employee), new Date(j.at)]);
  return id;
}
const addTask = source => async (x, b) => {
  const boat = await x.boat(b.boatId), open = await openJobs(x, str(b.boatId));
  const wo = boat ? boat.current_work_order_id || (await x.blankWo(boat.id)).id : null;
  await newJob(x, { ...b, wo, source, order: open.length + 1, at: tapped(b, +x.at) });
  if (boat) await x.woStatus(boat.id);
};
async function removeJobs(x, jobs, kind) {
  for (const t of jobs) {
    await addTap(x, { kind, task: t.id, at: +x.at });
    if (kind === 'delete') await x.q('update task set deleted_at = $2 where id = $1', [t.id, x.at]);
  }
  if (jobs.length) { await retime(x); for (const b of new Set(jobs.map(t => t.boat_id))) await x.woStatus(b); }
}
async function deleteTask(x, b) { const t = await x.task(b.taskId || b.id); if (t) await removeJobs(x, [t], 'delete'); else x.problem('job not found', b.taskId || b.id, b.taskId || b.id); }
async function reorderTasks(x, b) { for (const [i, id] of (b.orderedIds || []).entries()) await x.q('update task set sort_order = $2 where id = $1 and completed_at is null', [str(id), i + 1]); }
async function resetTestTimers(x, b) {
  const jobs = await openJobs(x, TEST_BOAT);
  for (const t of jobs) { await addTap(x, { kind: 'reset', task: t.id, at: +x.at }); await x.q('update task set earlier_ms = 0 where id = $1', [t.id]); }
  if (jobs.length) await retime(x);
}
async function startedEarlier(x, b) {
  const t = await x.task(b.taskId), e = await x.emp(b.employee);
  if (!t || !e) return x.problem('job not found', b.taskId, b.taskId);
  await addTap(x, { op: b.opId, kind: 'earlier', task: t.id, emp: e, at: tapped({ tapAt: b.tapAt }, +x.at), p: { to: ms(b.startedAt), note: clip(b.note, 500) } });
  await retime(x);
}

// ---------- work orders ----------
async function assignWorkOrder(x, d) {
  const boat = await x.boat(d.boatId);
  if (!boat) return x.problem('boat not found', d.boatId, d.boatId);
  if (d.locationId) await intoSlip(x, boat.id, str(d.locationId)); else if (await x.inSlip(boat.id)) await x.putOnLand(boat.id);
  await x.setCurrent(boat.id, d.workOrder);
  const open = await openJobs(x, boat.id), list = d.tasks || [], keep = new Set(list.filter(t => t && t.keepId).map(t => str(t.keepId)));
  await removeJobs(x, open.filter(t => !keep.has(t.id)), 'archive');
  const wo = woKey(d.workOrder) ? (await x.numberBlank(boat.id, d.workOrder)).id : (await x.blankWo(boat.id)).id;
  let n = 0; const used = new Set(), here = new Set(open.map(t => t.id));
  for (const t of list) {
    if (t.keepId) { const k = str(t.keepId); if (!here.has(k) || used.has(k)) continue; used.add(k); await x.q('update task set sort_order = $2 where id = $1', [k, ++n]); }
    else await newJob(x, { ...t, boatId: boat.id, wo, source: 'admin', employee: '', order: ++n, at: +x.at });
  }
  await x.woStatus(boat.id);
}
async function deleteWorkOrder(x, boatId, number) {
  const boat = await x.boat(boatId), all = number === undefined || number === null;
  if (!boat) return x.problem('boat not found', boatId, boatId);
  const wos = Object.fromEntries((await x.q('select id, number from work_order where boat_id = $1', [boat.id])).map(w => [w.id, w.number]));
  const is = id => all || woKey(wos[id]) === woKey(number);
  if (is(boat.current_work_order_id)) await x.setCurrent(boat.id, '');
  await removeJobs(x, (await openJobs(x, boat.id)).filter(t => is(t.work_order_id)), 'delete');
}
async function numberWork(x, d) {
  const boat = await x.boat(d.boatId), number = str(d.workOrder).trim();
  if (!boat) return x.problem('boat not found', d.boatId, d.boatId);
  const blank = (await x.blankWo(boat.id)).id, open = (await openJobs(x, boat.id)).some(t => t.work_order_id === blank);
  const wo = await x.numberBlank(boat.id, number);
  if (open && !boat.current_work_order_id) await x.q('update boat set current_work_order_id = $2 where id = $1', [boat.id, wo.id]);
  await x.woStatus(boat.id);
}
async function setBilled(x, d) {
  const boat = await x.boat(d.boatId), number = str(d.workOrder).trim(), key = woKey(number);
  if (!boat) return x.problem('boat not found', d.boatId, d.boatId);
  let wo = key ? await x.findWo(boat.id, number) : null;
  if (d.billed) {
    const again = key ? null : await x.one('select max(billed_at) at from work_order where boat_id = $1 and number is null', [boat.id]);
    wo = wo || (key ? await x.newWo(boat.id, number) : await x.blankWo(boat.id));
    const open = (await openJobs(x, boat.id)).filter(t => t.work_order_id === wo.id);
    const current = !!key && !open.length && boat.current_work_order_id === wo.id;
    await x.q('update work_order set billed_at = $2, billed_before = $3, was_current = $4 where id = $1', [wo.id, x.at, again ? again.at : wo.billed_at, current || wo.was_current]);
    if (current) await x.setCurrent(boat.id, '');
    if (!key) { // the bill covers what was finished; the rest waits for the next one
      const later = await x.q(`select p.id from part_usage p where p.work_order_id = $1 and coalesce(p.task_id, '') <> '' and not exists (select 1 from task t where t.id = p.task_id and t.completed_at is not null and t.deleted_at is null)`, [wo.id]);
      if (open.length || later.length) {
        const next = await x.newWo(boat.id, null);
        await x.q('update task set work_order_id = $2 where id = any($1)', [open.map(t => t.id), next.id]);
        await x.q('update part_usage set work_order_id = $2 where id = any($1)', [later.map(p => p.id), next.id]);
      }
    }
    const who = await x.emp('Office');
    await x.q(`insert into billed_line (work_order_id, task_id, what, qty, approved_by, billed_at) select $1, t.id, case when t.billing_basis = 'complete' then 'flat fee' else 'labor' end,
        round((tt.ms - coalesce((select sum(b.qty) * 3600000 from billed_line b where b.task_id = t.id and b.voided_at is null), 0)) / 3600000.0, 4), $2, $3
      from task t join task_time tt on tt.task_id = t.id where t.work_order_id = $1 and t.completed_at is not null and t.deleted_at is null`, [wo.id, who, x.at]);
    await x.q(`insert into billed_line (work_order_id, task_id, part_usage_id, what, qty, approved_by, billed_at) select $1, null, p.id, 'part', p.qty, $2, $3 from part_usage p where p.work_order_id = $1 and p.deleted_at is null
      and not exists (select 1 from billed_line b where b.part_usage_id = p.id and b.voided_at is null)`, [wo.id, who, x.at]);
  } else {
    if (!key) wo = await x.one('select * from work_order where boat_id = $1 and number is null and billed_at is not null order by billed_at desc limit 1', [boat.id]);
    if (!wo || !wo.billed_at) return;
    if (wo.was_current && !boat.current_work_order_id) await x.q('update boat set current_work_order_id = $2 where id = $1', [boat.id, wo.id]);
    await x.q('update billed_line set voided_at = $2 where work_order_id = $1 and billed_at >= $3 and voided_at is null', [wo.id, x.at, wo.billed_at]);
    await x.q('update work_order set billed_at = billed_before, billed_before = null, was_current = false where id = $1', [wo.id]);
    const split = !key && wo.billed_before && !await x.one('select 1 from work_order where boat_id = $1 and number is null and billed_at = $2 and id <> $3', [boat.id, wo.billed_before, wo.id]);
    if (split) { // loaded as one, though it was billed twice: only the second bill is taken back
      const rest = await x.blankWo(boat.id);
      await x.q('update part_usage p set work_order_id = $2 where work_order_id = $1 and case when coalesce(p.task_id, \'\') = \'\' then p.logged_at > $3 else exists (select 1 from task t where t.id = p.task_id and t.completed_at > $3) end', [wo.id, rest.id, wo.billed_before]);
      await x.q('update task set work_order_id = $2 where work_order_id = $1 and completed_at > $3', [wo.id, rest.id, wo.billed_before]);
    } else if (!key) { // back together with the boat's other unnumbered work
      await x.q('update work_order set billed_at = null where id = $1', [wo.id]);
      for (const o of await x.q('select id from work_order where boat_id = $1 and number is null and billed_at is null and id <> $2', [boat.id, wo.id])) {
        for (const t of ['task', 'part_usage', 'photo', 'billed_line']) await x.q(`update ${t} set work_order_id = $2 where work_order_id = $1`, [o.id, wo.id]);
        await x.q('delete from work_order_status where work_order_id = $1', [o.id]);
        await x.q('delete from work_order where id = $1', [o.id]);
      }
    }
  }
  await x.woStatus(boat.id);
}

// ---------- boats, slips and moves ----------
async function intoSlip(x, boatId, slipId) {
  const there = await x.occupant(slipId);
  if (there && there.boat_id !== boatId) await x.putOnLand(there.boat_id);
  await x.putAt(boatId, slipId);
}
async function moveTo(x, boatId, slipId) {
  const slip = await x.one("select * from spot where id = $1 and kind = 'slip' and deleted_at is null", [slipId]), there = slip && await x.occupant(slip.id);
  if (!slip) return x.problem('slip not found', slipId, slipId);
  if (there || slip.out_of_order) x.problem(there ? 'that slip already has a boat here' : 'that slip is Out of Order here', slipId, slipId);
  await intoSlip(x, boatId, slipId);
}
async function moveBoat(x, b) {
  const from = await x.occupant(str(b.fromLocationId));
  if (!from) return x.problem('no boat in that slip here', b.fromLocationId, b.fromLocationId);
  await moveTo(x, from.boat_id, str(b.toLocationId));
}
async function clearSlip(x, b) { const o = await x.occupant(str(b.locationId)); if (o) await x.putOnLand(o.boat_id); else x.problem('that slip is already empty here', b.locationId, b.locationId); }
async function setOwner(x, boatId, customerId) {
  const cur = await x.one('select * from boat_owner where boat_id = $1 and to_at is null', [boatId]);
  if ((cur ? cur.customer_id : '') === str(customerId)) return;
  if (cur) await x.q('update boat_owner set to_at = greatest(from_at, $2) where id = $1', [cur.id, x.at]);
  if (!customerId) return;
  await x.q('insert into customer (id) values ($1) on conflict do nothing', [str(customerId)]);
  await x.q('insert into boat_owner (boat_id, customer_id, from_at) values ($1, $2, $3)', [boatId, str(customerId), x.at]);
}
async function newBoat(x, id, b) {
  await x.q('insert into boat (id, boat_name, model, loa_text, loa_ft, land_place, added_by, added_at) values ($1, $2, $3, $4, $5, $6, $7, $8)',
    [id, str(b.boatName), str(b.model), str(b.loa), feet(b.loa), str(b.locType), await x.emp(b.by), b.at ? new Date(b.at) : null]);
  await setOwner(x, id, b.customerId);
  await x.putOnLand(id);
}
const ENGINE = { name: 60, serial: 40, hours: 8, hoursAt: 30, year: 4, fuel: 20, cooling: 20, oil: 40, oilQty: 20, coolant: 40, gearOil: 40, gearbox: 60, ratio: 20, shaft: 30, prop: 40, battery: 40, batterySwitch: 60, manual: 400 };
function engineList(list) {
  const rows = (v, max) => (Array.isArray(v) ? v : []).filter(Boolean).slice(0, max);
  return rows(list, 3).map(e => {
    const out = {}, keep = (k, v) => { if (v && v.length) out[k] = v; };
    for (const k of Object.keys(ENGINE)) keep(k, clip(e[k] || '', ENGINE[k]));
    keep('notes', str(e.notes || '').trim().slice(0, 1500));
    keep('parts', rows(e.parts, 40).map(p => ({ what: clip(p.what || '', 60), number: clip(p.number || '', 40) })).filter(p => p.what || p.number));
    keep('service', rows(e.service, 60).map(s => ({ what: clip(s.what || '', 60), date: clip(s.date || '', 10), hours: clip(s.hours || '', 8) })).filter(s => s.what && s.date));
    keep('photos', rows(e.photos, 40).map(id => clip(id, 60)));
    return out;
  }).filter(e => Object.keys(e).some(k => k !== 'hoursAt'));
}
async function saveEngines(x, boatId, list) {
  const old = await x.q('select position, details from boat_engine where boat_id = $1', [boatId]);
  await x.q('delete from boat_engine where boat_id = $1', [boatId]);
  for (const [i, e] of list.entries()) {
    await x.q('insert into boat_engine (boat_id, position, name, serial, year, details) values ($1, $2, $3, $4, $5, $6)', [boatId, i, e.name || null, e.serial || null, e.year || null, JSON.stringify(e)]);
    const was = old.find(o => o.position === i), h = num(str(e.hours).replace(/,/g, ''));
    if (h !== null && (!was || was.details.hours !== e.hours || was.details.hoursAt !== e.hoursAt)) await x.q('insert into engine_hours (boat_id, position, hours, read_at) values ($1, $2, $3, $4)', [boatId, i, h, date(e.hoursAt) || x.at]);
  }
  await x.q('update boat set engine_name = $2 where id = $1', [boatId, list.length ? str(list[0].name) : '']);
}
async function updateBoat(x, b) {
  const boat = await x.boat(b.id);
  if (!boat) return x.problem('boat not found', b.id, b.id);
  const set = (f, v) => x.q(`update boat set ${f} = $2 where id = $1`, [boat.id, v]);
  if (b.model !== undefined) await set('model', str(b.model));
  if (b.boatName !== undefined) await set('boat_name', str(b.boatName));
  if (b.loa !== undefined) { await set('loa_text', str(b.loa)); await set('loa_ft', feet(b.loa)); }
  if (b.thumbnailPhotoId !== undefined) await set('thumbnail_photo_id', str(b.thumbnailPhotoId));
  if (b.currentWorkOrder !== undefined) await x.setCurrent(boat.id, b.currentWorkOrder);
  if (b.engines !== undefined) await saveEngines(x, boat.id, engineList(b.engines));
  else if (b.engine !== undefined) await set('engine_name', clip(b.engine || '', 60));
  if (b.locType !== undefined) { await set('land_place', str(b.locType)); if (!await x.inSlip(boat.id)) await x.putOnLand(boat.id); }
}
async function logMove(x, b) {
  const at = date(b.at) || x.at, who = await x.emp(b.employee);
  await x.q('insert into boat_move (id, boat_id, place, type, slip_id, employee_id, moved_at, recorded_at) values ($1, $2, $3, $4, $5, $6, $7, $8)', [x.takeId('loc'), str(b.boatId), str(b.where), str(b.type), str(b.slipId), who, at, x.at]);
  // The move itself was saved when it arrived. Now there's the time it was tapped, and by whom.
  const cur = await x.one('select * from boat_location where boat_id = $1 and to_at is null', [str(b.boatId)]);
  const to = str(b.type).split('@')[0].replace(/:.*/, '');
  if (!cur || cur.spot_id !== (b.slipId ? str(b.slipId) : 'place:' + to) || cur.moved_by) return;
  const earlier = () => x.one('select * from boat_location where boat_id = $1 and to_at is not null order by to_at desc limit 1', [str(b.boatId)]);
  let before = await earlier();
  // A move is saved in two or three steps. A stop in between, seconds long, wasn't a place it stayed.
  while (before && +before.from_at >= +at && +cur.from_at - +before.from_at < 120000) { await x.q('delete from boat_location where id = $1', [before.id]); before = await earlier(); }
  const from = new Date(Math.min(+cur.from_at, Math.max(+at, before ? +before.from_at : 0)));
  if (before && +before.to_at > +from) await x.q('update boat_location set to_at = $2 where id = $1', [before.id, from]);
  await x.q('update boat_location set from_at = $2, moved_by = $3 where id = $1', [cur.id, from, who]);
}
async function addYardBoat(x, b) {
  const made = (x.result || {}), id = str(made.id);
  if (!id || await x.one('select 1 from boat where id = $1', [id])) return;
  const owner = clip(b.owner || '', 80);
  let customerId = '';
  if (owner) {
    const hit = (await x.q('select id, display_name from customer where deleted_at is null order by id')).filter(c => sameName(owner) && sameName(c.display_name) === sameName(owner));
    customerId = hit.some(c => c.id === made.customerId) ? made.customerId : hit.length ? hit[0].id : str(made.customerId);
    if (!hit.length) await x.q('insert into customer (id, display_name, from_yard) values ($1, $2, $3)', [customerId, owner, id]);
  }
  const land = ['stands', 'trailer', 'pad'].includes(b.locType) ? b.locType : '', at = tapped(b, +x.at);
  await newBoat(x, id, { boatName: clip(b.boatName || '', 60), model: clip(b.model || '', 60), loa: clip(b.loa || '', 12), locType: land, by: b.employee, at, customerId });
  let slip = '';
  if (!land && b.slipId) {
    const s = await x.one("select * from spot where id = $1 and kind = 'slip' and deleted_at is null", [str(b.slipId)]);
    if (s && !s.out_of_order && !await x.occupant(s.id)) { slip = s.id; await x.putAt(id, slip); }
  }
  if (slip || land) await logMove(x, { boatId: id, where: slip ? clip(b.slipName || '', 20) : { stands: 'On stands', trailer: 'Trailer', pad: 'Pad' }[land], type: (slip ? 'slip' : land) + '@none', slipId: slip, employee: b.employee, at: new Date(at) });
}
async function checkBoat(x, b) {
  const boat = await x.boat(b.id), owner = clip(b.owner || '', 80);
  if (!boat) return x.problem('boat not found', b.id, b.id);
  const customers = await x.q('select c.*, k.phone, k.email, k.address from customer c left join customer_contact k on k.customer_id = c.id where c.deleted_at is null order by c.id');
  const cur = await x.one('select customer_id from boat_owner where boat_id = $1 and to_at is null', [boat.id]), was = cur ? cur.customer_id : '', old = customers.find(c => c.id === was);
  // A name the yard typed, with nothing else on it: the office's spelling replaces it.
  const stub = !!old && old.from_yard === boat.id && !old.phone && !old.email && !old.address &&
    !await x.one('select 1 from boat_owner o join boat b on b.id = o.boat_id where o.customer_id = $1 and o.to_at is null and o.boat_id <> $2 and b.deleted_at is null', [was, boat.id]);
  const hits = owner ? customers.filter(c => sameName(owner) && sameName(c.display_name) === sameName(owner)) : [], found = hits.find(c => c.id === was) || hits[0];
  let customerId = '';
  if (found) { customerId = found.id; if (found.id === was && stub) await x.q('update customer set display_name = $2 where id = $1', [was, owner]); }
  else if (owner && stub) { customerId = was; await x.q('update customer set display_name = $2 where id = $1', [was, owner]); }
  else if (owner) { customerId = x.takeId('c'); await x.q('insert into customer (id, display_name) values ($1, $2)', [customerId, owner]); }
  await setOwner(x, boat.id, customerId);
  const loa = clip(b.loa || '', 12);
  await x.q('update boat set model = $2, boat_name = $3, loa_text = $4, loa_ft = $5, checked_at = $6 where id = $1', [boat.id, clip(b.model || '', 60), clip(b.boatName || '', 60), loa, feet(loa), x.at]);
  if (stub && customerId !== was) await x.q('update customer set deleted_at = $2 where id = $1', [was, x.at]);
}
async function saveContact(x, id, b) {
  const has = ['phone', 'phoneType', 'email', 'address'].filter(f => b[f] !== undefined);
  if (!has.length) return;
  await x.q('insert into customer_contact (customer_id) values ($1) on conflict do nothing', [id]);
  for (const f of has) await x.q(`update customer_contact set ${f === 'phoneType' ? 'phone_type' : f} = $2 where customer_id = $1`, [id, str(b[f])]);
}
async function saveEstimateLines(x, id, items) {
  await x.q('delete from estimate_line where estimate_id = $1', [id]);
  for (const [i, li] of (items || []).entries()) await x.q('insert into estimate_line (estimate_id, line, description, hours, qty, amount, bill_mode, raw) values ($1, $2, $3, $4, $5, $6, $7, $8)',
    [id, i, str(li && (li.name || li.description)), num(li && li.hours), num(li && li.quantity), num(li && li.quotedAmount), str(li && li.billModeGuess), JSON.stringify(li)]);
}

const crew = {
  clockIn: clock('start'),
  clockOut: (x, b) => clock(b.done ? 'done' : 'stop')(x, b),
  startedEarlier, updateTask, resetTestTimers, deleteTask, reorderTasks, moveBoat, clearSlip, updateBoat,
  addTask: addTask('mobile'), addBoat: addYardBoat, logBoatLocation: logMove,
  placeBoatInSlip: (x, b) => moveTo(x, str(b.boatId), str(b.toLocationId)),
  ...parts.actions,
  async logEntry(x, b) { x.problem('an old page wrote hours straight to the time sheet', str(b.taskName), b.taskId); },
  async uploadPhoto(x, b) {
    const r = x.result || {}, file = (/[?&]id=([^&]+)/.exec(str(r.url)) || [])[1] || null, t = b.taskId ? await x.task(b.taskId) : null;
    await x.q('insert into photo (id, boat_id, task_id, work_order_id, drive_file_id, caption, taken_by, taken_at) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing',
      [x.takeId('ph'), str(b.boatId), str(b.taskId), t && t.work_order_id, file, str(b.caption), await x.emp(b.employee), new Date(tapped(b, +x.at))]);
  },
  async deletePhoto(x, b) { await x.q('update photo set deleted_at = $2 where id = $1', [str(b.photoId), x.at]); },
  async addBoatNote(x, b) { await x.q('insert into boat_note (id, boat_id, task_id, text, employee_id, at, pinned) values ($1, $2, $3, $4, $5, $6, $7)', [x.takeId('bn'), str(b.boatId), str(b.taskId), str(b.text), await x.emp(b.employee), new Date(tapped(b, +x.at)), !!b.pinned]); },
  async updateBoatNote(x, b) {
    if (b.pinned !== undefined) await x.q('update boat_note set pinned = $2 where id = $1', [str(b.noteId), !!b.pinned]);
    if (b.taskId !== undefined) await x.q('update boat_note set task_id = $2 where id = $1', [str(b.noteId), str(b.taskId)]);
  },
  async deleteBoatNote(x, b) { await x.q('update boat_note set deleted_at = $2 where id = $1', [str(b.noteId), x.at]); },
  async setSlipPosition(x, b) {
    await x.q("update spot set grid_row = null, grid_col = null where kind = 'slip' and grid_row = $1 and grid_col = $2 and id <> $3", [str(b.gridRow), str(b.gridCol), str(b.slipId)]);
    await x.q('update spot set grid_row = $2, grid_col = $3 where id = $1', [str(b.slipId), str(b.gridRow), str(b.gridCol)]);
  },
  async savePierSegment(x, b) {
    const id = b.pierId || x.takeId('pier'), n = v => Math.round(Number(v)) || 1;
    await x.q(`insert into pier (id, label, type, dir, row, col, count, height) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do update
      set label = excluded.label, type = excluded.type, dir = excluded.dir, row = excluded.row, col = excluded.col, count = excluded.count, height = excluded.height`,
      [str(id), str(b.label), ['pier', 'dock', 'label'].includes(b.type) ? b.type : 'pier', b.dir === 'v' ? 'v' : 'h', n(b.row), n(b.col), n(b.count), n(b.height)]);
  },
  async deletePierSegment(x, b) { await x.q('delete from pier where id = $1', [str(b.pierId)]); },
  async importFromQuickBooks(x, b) {
    const old = b.qbNum === undefined ? null : await x.one("select id from estimate where qb_ref = $1 and status = 'pending' order by imported_at limit 1", [str(b.qbNum)]), id = old ? old.id : x.takeId('qbi');
    await x.q(`insert into estimate (id, qb_ref, sent_on, customer_text, status, imported_at) values ($1, $2, $3, $4, 'pending', $5) on conflict (id) do update
      set sent_on = excluded.sent_on, customer_text = excluded.customer_text, imported_at = excluded.imported_at`, [id, str(b.qbNum), str(b.qbDate), str(b.rawCustomerName), x.at]);
    await saveEstimateLines(x, id, b.lineItems);
  }
};
const addSlip = (x, id) => x.q("insert into spot (id, kind, label) values ($1, 'slip', $1) on conflict (id) do update set deleted_at = null, out_of_order = false, grid_row = null, grid_col = null", [str(id)]);
const office = {
  adminEditEntry: (x, d) => correct(x, str(d.taskId || d.id), d),
  adminDeleteEntry: (x, id) => correct(x, str(id), null),
  adminDeletePhoto: (x, id) => crew.deletePhoto(x, { photoId: id }),
  adminDeletePart: (x, id) => crew.deletePart(x, { partId: id }),
  async adminAddLocation(x, d) { await addSlip(x, d.id); if (d.boatId) await intoSlip(x, str(d.boatId), str(d.id)); },
  async adminDeleteLocation(x, id) { const o = await x.occupant(str(id)); if (o) await x.putOnLand(o.boat_id); await x.q('update spot set deleted_at = $2 where id = $1', [str(id), x.at]); },
  adminMoveBoat: moveBoat, adminClearSlip: clearSlip, adminPlaceBoatInSlip: crew.placeBoatInSlip,
  async adminSetSlipOutOfOrder(x, d) { await x.q('update spot set out_of_order = $2 where id = $1', [str(d.locationId), !!d.outOfOrder]); },
  async adminGenerateSlips(x, n) { for (let i = 1; i <= n; i++) if (!await x.one("select 1 from spot where id = $1 and deleted_at is null", ['slip' + i])) await addSlip(x, 'slip' + i); },
  adminAssignWorkOrder: assignWorkOrder, adminDeleteWorkOrder: deleteWorkOrder, adminNumberWork: numberWork, adminSetBilled: setBilled,
  adminAddTask: addTask('admin'), adminUpdateTask: updateTask, adminDeleteTask: (x, id) => deleteTask(x, { id }),
  async adminMoveTask() {}, // the Sheet's version does nothing, and no page uses it
  async adminAddEmployee(x, name) { await x.q('insert into employee (name) values ($1) on conflict (name) do update set active = true', [str(name).trim()]); },
  async adminDeleteEmployee(x, name) { await x.q('update employee set active = false where name = $1', [str(name).trim()]); },
  async adminAddCustomer(x, d) { const id = x.takeId('c'); await x.q('insert into customer (id, display_name) values ($1, $2)', [id, str(d.name)]); await saveContact(x, id, d); },
  async adminUpdateCustomer(x, d) { if (d.name !== undefined) await x.q('update customer set display_name = $2 where id = $1', [str(d.id), str(d.name)]); await saveContact(x, str(d.id), d); },
  async adminDeleteCustomer(x, id) { await x.q('update customer set deleted_at = $2 where id = $1', [str(id), x.at]); },
  adminAddBoat: (x, d) => newBoat(x, x.takeId('b'), { ...d, locType: '' }),
  adminCheckBoat: checkBoat, adminUpdateBoat: updateBoat,
  async adminDeleteBoat(x, id) {
    await removeJobs(x, await openJobs(x, str(id)), 'delete');
    await x.putAt(str(id), null);
    await x.q('update boat set deleted_at = $2 where id = $1', [str(id), x.at]);
  },
  async adminDismissQBImport(x, id) { await x.q("update estimate set status = 'dismissed' where id = $1", [str(id)]); },
  async adminUpdateQBImport(x, id, ch) {
    const items = (Array.isArray(ch.lineItems) ? ch.lineItems : []).slice(0, 100).map(li => { li = li || {}; const a = li.quotedAmount;
      return { name: str(li.name || '').trim().slice(0, 300), billModeGuess: li.billModeGuess === 'complete' ? 'complete' : 'timed', quotedAmount: a === null || a === '' || a === undefined || !Number.isFinite(Number(a)) ? null : Number(a) }; }).filter(li => li.name);
    await x.q('update estimate set customer_text = $2 where id = $1', [str(id), str(ch.rawCustomerName).trim().slice(0, 200)]);
    await saveEstimateLines(x, str(id), items);
  },
  async adminMarkQBImportUsed(x, id) {
    const e = await x.one("update estimate set status = 'used', decided_on = $2 where id = $1 returning *", [str(id), x.at]);
    if (!e || !woKey(e.qb_ref)) return;
    const wo = (await x.q('select id, number from work_order where number is not null order by opened_at desc')).find(w => woKey(w.number) === woKey(e.qb_ref));
    if (wo) await x.q('update estimate set work_order_id = $2 where id = $1', [e.id, wo.id]);
  }
};
// What the Sheet can make more of than the server without it meaning anything.
const LOOSE = new Set(['evt', 'seg']);

// Keeps every change as it was asked for. Customers' contact details are left out.
async function audit(x, line, sent, body) {
  const isOffice = line.who === 'office', kept = JSON.parse(JSON.stringify(sent)), hide = o => { if (o && typeof o === 'object') for (const k of ['phone', 'phoneType', 'email', 'address']) if (k in o) o[k] = '(changed)'; return o; };
  await x.q('insert into audit_event (at, who, employee_id, action, entity_id, op_id, detail) values ($1, $2, $3, $4, $5, $6, $7)', [x.at, line.who, isOffice ? null : await x.emp(sent.employee), line.action,
    str(body.taskId || body.boatId || body.id || (isOffice && typeof sent[0] === 'string' ? sent[0] : isOffice && sent[0] ? sent[0].taskId || sent[0].boatId || sent[0].id : '')), line.opId || null, JSON.stringify(Array.isArray(kept) ? kept.map(hide) : hide(kept))]);
}
// Makes one change, in its own transaction. Returns what didn't fit, if anything.
async function applyLine(client, line) {
  const x = new Base(client, line), isOffice = line.who === 'office', fn = (isOffice ? office : crew)[line.action];
  const sent = JSON.parse(line.sent || '{}'); x.result = JSON.parse(line.result || 'null');
  const body = isOffice ? {} : { ...sent, opId: line.opId || null };
  await client.query('begin');
  try {
    // The Sheet forgets a tap after six hours and can count it twice. This doesn't.
    const twice = line.opId && !isOffice && await x.one('select seq from op_seen where op_id = $1', [line.opId]);
    if (twice) x.problem('sent twice', `${line.action} was already in line ${twice.seq}`, (x.line.ids || []).filter(i => !/^(evt|seg)/.test(i)).join(','));
    else if (x.result && x.result.threw) x.problem('stopped halfway', line.action + ': ' + x.result.threw);
    else if (!Object.hasOwn(isOffice ? office : crew, line.action)) x.problem('unknown change', line.action);
    else {
      await (isOffice ? fn(x, ...sent) : fn(x, body));
      for (const [k, left] of Object.entries(x.ids)) if (!LOOSE.has(k)) for (const id of left) if (!(line.action === 'addBoat')) x.problem('the Sheet made a row the server did not', line.action, id);
    }
    if (line.opId && !isOffice) await x.q('insert into op_seen (op_id, seq, at) values ($1, $2, $3) on conflict do nothing', [line.opId, line.seq, x.at]);
    await audit(x, line, sent, body);
    for (const p of x.problems) await x.q('insert into sync_problem (seq, kind, detail, entity_id) values ($1, $2, $3, $4)', [line.seq, p.kind, p.detail, p.entity]);
    await x.q("insert into sync_state values ('seq', $1) on conflict (key) do update set value = excluded.value", [String(line.seq)]);
    await client.query('commit');
  } catch (err) { await client.query('rollback'); throw err; }
  return x.problems;
}
module.exports = { applyLine, audit, crew, office, engineList, saveEngines, saveEstimateLines, setOwner, randomUUID, int };

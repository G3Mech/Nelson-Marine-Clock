'use strict';
// Puts the server's answers next to the Sheet's, row by row.
const { rows, firstOf, total, names } = require('./load');
const { str, ms, price, woKey } = require('./text');

const MINUTE = 60000;
// How each kind of field is compared. Text: 12 and "12" are the same, and so are blank and missing.
const text = v => { const s = (v instanceof Date ? v.toISOString() : str(v)).trim().replace(/^'(?=[=+@-])/, ''); return s !== '' && Number.isFinite(Number(s)) ? String(Number(s)) : s.replace(/\r\n/g, '\n'); };
const same = {
  text: (a, b) => text(a) === text(b),
  day: (a, b) => day(a) === day(b), // the Sheet keeps "01/02/2027" as a date
  wo: (a, b) => woKey(a) === woKey(b),
  money: (a, b) => price(a) === price(b),
  number: (a, b) => (Number(a) || 0) === (Number(b) || 0),
  time: (a, b) => (ms(a) === null || ms(b) === null ? !a === !b : Math.abs(ms(a) - ms(b)) < 1000),
  saved: (a, b) => (ms(a) === null || ms(b) === null ? !a === !b : Math.abs(ms(a) - ms(b)) < 2 * MINUTE), // stamped on arrival
  length: (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) <= 2000,
  minutes: (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 1.01,
  people: (a, b) => names(a).sort().join() === names(b).sort().join(),
  json: (a, b) => flat(a) === flat(b),
  kept: (a, b) => !text(a) || text(a) === text(b), // the Sheet drops it when a job is reopened
  clocks: (a, b) => a.length === b.length && a.every((s, i) => s[0] === b[i][0] && Math.abs(s[1] - b[i][1]) <= 1500 && Math.abs((s[2] || 0) - (b[i][2] || 0)) <= 1500)
};
const day = v => { const s = str(v).trim(), t = ms(s); return t === null ? s : new Date(t).toLocaleDateString('en-US', { timeZone: /T.*Z$/.test(s) ? 'America/New_York' : undefined }); };
function flat(v) { const sort = o => (Array.isArray(o) ? o.map(sort) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map(k => [k, sort(o[k])])) : o); if (typeof v === 'string') { try { v = JSON.parse(v || '[]'); } catch { return v; } } return JSON.stringify(sort(v || [])); }

const FIELDS = {
  Employees: {},
  Customers: { name: 'text', phone: 'text', phoneType: 'text', email: 'text', address: 'text' },
  Boats: { customerId: 'text', model: 'text', boatName: 'text', loa: 'text', currentWorkOrder: 'wo', thumbnailPhotoId: 'text', place: 'text', addedBy: 'text', checkedAt: 'saved', engine: 'text', engineInfo: 'json' },
  Slips: { boatId: 'text', outOfOrder: 'text', gridRow: 'text', gridCol: 'text' },
  'Pier Layout': { label: 'text', type: 'text', dir: 'text', row: 'text', col: 'text', count: 'text', height: 'text' },
  'Active Tasks': { boatId: 'text', name: 'text', status: 'text', note: 'text', order: 'number', billMode: 'text', priority: 'text', workOrder: 'wo', activeSince: 'time', accumulatedMs: 'length', source: 'text', activeEmployee: 'people', doneRequested: 'people', estimateMin: 'number', createdBy: 'kept', clocks: 'clocks' },
  'Completed Tasks': { boatId: 'text', name: 'text', status: 'text', note: 'text', billMode: 'text', workOrder: 'wo', completedAt: 'saved', accumulatedMs: 'length', source: 'text', employee: 'text', estimateMin: 'number', clocks: 'clocks' },
  'Recorded Times': { employee: 'text', durationMin: 'minutes', workOrder: 'wo', taskName: 'text', segEnd: 'saved' },
  Parts: { taskId: 'text', boatId: 'text', workOrder: 'wo', partName: 'text', partNumber: 'text', supplier: 'text', quantity: 'text', employee: 'text', loggedAt: 'time', listPrice: 'money', fromStock: 'number' },
  'Part Orders': { status: 'text', partName: 'text', partNumber: 'text', supplier: 'text', quantity: 'number', unit: 'text', listPrice: 'money', link: 'text', boatId: 'text', taskId: 'text', requestedBy: 'text', orderedBy: 'text', receivedBy: 'text', usedBy: 'text', partId: 'text' },
  'Parts Inventory': { partName: 'text', partNumber: 'text', supplier: 'text', unit: 'text', inStock: 'number', link: 'text', listPrice: 'money', barcode: 'text' },
  'Part Prices': { partKey: 'text', partNumber: 'text', supplier: 'text', price: 'money', at: 'time', employee: 'text', orderId: 'text' },
  'Stock History': { partKey: 'text', why: 'text', before: 'number', after: 'number', unit: 'text', employee: 'text', boatId: 'text', taskId: 'text' },
  'Part Merges': { toKey: 'text', undone: 'text' },
  'Work Orders': { billedAt: 'saved', wasCurrent: 'text' },
  Photos: { boatId: 'text', taskId: 'text', driveFileId: 'text', caption: 'text', employee: 'text' },
  'Boat Notes': { boatId: 'text', text: 'text', employee: 'text', taskId: 'text', pinned: 'text' },
  'Boat Locations': { boatId: 'text', where: 'text', type: 'text', slipId: 'text', employee: 'text', at: 'time' },
  'QB Pending Imports': { qbNum: 'text', qbDate: 'day', rawCustomerName: 'text', status: 'text', lineItemsJson: 'json' }
};
const PRIVATE = new Set(['name', 'phone', 'phoneType', 'email', 'address', 'rawCustomerName']);

function sheetSide(snap) {
  const T = n => rows(snap.tabs, n), twice = new Set(), out = {};
  const by = (n, id) => { const seen = new Set(); for (const r of T(n)) { const k = str(r[id]); if (k && seen.has(k)) twice.add(n + k); seen.add(k); } return new Map(firstOf(T(n), id).map(r => [str(r[id]), r])); };
  for (const [n, id] of [['Customers', 'customerId'], ['Boats', 'boatId'], ['Slips', 'slipId'], ['Pier Layout', 'pierId'], ['Active Tasks', 'taskId'], ['Completed Tasks', 'taskId'], ['Recorded Times', 'taskId'], ['Parts', 'partId'], ['Part Orders', 'orderId'], ['Parts Inventory', 'partKey'],
    ['Part Prices', 'priceId'], ['Stock History', 'stockId'], ['Part Merges', 'mergeId'], ['Photos', 'photoId'], ['Boat Notes', 'noteId'], ['Boat Locations', 'logId'], ['QB Pending Imports', 'importId']]) out[n] = by(n, id);
  out.Employees = new Map(T('Employees').map(e => [str(e.name).trim(), {}]));
  const slip = {}; for (const s of out.Slips.values()) { if (str(s.boatId) && !slip[str(s.boatId)]) slip[str(s.boatId)] = str(s.slipId); s.outOfOrder = /^(true|yes|1)$/i.test(str(s.outOfOrder).trim()) ? 'yes' : ''; }
  for (const [id, b] of out.Boats) b.place = slip[id] || str(b.locType).trim();
  for (const m of out['Part Merges'].values()) m.undone = str(m.undoneAt) ? 'yes' : '';
  const clocks = {}; for (const s of T('Time Segments')) if (ms(s.startedAt)) (clocks[str(s.taskId)] = clocks[str(s.taskId)] || []).push([str(s.employee).trim(), ms(s.startedAt), s.endedAt ? Math.max(ms(s.startedAt), ms(s.endedAt)) : null]);
  for (const n of ['Active Tasks', 'Completed Tasks']) for (const [id, t] of out[n]) { t.accumulatedMs = total(t); t.clocks = (clocks[id] || []).sort(order); }
  for (const id of out['Active Tasks'].keys()) out['Completed Tasks'].delete(id);
  for (const id of [...out['Recorded Times'].keys()]) if (!out['Completed Tasks'].has(id)) out['Recorded Times'].delete(id); // only finished jobs count
  out['Work Orders'] = new Map(T('Work Orders').filter(w => w.billedAt).map(w => [str(w.boatId) + ' / ' + (woKey(w.workOrder) || 'no number'), { ...w, wasCurrent: woKey(w.workOrder) ? w.wasCurrent : '' }]));
  Object.defineProperty(out, 'twice', { value: twice });
  return out;
}
const order = (a, b) => a[1] - b[1] || (a[2] || 0) - (b[2] || 0) || (a[0] < b[0] ? -1 : 1);

async function serverSide(db) {
  const q = async (sql, id) => new Map((await db.query(sql)).rows.map(r => [str(r[id || 'id']), r])), E = (c, as) => `(select name from employee where id = ${c}) as "${as}"`, out = {};
  out.Employees = await q('select name as id from employee where active');
  out.Customers = await q('select c.id, display_name as name, phone, phone_type as "phoneType", email, address from customer c left join customer_contact k on k.customer_id = c.id where deleted_at is null');
  out.Boats = await q(`select b.id, o.customer_id as "customerId", model, boat_name as "boatName", loa_text as loa, w.number as "currentWorkOrder", thumbnail_photo_id as "thumbnailPhotoId", replace(l.spot_id, 'place:', '') as place, ${E('b.added_by', 'addedBy')}, checked_at as "checkedAt", engine_name as engine,
    (select json_agg(details order by position) from boat_engine e where e.boat_id = b.id) as "engineInfo" from boat b left join boat_owner o on o.boat_id = b.id and o.to_at is null left join work_order w on w.id = b.current_work_order_id left join boat_location l on l.boat_id = b.id and l.to_at is null where b.deleted_at is null`);
  out.Slips = await q(`select s.id, l.boat_id as "boatId", case when out_of_order then 'yes' else '' end as "outOfOrder", grid_row as "gridRow", grid_col as "gridCol" from spot s left join boat_location l on l.spot_id = s.id and l.to_at is null where kind = 'slip' and deleted_at is null`);
  out['Pier Layout'] = await q('select * from pier');
  const clocks = {};
  for (const s of (await db.query('select task_id, e.name, started_at, ended_at from time_segment s join employee e on e.id = s.employee_id')).rows) (clocks[s.task_id] = clocks[s.task_id] || []).push([s.name, +s.started_at, s.ended_at ? +s.ended_at : null]);
  const job = `t.id, t.boat_id as "boatId", t.name, t.status, t.note, t.sort_order as "order", t.billing_basis as "billMode", t.priority, w.number as "workOrder", m.ms as "accumulatedMs", t.source, t.est_minutes as "estimateMin", ${E('t.created_by', 'createdBy')}, ${E('t.completed_by', 'employee')}, t.completed_at as "completedAt", t.recorded, t.lost_clock,
    t.no_name_since, (select string_agg(e.name, ',') from task_person p join employee e on e.id = p.employee_id where p.task_id = t.id and p.done_at is not null) as "doneRequested" from task t join task_time m on m.task_id = t.id left join work_order w on w.id = t.work_order_id where t.deleted_at is null`;
  out['Active Tasks'] = await q(`select ${job} and t.completed_at is null`); out['Completed Tasks'] = await q(`select ${job} and t.completed_at is not null`);
  for (const t of out['Active Tasks'].values()) {
    t.clocks = (clocks[t.id] || []).sort(order); const on = t.clocks.filter(c => c[2] === null);
    t.activeSince = on.length ? new Date(Math.min(...on.map(c => c[1]))) : t.no_name_since; t.activeEmployee = on.map(c => c[0]).join(',');
  }
  out['Recorded Times'] = new Map();
  for (const t of out['Completed Tasks'].values()) { t.clocks = (clocks[t.id] || []).sort(order); if (t.recorded && !t.recorded.deleted) out['Recorded Times'].set(t.id, { taskName: t.name, ...t.recorded, workOrder: t.workOrder }); }
  out.Parts = await q(`select u.id, task_id as "taskId", u.boat_id as "boatId", w.number as "workOrder", name as "partName", u.number as "partNumber", supplier, qty_text as quantity, ${E('logged_by', 'employee')}, logged_at as "loggedAt", unit_cost as "listPrice", from_stock as "fromStock" from part_usage u left join work_order w on w.id = u.work_order_id where deleted_at is null`);
  out['Part Orders'] = await q(`select id, status, name as "partName", number as "partNumber", supplier, qty as quantity, uom as unit, unit_cost as "listPrice", link, boat_id as "boatId", task_id as "taskId", ${E('requested_by', 'requestedBy')}, ${E('ordered_by', 'orderedBy')}, ${E('received_by', 'receivedBy')}, ${E('used_by', 'usedBy')}, part_usage_id as "partId" from part_order`);
  out['Parts Inventory'] = await q(`select key as id, name as "partName", number as "partNumber", usual_supplier as supplier, uom as unit, in_stock as "inStock", link, cost as "listPrice", (select string_agg(code, ',' order by c.id) from part_code c where c.part_id = p.id) as barcode from part p where listed and merged_into is null`);
  out['Part Prices'] = await q(`select r.id, p.key as "partKey", r.number as "partNumber", r.supplier, r.price, r.at, ${E('r.employee_id', 'employee')}, order_id as "orderId" from part_price r join part p on p.id = r.part_id`);
  out['Stock History'] = await q(`select r.id, p.key as "partKey", why, before, after, r.uom as unit, ${E('r.employee_id', 'employee')}, boat_id as "boatId", task_id as "taskId" from stock_move r join part p on p.id = r.part_id`);
  out['Part Merges'] = await q(`select id, to_key as "toKey", case when undone_at is null then '' else 'yes' end as undone from part_merge`);
  out.Photos = await q(`select id, boat_id as "boatId", task_id as "taskId", drive_file_id as "driveFileId", caption, ${E('taken_by', 'employee')} from photo where deleted_at is null`);
  out['Boat Notes'] = await q(`select id, boat_id as "boatId", text, ${E('employee_id', 'employee')}, task_id as "taskId", case when pinned then 'yes' else '' end as pinned from boat_note where deleted_at is null`);
  out['Boat Locations'] = await q(`select id, boat_id as "boatId", place as where, type, slip_id as "slipId", ${E('employee_id', 'employee')}, moved_at as at from boat_move`);
  out['QB Pending Imports'] = await q(`select id, qb_ref as "qbNum", sent_on as "qbDate", customer_text as "rawCustomerName", status, (select json_agg(raw order by line) from estimate_line l where l.estimate_id = e.id) as "lineItemsJson" from estimate e`);
  out['Work Orders'] = new Map((await db.query(`select boat_id, number, billed_at as "billedAt", case when was_current then 'yes' else '' end as "wasCurrent" from work_order where billed_at is not null order by billed_at`)).rows.map(w => [w.boat_id + ' / ' + (woKey(w.number) || 'no number'), w]));
  return out;
}

const show = (tab, f, v) => (PRIVATE.has(f) && /Customers|QB/.test(tab) ? (v ? '(hidden)' : '(blank)') : f === 'clocks' ? (v || []).map(c => `${c[0]} ${new Date(c[1]).toISOString().slice(5, 16)} to ${c[2] ? new Date(c[2]).toISOString().slice(11, 16) : 'running'}`).join('; ') : str(v instanceof Date ? v.toISOString() : typeof v === 'object' && v ? JSON.stringify(v) : v).slice(0, 120));

async function compare(db, snap) {
  const a = sheetSide(snap), b = await serverSide(db), found = [];
  for (const [tab, fields] of Object.entries(FIELDS)) {
    for (const id of new Set([...a[tab].keys(), ...b[tab].keys()])) {
      const s = a[tab].get(id), v = b[tab].get(id);
      if (!s || !v) { found.push({ tab, id, field: '', sheet: s ? 'there' : 'missing', server: v ? 'there' : 'missing', about: str((s || v).partKey || (s || v).name && tab !== 'Customers' && (s || v).name || (s || v).partName || '') }); continue; }
      for (const [f, kind] of Object.entries(fields)) if (!same[kind](s[f], v[f])) found.push({ tab, id, field: f, sheet: show(tab, f, s[f]), server: show(tab, f, v[f]), raw: [s[f], v[f]] });
    }
  }
  return explain(db, found, a, b);
}

// Differences with a known reason are kept apart from the ones someone should look at.
async function explain(db, found, a, b) {
  const q = async sql => (await db.query(sql)).rows;
  const twice = new Set((await q("select entity_id from sync_problem where kind = 'sent twice'")).flatMap(r => names(r.entity_id)));
  const crossed = new Set(), close = new Set(), last = {}; // jobs whose taps arrived in a different order than they were tapped
  for (const t of await q("select task_id, employee_id, tapped_at, kind from tap where employee_id is not null and not (payload ? 'imported') order by id")) {
    const at = +t.tapped_at, list = last[t.employee_id] = last[t.employee_id] || [];
    for (const p of list) if (p.at > at) for (const id of [p.task, t.task_id]) (p.at - at > MINUTE ? crossed : close).add(id);
    list.push({ at, task: t.task_id });
  }
  // The Sheet remembers only the last two bills for a boat's unnumbered work, so it runs out of them sooner.
  const bills = {}, forgot = new Set();
  for (const e of await q("select detail from audit_event where action = 'adminSetBilled' and sheet_id is null order by id")) {
    const d = [].concat(e.detail)[0] || {}, id = str(d.boatId), [now, before] = bills[id] || ['?', '?'];
    if (!woKey(d.workOrder)) bills[id] = d.billed ? ['yes', now] : [before, ''];
    if (bills[id] && bills[id][0] === '') forgot.add(id);
  }
  const CLOCK = new Set(['status', 'order', 'activeSince', 'accumulatedMs', 'activeEmployee', 'doneRequested', 'clocks', 'completedAt', 'employee', 'durationMin', 'segEnd']);
  const LAST_TWO = 'the Sheet remembers only the last two bills, and both were taken back';
  const why = d => {
    if (twice.has(d.id) && d.server === 'missing') return 'the same tap was sent twice and the Sheet counted it twice';
    if (a.twice.has(d.tab + d.id)) return 'the Sheet has two rows with this id';
    const row = a[d.tab].get(d.id) || b[d.tab].get(d.id) || {};
    if (row.partKey && a.twice.has('Parts Inventory' + row.partKey)) return 'the Sheet has this part in the inventory twice';
    if (d.raw && /^\d{4}-\d\d-\d\dT/.test(str(d.raw[0])) && str(d.raw[1]) && !/^\d{4}-\d\d-\d\dT/.test(str(d.raw[1])) && FIELDS[d.tab][d.field] === 'text') return 'the Sheet read it as a date';
    if (d.field === 'barcode' && names(d.sheet).every(c => names(d.server).includes(c))) return 'the Sheet forgets a barcode when combined parts are taken apart';
    if (d.tab === 'Work Orders' && d.sheet === 'missing' && / \/ no number$/.test(d.id) && forgot.has(d.id.split(' / ')[0])) return LAST_TWO;
    if (d.field === 'workOrder' && !str(d.server) && forgot.has(str(row.boatId))) return LAST_TWO; // it numbers that billed work again
    if (!/Tasks|Recorded/.test(d.tab)) return null;
    const v = b['Completed Tasks'].get(d.id) || b['Active Tasks'].get(d.id);
    const time = CLOCK.has(d.field) || (!d.field && (b['Completed Tasks'].has(d.id) || b['Active Tasks'].has(d.id)) && (a['Completed Tasks'].has(d.id) || a['Active Tasks'].has(d.id)));
    if (!time) return null;
    if (d.field === 'activeEmployee' && v && same.clocks((a['Active Tasks'].get(d.id) || {}).clocks || [], v.clocks)) return 'the office changed a name while the clock ran, and the Sheet still shows the old one';
    if (v && v.lost_clock) return 'the job was replaced while a clock was running, and the Sheet dropped that time';
    if (d.tab === 'Completed Tasks' && d.field === 'clocks' && / running/.test(d.sheet)) return 'the Sheet left a clock running on a job that was replaced';
    if (crossed.has(d.id)) return 'taps arrived late and out of order; the server puts them in the order they were tapped';
    if (close.has(d.id) && (d.field === 'clocks' || (d.raw && Math.abs((ms(d.raw[0]) || Number(d.raw[0]) || 0) - (ms(d.raw[1]) || Number(d.raw[1]) || 0)) <= 2 * MINUTE))) return 'two taps less than a minute apart';
    return null;
  };
  const differences = [], explained = [];
  for (const d of found) { const reason = why(d); delete d.raw; if (reason) explained.push({ ...d, reason }); else differences.push(d); }
  return { differences, explained, counts: { jobsFinished: b['Completed Tasks'].size, rows: Object.values(a).reduce((n, m) => n + m.size, 0) } };
}
module.exports = { compare };

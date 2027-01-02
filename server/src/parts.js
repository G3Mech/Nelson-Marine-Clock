'use strict';
// Parts: what went on which job, orders, the inventory count, prices.
const { str, ms, price, partKey, sameSupplier, qty, round2, webLink, tapped } = require('./text');
const OPEN = ['toorder', 'ordered', 'held', 'stock'];
const iso = d => new Date(d).toISOString();
const asPart = r => ({ partName: r.name, partNumber: r.number, supplier: r.supplier });
const rowKey = r => partKey(asPart(r));

// Puts a part in the inventory if it isn't there, and saves changes to it.
async function note(x, p, changes) {
  const made = await x.part(p);
  if (!made) return null;
  if (!made.listed) await x.q("update part set listed = true, name = $2, number = $3, usual_supplier = $4, uom = '', in_stock = 0, link = '', cost = null, updated_at = $5 where id = $1", [made.id, str(p.partName), str(p.partNumber), str(p.supplier), x.at]);
  return changes ? set(x, 'part', made.id, { ...changes, updated_at: x.at }) : x.one('select * from part where id = $1', [made.id]);
}
function set(x, table, id, changes) {
  const k = Object.keys(changes);
  return k.length ? x.one(`update ${table} set ${k.map((f, i) => f + ' = $' + (i + 2)).join(', ')} where id = $1 returning *`, [id, ...k.map(f => changes[f])]) : null;
}
async function logStock(x, p, before, after, unit, how) {
  before = Number(before) || 0; after = Number(after) || 0;
  if (before === after) return;
  const part = await x.part(p);
  await x.q('insert into stock_move (id, part_id, at, why, before, after, uom, employee_id, supplier, boat_id, task_id, note) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)',
    [x.takeId('sh'), part.id, new Date(how.at || x.at), how.why, before, after, unit || '', await x.emp(how.employee), str(p.supplier), str(p.boatId), str(p.taskId), str(how.note)]);
}
// Never below zero, and never mixes units. Returns how much it really moved.
async function changeStock(x, p, delta, unit, how) {
  unit = unit || '';
  if (!delta) return 0;
  const item = await x.item(partKey(p)), have = item ? Number(item.in_stock) : 0;
  if (have > 0 && item.uom !== unit) return 0;
  if (delta < 0 && have <= 0) return 0;
  const next = round2(Math.max(0, have + delta));
  await note(x, p, { in_stock: next, uom: unit });
  await logStock(x, p, have, next, unit, how);
  return next - have;
}
async function usual(x, p) { const item = await x.item(partKey(p)); return !item || sameSupplier(item.usual_supplier, p.supplier); }

// Keeps every price with its date. True when this one is now the newest.
async function logPrice(x, p, value, how) {
  const cost = price(value), key = partKey(p);
  if (!cost || !key) return false;
  const part = await x.part(p), at = ms(how.at);
  const mine = (await x.q('select * from part_price where part_id = $1 order by n', [part.id])).filter(r => sameSupplier(r.supplier, p.supplier));
  if (how.firstOnly && mine.length) return false;
  const newest = mine.every(r => +r.at <= at), same = how.orderId ? mine.filter(r => r.order_id === how.orderId).pop() : null;
  if (same && Number(same.price) === cost) return newest;
  if (same && Math.abs(at - +same.at) < 3600000) { await set(x, 'part_price', same.id, { price: cost, at: new Date(at), employee_id: await x.emp(how.employee) }); return newest; }
  await x.q('insert into part_price (id, part_id, name, number, supplier, price, at, employee_id, order_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
    [x.takeId('pp'), part.id, str(p.partName), str(how.number || p.partNumber), str(p.supplier), cost, new Date(at), await x.emp(how.employee), str(how.orderId)]);
  return newest;
}

// A part goes on a job: off the shelf, and its first price is kept.
async function use(x, p, wo, at) {
  const id = x.takeId('pt'), q = qty(p.quantity);
  const took = -await changeStock(x, p, -q.n, q.unit, { why: 'used', at, employee: p.employee });
  await logPrice(x, p, p.listPrice, { at, employee: p.employee, firstOnly: true });
  const part = await x.part(p);
  await x.q(`insert into part_usage (id, part_id, task_id, boat_id, work_order_id, name, number, supplier, qty_text, qty, uom, unit_cost, from_stock, barcode, logged_by, logged_at)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`, [id, part && part.id, str(p.taskId), str(p.boatId), wo, str(p.partName), str(p.partNumber), str(p.supplier),
    str(p.quantity), q.n, q.unit, price(p.listPrice) || null, took || 0, str(p.barcode).replace(/[^A-Za-z0-9 ._:\/?&%#-]/g, '').slice(0, 200), await x.emp(p.employee), new Date(at)]);
  return id;
}
// Parts being held for a job go on it when it's finished.
async function installHeld(x, taskId, employee, at) {
  const t = await x.task(taskId);
  for (const o of await x.q("select * from part_order where status = 'held' and task_id = $1 order by n", [taskId])) {
    const id = await use(x, { ...asPart(o), taskId, boatId: t.boat_id, quantity: String(Number(o.qty) || 1) + (o.uom ? ' ' + o.uom : ''), employee, listPrice: o.unit_cost }, t.work_order_id, at);
    await set(x, 'part_order', o.id, { status: 'used', used_by: await x.emp(employee), used_at: new Date(at), part_usage_id: id });
  }
}

const actions = {
  async addPart(x, b) {
    const at = tapped(b, +x.at), t = b.taskId ? await x.task(b.taskId) : null;
    let wo = t ? t.work_order_id : null;
    if (!b.taskId && b.boatId) { const boat = await x.boat(b.boatId); wo = boat ? boat.current_work_order_id || (await x.blankWo(boat.id)).id : null; }
    const id = await use(x, b, wo, at);
    if (!b.taskId) return;
    const held = (await x.q("select * from part_order where status = 'held' and task_id = $1 order by n", [b.taskId])).find(o => rowKey(o) === partKey(b));
    if (held) await set(x, 'part_order', held.id, { status: 'used', used_by: await x.emp(b.employee), used_at: new Date(at), part_usage_id: id });
  },
  async deletePart(x, b) {
    const r = await x.one('update part_usage set deleted_at = $2 where id = $1 and deleted_at is null returning *', [b.partId, x.at]);
    if (!r) return x.problem('part not found', b.partId, b.partId);
    if (Number(r.from_stock) > 0) await changeStock(x, { ...asPart(r), boatId: r.boat_id, taskId: r.task_id }, Number(r.from_stock), qty(r.qty_text).unit, { why: 'putback', at: tapped(b, +x.at), employee: b.employee });
  },
  async updatePart(x, b) {
    const was = await x.one('select * from part_usage where id = $1 and deleted_at is null', [b.partId]), ch = {};
    if (!was) return x.problem('part not found', b.partId, b.partId);
    const at = tapped(b, +x.at), old = { ...asPart(was), boatId: was.boat_id, taskId: was.task_id };
    if (b.taskId !== undefined) {
      const t = b.taskId ? await x.task(b.taskId) : null, boat = was.boat_id ? await x.boat(was.boat_id) : null;
      ch.task_id = str(b.taskId); ch.work_order_id = t && !t.completed_at ? t.work_order_id : boat ? (await x.blankWo(boat.id)).id : null;
    }
    if (b.quantity !== undefined) {
      const q = qty(b.quantity), taken = Number(was.from_stock);
      if (taken > 0 && q.unit === qty(was.qty_text).unit) ch.from_stock = taken - await changeStock(x, old, taken - q.n, q.unit, { why: 'edited', at, employee: b.employee });
      Object.assign(ch, { qty_text: str(b.quantity), qty: q.n, uom: q.unit });
    }
    const now = { ...old }; for (const f of ['partName', 'partNumber', 'supplier', 'taskId']) if (b[f] !== undefined) now[f] = b[f];
    if (b.listPrice) await logPrice(x, now, b.listPrice, { at, employee: b.employee, firstOnly: true });
    if (b.listPrice !== undefined) ch.unit_cost = price(b.listPrice) || null;
    if (b.partName !== undefined) ch.name = str(b.partName);
    if (b.partNumber !== undefined) ch.number = str(b.partNumber);
    if (b.supplier !== undefined) ch.supplier = str(b.supplier);
    if (partKey(now) !== partKey(old)) { const p = await x.part(now); ch.part_id = p && p.id; }
    await set(x, 'part_usage', was.id, ch);
  },
  async requestParts(x, b) {
    const at = tapped(b, +x.at);
    for (const it of (b.items || []).filter(i => i && i.orderId && str(i.partName || i.partNumber).trim())) {
      if (await x.one('select 1 from part_order where id = $1', [it.orderId])) continue;
      const link = webLink(it.link), part = await x.part(it);
      if (it.priceTyped) await logPrice(x, it, it.listPrice, { at, employee: b.employee, orderId: it.orderId });
      await x.q(`insert into part_order (id, part_id, status, name, number, supplier, qty, uom, unit_cost, link, boat_id, task_id, requested_by, requested_at) values ($1, $2, 'toorder', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [it.orderId, part && part.id, str(it.partName || it.partNumber), str(it.partNumber), str(it.supplier), Number(it.quantity) > 0 ? Number(it.quantity) : 1, it.unit === 'ea' ? '' : str(it.unit), price(it.listPrice) || null, link, str(it.boatId), str(it.taskId), await x.emp(b.employee), new Date(at)]);
      if (link && await usual(x, it)) await note(x, it, { link });
    }
  },
  async setPartOrder(x, b) {
    const o = await x.one('select * from part_order where id = $1', [b.orderId]);
    if (!o) return x.problem('order not found', b.orderId, b.orderId);
    const here = o.status === 'held' || o.status === 'stock', at = tapped(b, +x.at), when = new Date(at), who = await x.emp(b.employee), ch = {}, p = { ...asPart(o), boatId: o.boat_id, taskId: o.task_id };
    if (b.quantity !== undefined && !here && Number(b.quantity) > 0) ch.qty = Number(b.quantity);
    if (b.listPrice !== undefined) ch.unit_cost = price(b.listPrice) || null;
    if (b.link !== undefined && webLink(b.link)) ch.link = webLink(b.link);
    const n = ch.qty || Number(o.qty) || 1;
    if (b.status === 'received' && !here) {
      const t = o.task_id ? await x.task(o.task_id) : null;
      Object.assign(ch, { status: t && !t.completed_at ? 'held' : 'stock', received_by: who, received_at: when });
      await changeStock(x, p, n, o.uom, { why: 'received', at, employee: b.employee });
    } else if (['toorder', 'ordered', 'cancelled'].includes(b.status) && b.status !== o.status) {
      if (here) { await changeStock(x, p, -n, o.uom, { why: 'unreceived', at, employee: b.employee }); ch.received_by = null; ch.received_at = null; }
      ch.status = b.status;
      if (b.status === 'ordered' && !here) { ch.ordered_by = who; ch.ordered_at = when; }
      if (b.status === 'toorder') { ch.ordered_by = null; ch.ordered_at = null; }
    }
    const newest = ch.unit_cost ? await logPrice(x, p, ch.unit_cost, { at, employee: b.employee, orderId: o.id }) : false;
    await set(x, 'part_order', o.id, ch);
    if (!await usual(x, p)) return;
    const know = {};
    if (ch.link) know.link = ch.link;
    if (newest) know.cost = ch.unit_cost;
    if (Object.keys(know).length) await note(x, p, know);
  },
  async releaseParts(x, b) { await x.q("update part_order set status = 'stock' where status = 'held' and task_id = $1 and id = any($2)", [str(b.taskId), (b.orderIds || []).map(String)]); },
  async addPartPrice(x, b) {
    const p = { partName: b.partName || b.partNumber || '', partNumber: b.partNumber || '', supplier: b.supplier || '' }, cost = price(b.price);
    const newest = cost ? await logPrice(x, p, cost, { at: tapped(b, +x.at), employee: b.employee, number: b.supplierNumber }) : false;
    await note(x, { ...p, supplier: b.usualSupplier || p.supplier }, null);
    if (!await usual(x, p)) return;
    const ch = {}, link = webLink(b.link);
    if (newest) ch.cost = cost;
    if (link) ch.link = link;
    if (Object.keys(ch).length) await note(x, p, ch);
  },
  async savePartInfo(x, b) {
    const key = partKey(b), at = tapped(b, +x.at);
    if (b.oldKey) await rename(x, b, key, at);
    const ch = {}, how = why => ({ why, at, employee: b.employee });
    if (b.link !== undefined && (b.link === '' || webLink(b.link))) ch.link = webLink(b.link);
    if (b.inStock !== undefined && Number(b.inStock) >= 0) ch.in_stock = Number(b.inStock);
    if (b.addStock !== undefined) {
      delete ch.in_stock;
      const item = await note(x, b, ch), adds = Number(b.addStock);
      if (adds) await changeStock(x, b, adds, item.uom, how('scanned'));
      const code = str(b.barcode).replace(/[^A-Za-z0-9 ._:\/?&%#-]/g, '').slice(0, 200).trim();
      if (/^[A-Za-z0-9]/.test(code)) await x.q('insert into part_code (part_id, code) values ($1, $2) on conflict do nothing', [item.id, code]);
      if (b.listPrice) await logPrice(x, b, b.listPrice, how());
    } else if (Object.keys(ch).length) {
      const was = await x.item(key);
      await note(x, b, ch);
      if (ch.in_stock !== undefined) await logStock(x, b, was && was.in_stock, ch.in_stock, was && was.uom, how('counted'));
    }
  },
  async combineParts(x, b) {
    const from = str(b.fromKey), to = str(b.toKey), at = tapped(b, +x.at), name = str(b.partName), number = str(b.partNumber), supplier = str(b.supplier);
    const usage = (await x.q('select * from part_usage where deleted_at is null order by n')).filter(r => rowKey(r) === from);
    const orders = (await x.q('select * from part_order where status = any($1) order by n', [OPEN])).filter(r => rowKey(r) === from);
    const old = await x.item(from), into = await x.item(to), was = await x.one('select * from part where key = $1 and merged_into is null', [from]);
    const part = await x.part({ partName: name, partNumber: number, supplier }), prices = was ? await x.q('select * from part_price where part_id = $1 order by n', [was.id]) : [];
    const keep = r => ({ id: r.id, name: r.name, number: r.number, supplier: r.supplier, part: r.part_id });
    const shown = old ? { name: old.name, number: old.number } : usage[0] || orders[0] || { name: '', number: '' };
    await x.q('insert into part_merge (id, at, employee_id, from_name, from_number, to_name, to_key, details) values ($1, $2, $3, $4, $5, $6, $7, $8)', [x.takeId('pm'), new Date(at), await x.emp(b.employee), shown.name, shown.number, name, to,
      JSON.stringify({ fromKey: from, fromPart: was && was.id, toPart: part.id, parts: usage.map(keep), orders: orders.map(keep), prices: prices.map(keep), from: old && snap(old), to: into && snap(into) })]);
    for (const r of usage) await set(x, 'part_usage', r.id, { part_id: part.id, name, number, supplier: r.supplier || supplier });
    for (const r of orders) await set(x, 'part_order', r.id, { part_id: part.id, name, number, supplier: r.supplier || supplier });
    for (const r of prices) await set(x, 'part_price', r.id, { part_id: part.id });
    if (!old) return;
    const a = Number(old.in_stock), c = into ? Number(into.in_stock) : 0, unit = c ? into.uom : old.uom;
    await logStock(x, { partName: name, partNumber: number, supplier }, c, round2(a + c), unit, { why: 'combined', at, employee: b.employee, note: old.name });
    if (into) await set(x, 'part', into.id, { in_stock: round2(a + c), uom: unit, link: into.link || old.link, cost: into.cost || old.cost, updated_at: x.at });
    else await set(x, 'part', part.id, { listed: true, name, number, usual_supplier: supplier, uom: old.uom, in_stock: a, link: old.link, cost: old.cost, updated_at: x.at });
    await x.q('update part_code set part_id = $2 where part_id = $1 and not exists (select 1 from part_code c where c.part_id = $2 and c.code = part_code.code) and $3', [old.id, part.id, !into]);
    await set(x, 'part', old.id, { listed: false, in_stock: 0, merged_into: part.id });
  },
  async undoCombine(x, b) {
    const m = await x.one('select * from part_merge where id = $1', [b.mergeId]);
    if (!m) return x.problem('combined part not found', b.mergeId, b.mergeId);
    if (m.undone_at) return;
    const d = m.details, into = await x.item(m.to_key), names = r => ({ name: r.name, number: r.number, supplier: r.supplier, part_id: r.part && r.part === d.fromPart ? home : r.part });
    let gone = 0, home = d.fromPart;
    // Someone may have typed the old part again since. In the inventory, that one stays; otherwise it joins this one.
    const again = await x.one('select * from part where key = $1 and merged_into is null and id <> $2', [str(d.fromKey), home]);
    if (again && again.listed) { await set(x, 'part', home, { merged_into: again.id }); home = again.id; }
    else if (again) {
      await set(x, 'part', again.id, { merged_into: home });
      for (const t of ['part_usage', 'part_order', 'part_price', 'stock_move']) await x.q(`update ${t} set part_id = $2 where part_id = $1`, [again.id, home]);
    }
    if (home === d.fromPart) await set(x, 'part', home, { merged_into: null, key: str(d.fromKey) });
    for (const r of d.parts) await set(x, 'part_usage', r.id, names(r));
    for (const r of d.orders) {
      const o = await set(x, 'part_order', r.id, names(r)), u = o && o.part_usage_id ? await x.one('select * from part_usage where id = $1 and deleted_at is null', [o.part_usage_id]) : null;
      if (u) { await set(x, 'part_usage', u.id, names(r)); gone += Number(u.from_stock) || 0; }
    }
    for (const r of d.prices) await set(x, 'part_price', r.id, names(r));
    if (d.from && into) {
      const have = Number(into.in_stock), mine = Math.min(have, Math.max(0, d.from.in_stock - gone)), goes = d.to ? mine : have, how = { why: 'uncombined', at: x.at, employee: b.employee };
      const back = { listed: true, name: d.from.name, number: d.from.number, usual_supplier: d.from.supplier, updated_at: x.at };
      await logStock(x, { partName: into.name, partNumber: into.number, supplier: into.usual_supplier }, have, round2(have - goes), into.uom, how);
      await logStock(x, { partName: d.from.name, partNumber: d.from.number, supplier: d.from.supplier }, d.from.in_stock, goes, d.from.uom, how);
      if (d.to) {
        await set(x, 'part', into.id, { in_stock: round2(have - mine), link: into.link === d.from.link ? d.to.link : into.link, cost: d.to.cost ? into.cost : null, updated_at: x.at });
        if (home === d.fromPart) await set(x, 'part', home, { ...back, in_stock: mine, uom: d.from.uom, link: d.from.link, cost: d.from.cost });
      } else {
        await set(x, 'part', into.id, { listed: false, in_stock: 0 });
        await x.q('update part_code set part_id = $2 where part_id = $1', [into.id, home]);
        await set(x, 'part', home, { ...back, in_stock: have, uom: into.uom, link: into.link, cost: into.cost });
      }
    }
    await set(x, 'part_merge', m.id, { undone_at: x.at });
  }
};
const snap = r => ({ name: r.name, number: r.number, supplier: r.usual_supplier, uom: r.uom, in_stock: Number(r.in_stock), link: r.link, cost: r.cost === null ? null : Number(r.cost) });

// Fixing a part's name or number. Old jobs keep the wording they were saved with.
async function rename(x, b, key, at) {
  const name = str(b.partName), number = str(b.partNumber), supplier = str(b.supplier), oldKey = str(b.oldKey);
  for (const o of (await x.q('select * from part_order where status = any($1)', [OPEN])).filter(r => rowKey(r) === oldKey)) await set(x, 'part_order', o.id, { name, number, supplier });
  const was = await x.one('select * from part where key = $1 and merged_into is null', [oldKey]);
  if (!was) return;
  const other = key === oldKey ? null : await x.one('select * from part where key = $1 and merged_into is null', [key]);
  const prices = (await x.q('select * from part_price where part_id = $1 order by n', [was.id])).map(r => ({ r, ch: { ...(rowKey(r) === oldKey ? { name, number } : {}), ...(b.oldSupplier !== undefined && r.supplier === str(b.oldSupplier) ? { supplier } : {}) } }));
  let id = was.id;
  if (was.listed && key !== oldKey && !(other && other.listed)) await x.q('update stock_move set part_id = $2 where part_id in (select id from part where key = $1 and merged_into is not null)', [oldKey, other ? other.id : was.id]); // its history goes along
  if (other && other.listed && was.listed) { // both are in the inventory: add them up
    id = other.id;
    const sum = Number(other.in_stock) + Number(was.in_stock);
    await logStock(x, { partName: other.name, partNumber: other.number, supplier: other.usual_supplier }, other.in_stock, sum, other.uom, { why: 'combined', at, employee: b.employee, note: was.name });
    await set(x, 'part', other.id, { in_stock: sum, link: other.link || was.link, cost: other.cost || was.cost });
    await set(x, 'part', was.id, { listed: false, in_stock: 0, merged_into: other.id });
  } else if (other) { // one side was only ever typed on a job
    id = other.id;
    if (was.listed) await set(x, 'part', other.id, { listed: true, name, number, usual_supplier: supplier, uom: was.uom, in_stock: was.in_stock, link: was.link, cost: was.cost });
    await x.q('update stock_move set part_id = $2 where part_id = $1', [was.id, id]);
    await x.q('update part_code set part_id = $2 where part_id = $1 and not exists (select 1 from part_code c where c.part_id = $2 and c.code = part_code.code)', [was.id, id]);
    await set(x, 'part', was.id, { listed: false, in_stock: 0, merged_into: id });
  } else await set(x, 'part', was.id, { key, ...(was.listed ? { name, number, usual_supplier: supplier } : {}) });
  for (const t of ['part_usage', 'part_order']) await x.q(`update ${t} set part_id = $2 where part_id = $1`, [was.id, id]);
  for (const { r, ch } of prices) await set(x, 'part_price', r.id, { ...ch, part_id: id });
}
module.exports = { actions, installHeld, rowKey, iso };

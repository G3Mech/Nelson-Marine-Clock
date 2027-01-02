'use strict';
// What every change needs: the database, who and when, and a few shared lookups.
const { randomUUID } = require('crypto');
const { str, woKey, partKey, PLACES } = require('./text');

class Base {
  constructor(client, line) {
    this.c = client; this.line = line; this.at = new Date(line.at); this.names = new Map(); this.problems = [];
    this.ids = {};
    for (const id of line.ids || []) {
      const m = /^([a-z]+?)([0-9a-f]{8}-[0-9a-f-]{27})$/.exec(id);
      if (m) (this.ids[m[1]] = this.ids[m[1]] || []).push(id);
    }
  }
  async q(sql, args) { return (await this.c.query(sql, args)).rows; }
  async one(sql, args) { return (await this.q(sql, args))[0] || null; }
  // The id the Sheet gave this row. None left means the server did something the Sheet didn't.
  takeId(prefix) {
    const id = (this.ids[prefix] || []).shift();
    if (!id) { this.problem('made a row the Sheet did not', prefix); return prefix + randomUUID(); }
    return id;
  }
  problem(kind, detail, entity) { this.problems.push({ kind, detail: str(detail).slice(0, 500), entity: entity ? str(entity) : null }); }

  async emp(name) {
    name = str(name).trim();
    if (!name) return null;
    if (!this.names.has(name)) {
      const r = await this.one('select id from employee where name = $1', [name]) ||
        await this.one('insert into employee (name, active) values ($1, false) returning id', [name]);
      this.names.set(name, r.id);
    }
    return this.names.get(name);
  }
  boat(id) { return this.one('select * from boat where id = $1 and deleted_at is null', [str(id)]); }
  task(id) { return this.one('select * from task where id = $1 and deleted_at is null', [str(id)]); }

  // ---- work orders. Every job belongs to one; the number can come later. ----
  async blankWo(boatId, at) {
    return await this.one('select * from work_order where boat_id = $1 and number is null and billed_at is null order by opened_at limit 1', [boatId]) || this.newWo(boatId, null, at);
  }
  async findWo(boatId, number) {
    const key = woKey(number);
    return (await this.q('select * from work_order where boat_id = $1 and number is not null order by opened_at', [boatId])).find(w => woKey(w.number) === key) || null;
  }
  async newWo(boatId, number, at) {
    const owner = await this.one('select customer_id from boat_owner where boat_id = $1 and to_at is null', [boatId]);
    return this.one('insert into work_order (id, boat_id, customer_id, number, opened_at) values ($1, $2, $3, $4, $5) returning *',
      ['wo' + randomUUID(), boatId, owner ? owner.customer_id : null, number, at || this.at]);
  }
  async woFor(boatId, number, at) {
    if (!await this.one('select 1 from boat where id = $1', [str(boatId)])) return null;
    return woKey(number) ? (await this.findWo(boatId, number) || await this.newWo(boatId, str(number).trim(), at)) : this.blankWo(boatId, at);
  }
  // Gives a boat's unnumbered work its number, joining a work order that already has it.
  async numberBlank(boatId, number) {
    const blank = await this.one('select * from work_order where boat_id = $1 and number is null and billed_at is null order by opened_at limit 1', [boatId]);
    const into = await this.findWo(boatId, number);
    if (!blank) return into || this.newWo(boatId, str(number).trim());
    if (!into) return this.one('update work_order set number = $2 where id = $1 returning *', [blank.id, str(number).trim()]);
    for (const t of ['task', 'part_usage', 'photo', 'estimate', 'billed_line', 'invoice_link']) await this.q(`update ${t} set work_order_id = $2 where work_order_id = $1`, [blank.id, into.id]);
    await this.q('delete from work_order_status where work_order_id = $1', [blank.id]);
    await this.q('update boat set current_work_order_id = null where current_work_order_id = $1', [blank.id]);
    await this.q('delete from work_order where id = $1', [blank.id]);
    return into;
  }
  async setCurrent(boatId, number) {
    const wo = woKey(number) ? await this.woFor(boatId, number) : null;
    await this.q('update boat set current_work_order_id = $2 where id = $1', [boatId, wo && wo.id]);
  }
  // Open, work done or billed, with when it changed.
  async woStatus(boatId) {
    const rows = await this.q(`select w.id, w.billed_at, s.id as sid, s.status,
        count(t.id) filter (where t.completed_at is null) as open, count(t.id) filter (where t.completed_at is not null) as done, max(t.completed_at) as last
      from work_order w left join task t on t.work_order_id = w.id and t.deleted_at is null
      left join work_order_status s on s.work_order_id = w.id and s.to_at is null where w.boat_id = $1 group by w.id, s.id`, [boatId]);
    for (const w of rows) {
      const now = w.billed_at ? 'billed' : Number(w.open) || !Number(w.done) ? 'open' : 'work done';
      await this.q('update work_order set work_done_at = $2 where id = $1 and work_done_at is distinct from $2', [w.id, Number(w.open) ? null : w.last]);
      if (now === w.status) continue;
      if (w.sid) await this.q('update work_order_status set to_at = greatest(from_at, $2) where id = $1', [w.sid, this.at]);
      await this.q('insert into work_order_status (work_order_id, status, from_at) values ($1, $2, $3)', [w.id, now, this.at]);
    }
  }

  // ---- where boats are ----
  async landSpot(type) {
    type = str(type).trim();
    if (!type) return null;
    await this.q("insert into spot (id, kind, label) values ($1, 'place', $2) on conflict (id) do nothing", ['place:' + type, PLACES[type] || type]);
    return 'place:' + type;
  }
  inSlip(boatId) { return this.one("select l.* from boat_location l join spot s on s.id = l.spot_id where l.boat_id = $1 and l.to_at is null and s.kind = 'slip'", [boatId]); }
  occupant(slipId) { return this.one('select boat_id from boat_location where spot_id = $1 and to_at is null', [slipId]); }
  async putAt(boatId, spotId, at) {
    at = at || this.at;
    const cur = await this.one('select * from boat_location where boat_id = $1 and to_at is null', [boatId]);
    if (cur && cur.spot_id === spotId) return;
    if (cur) {
      if (+cur.from_at >= +at) await this.q('delete from boat_location where id = $1', [cur.id]);
      else await this.q('update boat_location set to_at = $2 where id = $1', [cur.id, at]);
    }
    if (spotId) await this.q('insert into boat_location (boat_id, spot_id, from_at) values ($1, $2, $3)', [boatId, spotId, at]);
  }
  // Out of its slip: back to wherever on land it was last said to be.
  async putOnLand(boatId) {
    const b = await this.one('select land_place from boat where id = $1', [boatId]);
    await this.putAt(boatId, b ? await this.landSpot(b.land_place) : null);
  }

  // ---- parts ----
  async part(p) { // the part this row is about, made if it's new. Not listed in the inventory until someone does that.
    const key = partKey(p);
    if (!key) return null;
    return await this.one('select * from part where key = $1 and merged_into is null', [key]) ||
      this.one('insert into part (key, name, number, usual_supplier) values ($1, $2, $3, $4) returning *', [key, str(p.partName), str(p.partNumber), str(p.supplier)]);
  }
  async item(key) { return this.one('select * from part where key = $1 and merged_into is null and listed', [str(key)]); }
}
module.exports = { Base };

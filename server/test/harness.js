'use strict';
// A made-up Sheet running the real Google script on one side, this server's database on the other.
const assert = require('node:assert'), fs = require('fs'), path = require('path'), test = require('node:test');
const { Client } = require('pg');
const { make } = require('./sheet'), { seed } = require('./work');
const { applyLine } = require('../src/apply'), { load } = require('../src/load'), { compare } = require('../src/compare');
const KEY = 'k'.repeat(64), HOUR = 3600000, MIN = 60000;
let ready = null;
test.after(async () => { if (!ready) return; if (!process.env.KEEP) await ready.db.query(`drop schema databasin_test_${process.pid} cascade`); await ready.db.end(); });
async function setup() {
  if (ready) return ready;
  const db = new Client({ connectionString: process.env.DATABASE_URL || 'postgres://postgres@127.0.0.1:5544/postgres' }), name = 'databasin_test_' + process.pid;
  await db.connect();
  await db.query(`create extension if not exists btree_gist; create schema ${name}; set search_path = ${name}, public`);
  await db.query(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8'));
  let seq = 0;
  const feed = (g, op, more) => g.post({ action: 'serverFeed', key: KEY, op, ...more });
  const h = ready = { db, make, feed, MIN, HOUR,
    async fresh() { await db.query('truncate op_seen, check_run'); const g = make(); seed(g); return g; },
    async start(g) { const s = feed(g, 'snapshot', { log: true }); assert.ok(s.ok, JSON.stringify(s)); await load(db, s); seq = s.seq; },
    async follow(g) {
      const all = [];
      for (;;) {
        const r = feed(g, 'changes', { after: seq }); assert.ok(r.ok && !r.gap, JSON.stringify(r).slice(0, 300));
        for (const l of r.lines) { assert.equal(l.seq, seq + 1); try { all.push(...await applyLine(db, l)); } catch (e) { e.message += ' in line ' + JSON.stringify(l).slice(0, 600); throw e; } seq = l.seq; }
        if (!r.more) return all;
      }
    },
    check: async g => compare(db, feed(g, 'snapshot')),
    hours: async () => Object.fromEntries((await db.query(`select e.name || ' ' || t.name as k, sum(extract(epoch from coalesce(ended_at, now()) - started_at) * 1000) as ms from time_segment s join task t on t.id = s.task_id join employee e on e.id = s.employee_id where ended_at is not null group by 1`)).rows.map(r => [r.k, Number(r.ms)])),
    sheetHours(g) { const n = Object.fromEntries([...g.rows('Active Tasks'), ...g.rows('Completed Tasks')].map(t => [t.taskId, t.name])), o = {}; for (const s of g.rows('Time Segments')) if (s.endedAt) o[s.employee + ' ' + n[s.taskId]] = (o[s.employee + ' ' + n[s.taskId]] || 0) + Number(s.ms); return o; },
    copyJobs(from, to) { seed(to); for (const t of from.rows('Active Tasks')) to.add('Active Tasks', t); }
  };
  return h;
}
module.exports = { setup, KEY, HOUR, MIN };

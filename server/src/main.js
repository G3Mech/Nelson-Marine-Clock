'use strict';
// Follows the Sheet: reads its Change List every minute, makes the same changes in the database,
// and compares the two every night. It never changes the crew's or the office's data in the Sheet.
//   node src/main.js            run
//   node src/main.js status     how it's doing
//   node src/main.js check      compare now
//   node src/main.js reload     start again from the Sheet as it is now
const fs = require('fs'), path = require('path');
const { Client } = require('pg');
const { applyLine } = require('./apply'), { load, LOADER } = require('./load'), { compare } = require('./compare');

const env = process.env, URL_ = env.SHEET_URL, KEY = env.SERVER_KEY, PHOTOS = env.PHOTO_DIR || '/photos';
const EVERY = 60000, CHECK_HOUR = Number(env.CHECK_HOUR || 3), ZONE = 'America/New_York';
const wait = t => new Promise(r => setTimeout(r, t));
const say = (...a) => console.log(new Date().toISOString(), ...a);

async function ask(op, more) {
  const res = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'serverFeed', key: KEY, op, ...more }), signal: AbortSignal.timeout(300000) });
  const text = await res.text();
  let out; try { out = JSON.parse(text); } catch { throw new Error(`The Google script did not answer properly (${res.status}).`); }
  if (out.error === 'bad_key') throw new Error('The Google script did not accept the server key.');
  if (out.error === 'unknown action') throw new Error('The new Code.gs is not deployed yet.');
  if (!out.ok) throw new Error('The Google script said: ' + out.error);
  return out;
}
const get = async (db, k) => ((await db.query('select value from sync_state where key = $1', [k])).rows[0] || {}).value || null;
const put = (db, k, v) => db.query('insert into sync_state values ($1, $2) on conflict (key) do update set value = excluded.value', [k, String(v)]);

async function open() {
  const db = new Client({ connectionString: env.DATABASE_URL });
  db.on('error', err => { say('database:', err.message); process.exit(1); }); // Docker starts it again
  await db.connect();
  await alone(db);
  if (!(await db.query("select to_regclass('sync_state') t")).rows[0].t) { await db.query(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8')); say('database made'); }
  await letGo(db);
  return db;
}
// Only one copy of this program may write at a time.
const alone = async db => { while (!(await db.query('select pg_try_advisory_lock(7141) ok')).rows[0].ok) await wait(1000); };
const letGo = db => db.query('select pg_advisory_unlock(7141)');

async function reload(db, why) {
  say('loading everything from the Sheet:', why);
  const snap = await ask('snapshot', { log: true, clearGap: true });
  for (const p of await load(db, snap)) say('  note:', p.kind, '-', p.detail);
  await put(db, 'loader', LOADER); await put(db, 'reload_why', why); await put(db, 'reload_at', new Date().toISOString());
  say('loaded, up to change', snap.seq);
}
async function ready(db) {
  if (await get(db, 'seq') === null) await reload(db, 'first time');
  else if (await get(db, 'loader') !== LOADER) await reload(db, 'the server was updated');
}
// Makes every change after the last one, up to `until` if given. Returns why to load again, or null.
async function follow(db, until = Infinity) {
  for (;;) {
    const at = Number(await get(db, 'seq')), r = await ask('changes', { after: at });
    if (r.gap) return 'a change was not listed (' + r.gap + ')';
    let last = at;
    for (const line of r.lines) {
      if (line.seq > until) return null;
      if (line.seq !== last + 1) return `the list skips from ${last} to ${line.seq}`;
      let problems;
      try { problems = await applyLine(db, line); } catch (err) { say('could not make change', line.seq, line.action, err.message); return `change ${line.seq} (${line.action}) could not be made: ${err.message}`; }
      for (const p of problems) { say('change', line.seq, line.action + ':', p.kind, '-', p.detail); if (p.kind === 'stopped halfway') return `change ${line.seq} (${line.action}) stopped halfway in the Sheet`; }
      last = line.seq; await put(db, 'last_change_at', line.at);
    }
    if (!r.more) return null;
  }
}
// Photos come over a few at a time, so they never hold anything up.
async function photos(db, max = 5) {
  const rows = (await db.query("select id, drive_file_id from photo where storage_key is null and drive_file_id is not null and deleted_at is null order by taken_at desc nulls last limit $1", [max])).rows;
  for (const p of rows) {
    try {
      const f = await ask('photo', { id: p.drive_file_id }), name = p.id.replace(/[^\w-]/g, '') + (/png/.test(f.type) ? '.png' : /webp/.test(f.type) ? '.webp' : '.jpg');
      fs.mkdirSync(PHOTOS, { recursive: true }); fs.writeFileSync(path.join(PHOTOS, name), Buffer.from(f.data, 'base64'));
      await db.query('update photo set storage_key = $2 where id = $1', [p.id, name]);
    } catch (err) { say('photo', p.id, err.message); await db.query("update photo set storage_key = 'failed' where id = $1", [p.id]); }
  }
  return rows.length;
}

const line = d => `${d.tab} ${d.id}${d.field ? ' ' + d.field : ''}: Sheet ${d.sheet}, server ${d.server}${d.about ? ' (' + d.about + ')' : ''}${d.reason ? ' [' + d.reason + ']' : ''}`;
const same = d => [d.tab, d.id, d.field, d.sheet, d.server].join('|');
async function check(db) {
  const snap = await ask('snapshot');
  const again = await follow(db, snap.seq);
  if (again) { await reload(db, again); return null; }
  const at = Number(await get(db, 'seq'));
  if (at !== snap.seq) throw new Error(`still at change ${at} of ${snap.seq}`);
  const r = await compare(db, snap), before = new Set((((await db.query('select differences from check_run order by id desc limit 1')).rows[0] || {}).differences || []).map(same));
  const fresh = r.differences.filter(d => !before.has(same(d))), since = await get(db, 'loaded_at');
  const reloaded = (await get(db, 'reload_why')) || '', recent = reloaded && Date.parse(await get(db, 'reload_at')) > Date.now() - 86400000;
  const result = !r.differences.length ? 'match' : fresh.length ? 'different' : 'same differences as before';
  await db.query('insert into check_run (seq, result, differences, explained, counts) values ($1, $2, $3, $4, $5)', [at, result, JSON.stringify(r.differences), JSON.stringify(r.explained), JSON.stringify(r.counts)]);
  const done = Number((await db.query('select count(*) n from task where completed_at > $1 and archived_at is null and deleted_at is null', [since])).rows[0].n);
  const details = [recent && reloaded !== 'first time' ? 'Loaded again in the last day: ' + reloaded : '', ...fresh.map(d => 'NEW ' + line(d)), ...r.differences.filter(d => before.has(same(d))).map(d => 'STILL ' + line(d)), ...r.explained.map(line)].filter(Boolean).join(' || ');
  return { at: new Date().toISOString(), result, differences: r.differences.length, explained: r.explained.length, jobsFinished: done, changesRead: at, details };
}

const local = () => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(p => [p.type, p.value]));
async function run() {
  const db = await open();
  await alone(db);
  await ready(db);
  await letGo(db);
  let fails = 0, lastReload = 0;
  for (;;) {
    try {
      await alone(db);
      const again = await follow(db);
      if (again && Date.now() - lastReload > 1800000) { lastReload = Date.now(); await reload(db, again); }
      const now = local(), day = `${now.year}-${now.month}-${now.day}`;
      if (!again && Number(now.hour) >= CHECK_HOUR && await get(db, 'checked_on') !== day) {
        const row = await check(db);
        if (row) { await ask('report', { row }); await put(db, 'checked_on', day); await db.query("update photo set storage_key = null where storage_key = 'failed'"); // another try each night
           say('nightly check:', row.result, '-', row.differences, 'differences,', row.explained, 'explained'); }
      }
      if (!again) await photos(db);
      await put(db, 'seen_at', new Date().toISOString());
      if (fails) say('working again'); fails = 0;
    } catch (err) { if (fails++ % 30 === 0) say('will try again:', err.message); }
    await letGo(db).catch(() => process.exit(1));
    await wait(Math.min(EVERY * (1 + fails), 600000));
  }
}
async function status(db) {
  const n = async (sql) => Number((await db.query(sql)).rows[0].n), last = (await db.query('select * from check_run order by id desc limit 1')).rows[0], seen = await get(db, 'seen_at');
  console.log(`Last read the Sheet: ${seen ? new Date(seen).toLocaleString('en-US', { timeZone: ZONE }) : 'not yet'}`);
  console.log(`Changes followed: up to number ${await get(db, 'seq')}`);
  console.log(`On file: ${await n('select count(*) n from boat where deleted_at is null')} boats, ${await n('select count(*) n from task where deleted_at is null and completed_at is null')} open jobs, ${await n('select count(*) n from task where deleted_at is null and completed_at is not null')} finished jobs, ${await n("select count(*) n from photo where storage_key not in ('failed')")} photos copied`);
  console.log(last ? `Last comparison: ${last.at.toLocaleString('en-US', { timeZone: ZONE })}, ${last.result}, ${last.differences.length} differences, ${last.explained.length} explained` : 'Last comparison: none yet');
}
async function main() {
  if (!URL_ || !KEY || !env.DATABASE_URL) throw new Error('SHEET_URL, SERVER_KEY and DATABASE_URL must be set.');
  const cmd = process.argv[2] || 'run';
  if (cmd === 'run') return run();
  const db = await open();
  try {
    if (cmd === 'status') return await status(db);
    await alone(db);
    if (cmd === 'reload') await reload(db, 'asked for');
    else if (cmd === 'check') {
      await ready(db);
      const row = await check(db);
      if (!row) return console.log('Something was missed, so everything was loaded again. Run check once more.');
      await ask('report', { row });
      console.log(`${row.result}: ${row.differences} differences, ${row.explained} explained`); if (row.details) console.log(row.details.split(' || ').slice(0, 60).join('\n'));
    } else throw new Error('Use run, status, check or reload.');
  } finally { await db.end(); }
}
if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });
module.exports = { follow, check, reload, photos, open };

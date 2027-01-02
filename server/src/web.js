'use strict';
// Inlet, served from here: the pages, the answers they ask for, and the changes they send.
//   node src/web.js               run
//   node src/web.js prepare       get a fresh copy of the records ready to practice on
//   node src/web.js passcode crew|office     save the passcode typed, or make a new one and show it
//   node src/web.js status
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), { randomBytes } = require('crypto');
const { Pool } = require('pg');
const { change, refuse } = require('./live'), reads = require('./reads'), access = require('./access'), pages = require('./pages'), eloi = require('./eloi');
const { str, clip } = require('./text');
const env = process.env, PHOTOS = env.PHOTO_DIR || '/photos', OLD_PHOTOS = env.OLD_PHOTO_DIR || '/old-photos', ZONE = 'America/New_York';
const say = (...a) => console.log(new Date().toISOString(), ...a);
const AUTH = message => ({ error: 'auth', authRequired: true, message: message || 'Crew passcode needed.' });
const LOCKED = 'Too many wrong passcodes. Try again in 15 minutes.', BUSY = { error: 'The system is busy right now -- please try again in a moment.', transient: true };
const BIG = 13 * 1024 * 1024, SMALL = 64 * 1024;

function serve({ db, dir, photos = PHOTOS, oldPhotos = OLD_PHOTOS, info }) {
  const files = pages.build(dir, info), upc = new Map(), cache = {};
  let turn = Promise.resolve(), build = 0;
  // One change at a time, in the order they came in.
  const inTurn = fn => { const p = turn.then(fn, fn); turn = p.catch(() => {}); return p; };
  const make = (req, device) => inTurn(async () => {
    const c = await db.connect();
    let broken;
    try { return await change(c, { ...req, device: device && device.id }, { savePhoto }); }
    catch (err) {
      say('could not make', req.who, req.action + ':', err.message);
      // Nothing was changed. If the database can still be written to, keep what was sent and say so,
      // so this one can't hold up the taps behind it. If not, the phone keeps it and tries again.
      try { await c.query('select 1'); } catch (e) { broken = e; }
      if (broken || req.who === 'office' || req.action === 'uploadPhoto' || /^(08|40|53|55|57|58)/.test(str(err.code)) || /^E[A-Z]+$/.test(str(err.code))) { if (req.who === 'office') throw err; return BUSY; }
      const error = 'The server could not use this. It was kept for the office.';
      await refuse(c, { ...req, device: device && device.id }, req.sent, error + ' ' + err.message, Date.now());
      return { error };
    } finally { c.release(broken); }
  });
  function savePhoto(id, data, ext) {
    const name = id.replace(/[^\w-]/g, '') + ext, tmp = path.join(photos, name + '.part');
    const f = fs.openSync(tmp, 'w'); try { fs.writeSync(f, data); fs.fsyncSync(f); } finally { fs.closeSync(f); }
    fs.renameSync(tmp, path.join(photos, name));
    return name;
  }
  // The whole yard, as text, kept until something changes.
  async function all(office, since) {
    const v = info.id.slice(-6) + '-' + ((await db.query("select value from sync_state where key = 'live'")).rows[0] || { value: 0 }).value + '-' + Math.floor(Date.now() / 3600000), k = office ? 'office' : 'crew';
    if (since && since === v) return { unchanged: true, version: v };
    if (!cache[k] || cache[k].v !== v) cache[k] = { v, job: reads.getAll(db, office).then(d => JSON.stringify({ ...d, version: v }).slice(0, -1)) };
    const mine = cache[k];
    try { return { text: await mine.job }; } catch (err) { if (cache[k] === mine) delete cache[k]; throw err; }
  }
  const getAll = async since => { const d = await all(false, since); return d.text ? { text: d.text + `,"serverNow":${Date.now()}}` } : { ...d, serverNow: Date.now() }; };

  async function barcode(b) {
    const code = str(b.code);
    if (!/^(\d{8}|\d{12,14})$/.test(code)) return { ok: true, found: false };
    if (upc.has(code)) return upc.get(code);
    try {
      const r = await fetch('https://api.upcitemdb.com/prod/trial/lookup?upc=' + code, { signal: AbortSignal.timeout(8000) });
      if (r.status === 429) return { ok: true, found: false, limited: true };
      if (r.status !== 200) return { ok: true, found: false, failed: true };
      const item = ((await r.json()).items || [])[0], out = item && item.title ? { ok: true, found: true, name: str(item.title).slice(0, 80), partNumber: str(item.model).slice(0, 40) } : { ok: true, found: false };
      if (upc.size > 2000) upc.clear();
      upc.set(code, out); return out;
    } catch { return { ok: true, found: false, failed: true }; }
  }
  const officeReads = {
    checkKey: async () => ({ ok: true }),
    adminGetAllData: async since => { const d = await all(true, since); return d.text ? { raw: d.text + '}' } : d; },
    adminGetCompletedTasks: () => reads.completed(db), adminGetEventLog: f => reads.eventLog(db, f || {}), adminGetPendingQBImports: () => reads.estimates(db, 'pending'),
    phones: async () => ({
      phones: (await db.query('select id, role, kind, last_person, made_at, seen_at from device where off_at is null order by seen_at desc')).rows,
      kept: (await db.query('select id, at, person, action, error, body from refused where cleared_at is null order by id desc limit 200')).rows, info
    }),
    phoneOff: async id => { await access.turnOff(db, Number(id)); return { ok: true }; },
    keptDone: async id => { await db.query('update refused set cleared_at = now() where id = $1', [Number(id)]); return { ok: true }; }
  };
  async function admin(b, req, device, out) {
    const typed = str(b.key), op = str(b.op);
    if (op === 'checkKey' && typed !== 'this-device') {
      const role = await access.roleFor(db, typed, out.ip);
      if (role === 'locked') return { error: 'locked', message: LOCKED };
      if (role !== 'office') return { error: 'bad_key', message: 'Wrong passcode.' };
      out.cookie = await access.letIn(db, req, 'office'); return { ok: true, result: { ok: true } };
    }
    if (!device || device.role !== 'office') return { error: 'bad_key', message: 'Office passcode needed.' };
    const args = Array.isArray(b.args) ? b.args : [];
    try {
      const result = Object.hasOwn(officeReads, op) ? await officeReads[op](...args) : await make({ who: 'office', action: op, sent: args }, device);
      if (result && result.error === 'unknown op') return result;
      return result && result.raw ? { text: '{"ok":true,"result":' + result.raw + '}' } : { ok: true, result: result === undefined ? null : result };
    } catch (err) { say('office', op, err.message); return { error: 'server_error', message: 'The server could not do that. Nothing was changed.' }; }
  }
  async function crew(b, req, device, out) {
    const action = str(b.action);
    if (action === 'signOut') { if (device) await access.turnOff(db, device.id); out.cookie = access.setCookie(''); return { ok: true }; }
    if (action === 'checkCrewKey') {
      if (str(b.key) === 'this-device') return device ? { ok: true } : AUTH();
      const role = await access.roleFor(db, b.key, out.ip);
      if (!role || role === 'locked') return AUTH(role ? LOCKED : 'Wrong passcode.');
      out.cookie = await access.letIn(db, req, role); return { ok: true };
    }
    // The Eloi box and the QuickBooks helper aren't phones: they send the passcode each time.
    if (!device && ['eloiReading', 'importFromQuickBooks'].includes(action)) { const role = await access.roleFor(db, b.key, out.ip); if (role && role !== 'locked') device = { id: null, role }; }
    if (!device) return AUTH();
    switch (action) {
      case 'getAll': return getAll(str(b.since));
      case 'getEventLog': return { events: await reads.eventLog(db) };
      case 'getEloi': return eloi.get();
      case 'eloiReading': return eloi.reading(b);
      case 'eloiExample': return eloi.example(b);
      case 'lookupBarcode': return barcode(b);
      case 'partPrices': return reads.partPrices(db, b);
      case 'stockHistory': return reads.stockHistory(db, b);
    }
    const r = await make({ who: 'crew', action, sent: b }, device);
    if (device.id) await access.usedBy(db, device, b.employee);
    return r;
  }

  const send = (res, code, type, body, more = {}) => { res.writeHead(code, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN', ...more }); res.end(body); };
  function json(req, res, obj, out = {}) {
    const head = { 'Cache-Control': 'no-store', ...(out.cookie ? { 'Set-Cookie': out.cookie } : {}), ...(out.close ? { Connection: 'close' } : {}) }, body = obj.text || JSON.stringify(obj);
    if (body.length < 2000 || !/gzip/.test(req.headers['accept-encoding'] || '')) return send(res, 200, 'application/json', body, head);
    zlib.gzip(body, { level: 4 }, (err, z) => (err ? send(res, 200, 'application/json', body, head) : send(res, 200, 'application/json', z, { ...head, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' })));
  }
  const read = (req, max) => new Promise((ok, bad) => {
    const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > max) { bad(Object.assign(new Error('too big'), { big: true })); req.pause(); } else parts.push(d); });
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8'))); req.on('error', bad); req.on('aborted', () => bad(new Error('cut off')));
  });
  async function handle(req, res) {
    const url = new URL(req.url, 'http://here'), name = decodeURIComponent(url.pathname), out = { ip: str(req.headers['x-forwarded-for']).split(',').pop().trim() || req.socket.remoteAddress };
    if (name === '/api') {
      // Another site, the live pages included, can't use this one.
      const from = req.headers.origin;
      if (from && from.replace(/^https?:\/\//, '') !== req.headers.host) return send(res, 403, 'application/json', '{"error":"wrong site"}');
      const device = await access.deviceOf(db, req);
      if (device && device.renew) out.cookie = device.renew;
      if (req.method === 'GET') return json(req, res, await crew(Object.fromEntries([...url.searchParams].filter(([k]) => ['action', 'key', 'since'].includes(k)).map(([k, v]) => [k, v])), req, device, out).then(r => (r && r.error === 'unknown action' ? { error: 'unknown action' } : r)), out);
      if (req.method !== 'POST') return send(res, 405, 'application/json', '{"error":"no"}');
      let body;
      // The database can't hold a zero character or half an emoji.
      try { body = JSON.parse(await read(req, device ? BIG : SMALL), (k, v) => (typeof v === 'string' ? v.replaceAll('\0', '').toWellFormed() : v)); } catch (err) {
        if (!err.big && !(err instanceof SyntaxError)) return req.destroy();
        out.close = true;
        return json(req, res, !device ? AUTH() : err.big ? { error: 'That is too large to send.' } : BUSY, out);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json(req, res, { error: 'unknown action' });
      return json(req, res, body.action === 'admin' ? await admin(body, req, device, out) : await crew(body, req, device, out), out);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'No');
    if (name.startsWith('/photo/')) {
      if (!await access.deviceOf(db, req)) return send(res, 403, 'text/plain', 'Sign in first');
      const p = (await db.query('select storage_key from photo where id = $1 and deleted_at is null', [name.slice(7)])).rows[0], file = p && p.storage_key && path.basename(p.storage_key);
      const at = file && [photos, oldPhotos].map(d => path.join(d, file)).find(f => fs.existsSync(f));
      if (!at) return send(res, 404, 'text/plain', 'Not found');
      res.writeHead(200, { 'Content-Type': /png$/.test(at) ? 'image/png' : /webp$/.test(at) ? 'image/webp' : 'image/jpeg', 'Content-Length': fs.statSync(at).size, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
      return fs.createReadStream(at).on('error', () => res.destroy()).pipe(res);
    }
    if (name === '/healthy') { await db.query('select 1'); return send(res, 200, 'text/plain', 'ok'); }
    const f = files.get(name);
    if (!f) return send(res, 404, 'text/plain', 'Not found');
    const head = { 'Cache-Control': 'no-cache', ETag: f.tag, 'Content-Security-Policy': "frame-ancestors 'self'; connect-src 'self' https://api.weather.gov https://api.tidesandcurrents.noaa.gov https://api.waterdata.usgs.gov data: blob:" };
    if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, head); return res.end(); }
    const z = f.gz && /gzip/.test(req.headers['accept-encoding'] || '');
    send(res, 200, f.type, req.method === 'HEAD' ? undefined : z ? f.gz : f.data, { ...head, ...(z ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}) });
  }
  const server = http.createServer((req, res) => handle(req, res).catch(err => {
    say(req.method, str(req.url).split('?')[0], err.message);
    if (!res.headersSent) send(res, 503, 'application/json', JSON.stringify(BUSY)); else res.destroy();
  }));
  server.requestTimeout = 150000;
  server.idle = () => turn;
  return server;
}

const open = () => { const db = new Pool({ connectionString: env.DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 }); db.on('error', err => say('database:', err.message)); return db; };
const state = async (db, k) => ((await db.query('select value from sync_state where key = $1', [k])).rows[0] || {}).value || null;
async function prepare(db) {
  await db.query(fs.readFileSync(path.join(__dirname, '../live.sql'), 'utf8'));
  await db.query('truncate customer_contact'); // practice never holds anyone's phone number or email
  for (const [k, v] of [['server_id', 'practice-' + randomBytes(8).toString('hex')], ['copied_at', new Date().toISOString()], ['live', '1']]) await db.query('insert into sync_state values ($1, $2) on conflict (key) do update set value = excluded.value', [k, v]);
}
async function main() {
  const db = open(), cmd = process.argv[2] || 'run';
  if (cmd !== 'run') {
    try {
      if (cmd === 'prepare') await prepare(db);
      else if (cmd === 'passcode' && /^(crew|office)$/.test(process.argv[3])) {
        // The passcode comes in on standard input, so it never shows in the list of running programs.
        const role = process.argv[3];
        if (process.argv[4] === 'missing') console.log((await db.query('select 1 from passcode where role = $1', [role])).rows[0] ? 'no' : 'yes');
        else { const typed = require('fs').readFileSync(0, 'utf8').trim(), code = await access.setPasscode(db, role, typed); console.log(typed ? `Saved. The practice copy takes that ${role} passcode.` : `Practice ${role} passcode: ${code}`); }
      }
      else if (cmd === 'status') {
        const n = async q => Number((await db.query(q)).rows[0].n);
        console.log(`Practice copy made: ${new Date(await state(db, 'copied_at')).toLocaleString('en-US', { timeZone: ZONE })}`);
        console.log(`On file: ${await n('select count(*) n from boat where deleted_at is null')} boats, ${await n('select count(*) n from task where deleted_at is null and completed_at is null')} open jobs`);
        console.log(`Practice changes so far: ${Number(await state(db, 'live')) - 1}. Phones and computers signed in: ${await n('select count(*) n from device where off_at is null')}. Kept for the office to look at: ${await n('select count(*) n from refused where cleared_at is null')}`);
      } else throw new Error('Use run, prepare, status, or passcode crew|office.');
    } finally { await db.end(); }
    return;
  }
  let id; // the database may still be starting
  for (let i = 0; !id; i++) { try { id = await state(db, 'server_id'); if (!id) throw new Error('not prepared yet'); } catch (err) { if (i % 15 === 0) say('waiting:', err.message); await new Promise(r => setTimeout(r, 2000)); } }
  const server = serve({ db, dir: env.PAGES_DIR || '/pages', info: { id, practice: /^practice-/.test(id), copied: await state(db, 'copied_at') } });
  server.listen(Number(env.PORT || 8080), () => say('ready'));
  process.on('SIGTERM', () => { server.close(); server.closeIdleConnections(); server.idle().then(() => setTimeout(() => process.exit(0), 300)); });
}
if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });
module.exports = { serve, prepare };

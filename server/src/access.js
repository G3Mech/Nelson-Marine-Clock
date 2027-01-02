'use strict';
// Who may talk to the server. A phone types the passcode once and gets a hidden key of its own,
// in a cookie no page can read. Changing the passcode doesn't sign anyone out, and the office can
// turn off one phone without touching the others.
const { scryptSync, randomBytes, timingSafeEqual, createHash, randomInt } = require('crypto');
const { clip } = require('./text');
const COOKIE = '__Host-inlet', KEEP = 400 * 86400, TRIES = 10, WAIT = 15 * 60000, ALL_TRIES = 200;
const sha = v => createHash('sha256').update(v).digest('hex'), hashOf = (code, salt) => scryptSync(code, salt, 32);
const tidy = v => String(v === null || v === undefined ? '' : v).trim().toLowerCase().replace(/[\s-]+/g, '-').slice(0, 200);
const WORDS = ('anchor ballast beacon bilge buoy cabin canvas channel chart clam cleat compass cooler copper cove crab creek current deck dinghy dock dolphin ebb fender flag fluke galley gull gunwale harbor hatch ' +
  'helm heron hull island jetty jib keel knot ladder lantern launch lighthouse line lobster marina marlin marsh mast mooring oar osprey otter oyster paddle pelican piling pilot porpoise propeller pulley ' +
  'raft reef rigging rudder sail sandbar scallop seal shoal signal skiff sloop sound spar squall starboard stern striper surf swell tackle tide tiller transom tuna wake wave wharf whistle winch').split(' ');

const fails = new Map(); let all = { n: 0, until: 0 };
function locked(ip) { const f = fails.get(ip), now = Date.now(); return (f && f.n >= TRIES && f.until > now) || (all.n >= ALL_TRIES && all.until > now); }
function failed(ip) {
  const now = Date.now(), f = fails.get(ip);
  fails.set(ip, { n: (f && f.until > now ? f.n : 0) + 1, until: now + WAIT });
  all = { n: (all.until > now ? all.n : 0) + 1, until: all.until > now ? all.until : now + 3600000 };
  if (fails.size > 5000) fails.clear();
}
// 'office', 'crew' or null; 'locked' after too many wrong ones.
async function roleFor(db, typed, ip) {
  if (locked(ip)) return 'locked';
  const code = tidy(typed);
  if (!code) return null;
  for (const p of (await db.query('select * from passcode order by role desc')).rows) if (timingSafeEqual(hashOf(code, p.salt), Buffer.from(p.hash, 'hex'))) { fails.delete(ip); return p.role; }
  failed(ip); return null;
}
// Keeps the passcode the yard already uses, or makes a new one when none is typed.
async function setPasscode(db, role, typed) {
  const words = [0, 1, 2, 3].map(() => WORDS[randomInt(WORDS.length)]), code = tidy(typed) || words.join('-') + '-' + randomInt(10, 100), salt = randomBytes(16).toString('hex');
  for (const p of (await db.query('select * from passcode where role <> $1', [role])).rows) if (timingSafeEqual(hashOf(code, p.salt), Buffer.from(p.hash, 'hex'))) throw new Error('The crew and office passcodes have to be different.');
  await db.query('insert into passcode (role, salt, hash, made_at) values ($1, $2, $3, now()) on conflict (role) do update set salt = excluded.salt, hash = excluded.hash, made_at = now()', [role, salt, hashOf(code, salt).toString('hex')]);
  return code;
}
const kindOf = ua => { ua = String(ua || ''); const on = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : /Windows/.test(ua) ? 'Windows computer' : /Macintosh/.test(ua) ? 'Mac or iPad' : 'Other device'; return on; };
const cookieOf = req => (new RegExp('(?:^|;\\s*)' + COOKIE + '=([\\w-]{20,100})').exec(req.headers.cookie || '') || [])[1] || '';
const setCookie = key => `${COOKIE}=${key}; Path=/; Max-Age=${key ? KEEP : 0}; HttpOnly; Secure; SameSite=Strict`;
const seen = new Map();
async function deviceOf(db, req) {
  const key = cookieOf(req);
  if (!key) return null;
  const d = (await db.query('select id, role, last_person from device where hash = $1 and off_at is null', [sha(key)])).rows[0];
  if (d && Date.now() - (seen.get(d.id) || 0) > 600000) { seen.set(d.id, Date.now()); await db.query('update device set seen_at = now() where id = $1', [d.id]); d.renew = setCookie(key); }
  return d || null;
}
// Lets this phone in, or lets one that is already in do more. Returns the cookie to set.
async function letIn(db, req, role) {
  const d = await deviceOf(db, req);
  if (d) { if (role === 'office' && d.role !== 'office') await db.query("update device set role = 'office' where id = $1", [d.id]); return setCookie(cookieOf(req)); }
  const key = randomBytes(32).toString('base64url');
  await db.query('insert into device (hash, role, kind) values ($1, $2, $3)', [sha(key), role, kindOf(req.headers['user-agent'])]);
  return setCookie(key);
}
const turnOff = (db, id) => db.query('update device set off_at = now() where id = $1 and off_at is null', [id]);
const usedBy = (db, d, name) => { name = clip(name || '', 60); if (name && name !== d.last_person) return db.query('update device set last_person = $2 where id = $1', [d.id, name]); };
module.exports = { roleFor, setPasscode, deviceOf, letIn, turnOff, usedBy, setCookie, tidy, reset: () => { fails.clear(); all = { n: 0, until: 0 }; } };

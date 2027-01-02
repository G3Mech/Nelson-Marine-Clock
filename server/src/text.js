'use strict';
// Small helpers for reading what the Sheet and the pages write.
const str = v => String(v === null || v === undefined ? '' : v);
const ms = v => { const n = typeof v === 'number' ? v : v instanceof Date ? v.getTime() : Date.parse(v); return Number.isNaN(n) ? null : n; };
const date = v => { const n = v ? ms(v) : null; return n === null ? null : new Date(n); };
const int = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; };
const num = v => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
// "$13.99" and "1,200" count as prices; blank and 0 mean nobody typed one.
const price = v => { const n = Number(str(v).replace(/[$,\s]/g, '')); return n > 0 ? Math.round(n * 10000) / 10000 : 0; };
const woKey = v => str(v).trim().toLowerCase().replace(/^wo\s*#?\s*/, '');
const partKey = p => str(p.partNumber || p.partName || '').trim().toLowerCase();
const sameSupplier = (a, b) => { a = str(a).trim().toLowerCase(); b = str(b).trim().toLowerCase(); return !a || !b || a === b; };
function qty(q) { // "17 gal" is 17 and gal
  const m = str(q).trim().match(/^([\d.]+)\s*([a-zA-Z]*)/), unit = m ? m[2].toLowerCase() : '';
  return { n: m ? (Number(m[1]) || 0) : 1, unit: unit === 'ea' ? '' : unit };
}
const round2 = n => Math.round(n * 100) / 100;
const webLink = v => { const s = str(v).trim(); return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : ''; };
const clip = (v, max) => str(v).replace(/\s+/g, ' ').trim().slice(0, max);
// 28'6", 28.5, 28 ft, 28-6
function feet(v) {
  const m = str(v).match(/(\d+(?:\.\d+)?)\s*(?:'|’|ft\.?|feet|-)?\s*(\d+(?:\.\d+)?)?/i);
  if (!m) return null;
  const n = Number(m[1]) + (m[2] ? Number(m[2]) / 12 : 0);
  return n > 0 && n < 500 ? Math.round(n * 100) / 100 : null;
}
// When the person tapped. Falls back to when it arrived.
function tapped(body, arrived) {
  const sent = body.status === 'active' ? body.activeSince : body.segmentEndedAt;
  const t = Date.parse(sent || body.at || body.tapAt || '');
  return Number.isNaN(t) || t > arrived + 300000 ? arrived : t;
}
const PLACES = { stands: 'On stands', trailer: 'Trailer', left: 'Left the yard', pad: 'Pad', liftwell1: 'Lift well 1', liftwell2: 'Lift well 2', sluice1: 'Sluiceway 1', sluice2: 'Sluiceway 2', sluice3: 'Sluiceway 3' };
module.exports = { str, ms, date, int, num, price, woKey, partKey, sameSupplier, qty, round2, webLink, clip, feet, tapped, PLACES };

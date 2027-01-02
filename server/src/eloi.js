'use strict';
// The newest readings from the Eloi box. Kept in memory only, as the Google script does.
const WATCH = 30000, KEEP = 130000, MAX = 300, OLD = 6 * 3600000;
let last = null, watch = 0, demo = { what: '', until: 0 };
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null), now = () => Date.now();
const example = () => (demo.until > now() ? demo.what : '');
function reading(b) {
  const readings = (Array.isArray(b.readings) ? b.readings : []).slice(0, 12).map(r => { r = r || {}; return { label: String(r.label || '').slice(0, 30), value: num(r.value), unit: String(r.unit || '').slice(0, 10), decimals: Math.min(3, Math.max(0, Math.round(Number(r.decimals) || 0))) }; });
  const t = num(b.t) || 0, unit = String(b.unit || '').slice(0, 30), labels = l => l.map(r => r.label).join('|'), same = last && now() - last.at < OLD && last.unit === unit && last.t <= t && labels(last.readings) === labels(readings);
  let samples = same ? last.samples.slice() : [], newest = samples.length ? samples[samples.length - 1][0] : -1;
  for (const row of (Array.isArray(b.samples) ? b.samples : []).slice(-MAX)) {
    if (!Array.isArray(row) || num(row[0]) === null || row[0] <= newest || row[0] > t) continue;
    newest = row[0]; samples.push([row[0], ...readings.map((r, i) => num(row[i + 1]))]);
  }
  samples = samples.filter(r => r[0] >= t - KEEP).slice(-MAX);
  last = { at: now(), t, unit, source: String(b.source || '').slice(0, 40), readings, samples };
  return { ok: true, watching: watch > now(), example: example() };
}
function setExample(b) { const what = String(b.example || ''); if (!['', 'hot', 'charge', 'idle'].includes(what)) return { error: 'unknown example' }; demo = { what, until: now() + 300000 }; return { ok: true, example: what }; }
function get() { watch = now() + WATCH; const l = last && now() - last.at < OLD ? last : null; return { ok: true, last: l && (({ at, ...rest }) => ({ ...rest, ageMs: Math.max(0, now() - at) }))(l), example: example() }; }
module.exports = { reading, example: setExample, get };

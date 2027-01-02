'use strict';
// The same work goes through the real Google script and through this server, and both must end up the same.
//   CODE_GS=/path/to/Code.gs  DATABASE_URL=postgres://...  npm test
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const { crewOf } = require('./work'), { setup, MIN, HOUR } = require('./harness');
const trace = (g, id) => process.env.TRACE && id ? '\nlines about it:\n' + g.rows('Change List').filter(l => (l.action + l.sent + l.ids + l.result).match(new RegExp(id, 'i'))).map(l => `${l.seq} ${l.at} ${l.action} ${l.sent} -> ${l.ids}`).join('\n') : '';
const tell = d => d.slice(0, 12).map(x => `${x.tab} ${x.id} ${x.field}: Sheet ${x.sheet} | server ${x.server}${x.reason ? ' (' + x.reason + ')' : ''} ${x.about || ''}`).join('\n');

test('every action, random weeks, no differences', async t => {
  const h = await setup(), used = {}, refused = {};
  for (const s of (process.env.SEEDS || '11,22,33').split(',').map(Number)) {
    const g = await h.fresh(), w = crewOf(g, s), T0 = g.clock.t; await h.start(g);
    const names = Object.keys(w.acts), steps = Number(process.env.STEPS || 400); let at = T0;
    for (let i = 0; i < steps; i++) {
      at += w.r() * 20 * MIN + 2 * MIN; if (i % 60 === 59) at += 14 * HOUR;
      if (at < g.clock.t) at = g.clock.t + 1000;
      const name = w.pick(names); w.acts[name](Math.round(at));
      const step = process.env.EVERY ? true : i % 40 === 39;
      if (step) {
        const p = await h.follow(g), d = await h.check(g);
        assert.equal(d.differences.length, 0, `seed ${s}, step ${i} (${name}):\n${tell(d.differences)}\nproblems: ${JSON.stringify(p)}${trace(g, process.env.TRACE === '1' ? (d.differences[0] || {}).id : process.env.TRACE)}`);
        assert.deepEqual(p, [], `seed ${s} step ${i}${trace(g, p[0] && p[0].entity ? p[0].entity : '')}`); assert.deepEqual(d.explained.filter(e => !/replaced|two rows|barcode|twice|the old one|last two bills/.test(e.reason)), []);
        if (i % 160 === 159) { await h.start(g); const again = await h.check(g); assert.equal(again.differences.length, 0, 'after loading again:\n' + tell(again.differences)); }
      }
    }
    for (const k in w.used) used[k] = (used[k] || 0) + w.used[k]; Object.assign(refused, w.refused);
  }
  const src = fs.readFileSync(process.env.CODE_GS || '/mnt/project-files/code-gs-changelist/Code.gs', 'utf8');
  const want = [...src.match(/function routeAction_[\s\S]*?default:/)[0].matchAll(/case '(\w+)'/g)].map(m => m[1]).concat([...src.match(/function adminOps_[\s\S]*?\n}/)[0].matchAll(/^ {4}(admin\w+):/gm)].map(m => m[1]).filter(n => !/^adminGet/.test(n)));
  const missing = want.filter(n => !used[n] && !['logEntry', 'adminMoveTask'].includes(n));
  t.diagnostic('changes by action: ' + JSON.stringify(used)); t.diagnostic('refused by the Sheet: ' + Object.keys(refused).join(' | '));
  assert.deepEqual(missing, [], 'never tried');
});

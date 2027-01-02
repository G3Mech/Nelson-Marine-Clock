'use strict';
// Gets the pages ready to be served from here. The files themselves are the live ones, unchanged:
// each copy is pointed at this server instead of Google. If a page no longer has the words being
// replaced, this stops, so a page that would still talk to the live Sheet can never be served.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { createHash } = require('crypto');
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', json: 'application/json', webmanifest: 'application/manifest+json', mp3: 'audio/mpeg', wasm: 'application/wasm' };
const PAGES = ['index.html', 'board.html', 'admin.html', 'task-history.html', 'eloi.html'], LEAVE_OUT = new Set(['classic.html', 'mobile-beta.html', 'stress-test.js']);
const HERE = "location.origin + '/api'";

function swap(name, text, from, to, need = true) {
  const out = text.replace(from, to);
  if (need && out === text) throw new Error(`${name} has changed: could not find ${from}`);
  return out;
}
function ready(name, text, info) {
  if (PAGES.includes(name)) {
    text = swap(name, text, /const WEBAPP_URL = 'https:\/\/script\.google\.com\/[^']+';/, `const WEBAPP_URL = ${HERE};`);
    text = swap(name, text, /const BUILD_CHECK_URL = '[^']+';/, "const BUILD_CHECK_URL = 'version.json';");
    text = swap(name, text, '<head>', `<head>\n<script>window.NM_SERVER = ${JSON.stringify(info).replace(/</g, '\\u003c')};</script>\n<script src="practice.js"></script>`);
    // The passcode itself is never kept on the phone. Its own hidden key is in the cookie.
    if (name === 'admin.html') {
      text = swap(name, text, 'function storeKey_(k){', "function storeKey_(k){ k = 'this-device';");
      text = swap(name, text, /clearStoredKey_\(\); ADMIN_KEY = '';\s*location\.reload\(\);/, "clearStoredKey_(); ADMIN_KEY = ''; NMPractice.signOut().then(() => location.reload());");
    } else {
      text = swap(name, text, 'function saveCrewKey_(k){', "function saveCrewKey_(k){ if (k) k = 'this-device';");
      text = swap(name, text, "msg.textContent = 'Wrong passcode.';", "msg.textContent = (json && json.message) || 'Wrong passcode.';");
    }
  }
  // A tap waits as long as it takes. It used to be given up on after a day without a clear answer.
  if (name === 'index.html' || name === 'board.html') text = swap(name, text, /const HOLD_LIMIT_MS = [^;]+;/, 'const HOLD_LIMIT_MS = Infinity;');
  if (name === 'nm-conn.js') text = swap(name, text, /\/script\\\.google[^;]+\.test\(url\)/, "/\\/api(\\?|$)/.test(url)");
  // The copy kept for dead spots holds pages only, never answers or pictures.
  if (name === 'sw.js') text = swap(name, text, '!/\\/(version\\.json|sw\\.js|inlet-tabs\\.zip)$/', '!/^\\/(api|photo\\/|phones)/.test(new URL(url).pathname) && !/\\/(version\\.json|sw\\.js|inlet-tabs\\.zip)$/');
  return text;
}
function build(dir, info) {
  const files = new Map(), put = (name, data) => {
    const type = TYPES[path.extname(name).slice(1)], text = /^(text|application\/(json|manifest|wasm))|svg/.test(type);
    files.set('/' + name, { type, data, gz: text ? zlib.gzipSync(data) : null, tag: '"' + createHash('sha256').update(data).digest('hex').slice(0, 20) + '"' });
  };
  for (const sub of ['', 'zxing']) for (const f of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
    const name = path.posix.join(sub, f.name), ext = path.extname(name).slice(1);
    if (!f.isFile() || !TYPES[ext] || LEAVE_OUT.has(name)) continue;
    const raw = fs.readFileSync(path.join(dir, name));
    put(name, /^(html|js)$/.test(ext) && !sub ? Buffer.from(ready(name, raw.toString('utf8'), info)) : raw);
  }
  for (const f of ['practice.js', 'phones.html']) put(f, fs.readFileSync(path.join(__dirname, '../web', f)));
  for (const p of [...PAGES, 'sw.js', 'version.json', 'nm-conn.js']) if (!files.has('/' + p)) throw new Error('Missing page: ' + p);
  for (const [name, f] of files) if (/\.(html|js)$/.test(name) && /script\.google\.com\/macros/.test(f.data.toString('utf8').replace(/^.*script\.google.*$/gm, l => (/^\s*(\*|\/\/|<!--)/.test(l) ? '' : l)))) throw new Error(name + ' would still talk to the live Sheet');
  files.set('/', files.get('/index.html')); files.set('/phones', files.get('/phones.html')); files.delete('/phones.html');
  return files;
}
module.exports = { build };

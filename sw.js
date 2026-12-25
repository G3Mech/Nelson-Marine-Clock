/* Lets the pages open with no signal.
 *
 * Every page, script and picture on this site is fetched from the network first, so a new
 * version shows up as soon as it's live. The copy kept here is only used when the network
 * doesn't answer. Data goes to Google, not through here: each page keeps its own copy.
 */
const CACHE = 'inlet-pages-1', PAGES = ['index.html', 'board.html'], WAIT_MS = 8000;
const here = new URL('./', self.location).href;
// One copy per file, whatever ?v= it was asked with.
const keyOf = url => { const u = new URL(url); return u.origin + (u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname); };
const kept = url => url.startsWith(here) && !/\/(version\.json|sw\.js|inlet-tabs\.zip)$/.test(new URL(url).pathname) && !/\/zxing\//.test(url);

async function put(url, res){ if (res && res.status === 200 && !res.redirected) await (await caches.open(CACHE)).put(keyOf(url), res); }
// Both pages and everything they load, so Shop and Mobile open even if only one was ever used.
async function fill(){
  for (const page of PAGES){
    const res = await fetch(here + page, { cache: 'no-cache' }), html = await res.clone().text();
    await put(here + page, res);
    const files = Array.from(html.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"]+)"/g), m => new URL(m[1], here).href).filter(kept);
    await Promise.all(files.map(f => fetch(f).then(r => put(f, r)).catch(() => {})));
  }
}
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(fill().catch(() => {})); });
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(names => Promise.all(names.filter(n => n.startsWith('inlet-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const q = e.request;
  if (q.method !== 'GET' || q.headers.has('range') || !kept(q.url)) return;
  const net = fetch(q).then(res => { const copy = res.clone(); e.waitUntil(put(q.url, copy).catch(() => {})); return res; });
  net.catch(() => {}); // answered below; a late failure after the saved copy was used is fine
  e.respondWith((async () => {
    const saved = await caches.match(keyOf(q.url));
    if (!saved) return net;
    let timer;
    const slow = new Promise(r => { timer = setTimeout(() => r(saved), WAIT_MS); });
    try{ return await Promise.race([net, slow]); }
    catch(err){ return saved; }
    finally { clearTimeout(timer); }
  })());
});

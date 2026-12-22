// One window of supplier tabs beside Inlet, one tab group per supplier.
// tabs: key (an order, or "one" when every part shares a tab) -> { id, url }
const COLORS = ['blue', 'yellow', 'green', 'red', 'purple', 'cyan', 'orange', 'pink'];
const load = async () => (await chrome.storage.session.get('s')).s || { win: 0, tabs: {}, groups: {} };
const alive = p => p.then(x => x, () => null);

async function open(m) {
  if (!/^https?:\/\//i.test(m.url)) return;
  const s = await load(), b = m.spot;
  const win = s.win && await alive(chrome.windows.get(s.win));
  // A part already open, or another part on the same page, goes to the tab it has.
  const have = s.tabs[m.key] || Object.values(s.tabs).find(t => t.url === m.url);
  let tab = have && await alive(chrome.tabs.get(have.id));
  if (tab) await chrome.tabs.update(tab.id, have.url === m.url ? { active: true } : { active: true, url: m.url });
  else if (win) tab = await chrome.tabs.create({ windowId: win.id, url: m.url });
  else {
    const at = { left: b.left, top: b.top, width: b.width, height: b.height };
    const w = await chrome.windows.create({ url: m.url, ...at });
    await alive(chrome.windows.update(w.id, at)); // some browsers ignore the size on create
    s.win = w.id; s.groups = {}; tab = w.tabs[0];
  }
  // Every part sharing this tab remembers the page it shows now.
  Object.values(s.tabs).forEach(t => { if (t.id === tab.id) t.url = m.url; });
  s.tabs[m.key] = { id: tab.id, url: m.url };
  await chrome.storage.session.set({ s });

  const name = m.group.toLowerCase();
  const group = s.groups[name] && await alive(chrome.tabGroups.get(s.groups[name]));
  if (group) await chrome.tabs.group({ tabIds: tab.id, groupId: group.id });
  else {
    s.groups[name] = await chrome.tabs.group({ tabIds: tab.id, createProperties: { windowId: tab.windowId } });
    await chrome.tabGroups.update(s.groups[name], { title: m.group, color: COLORS[(Object.keys(s.groups).length - 1) % COLORS.length] });
  }
  await chrome.storage.session.set({ s });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function close(m) {
  const s = await load(), ids = m.keys.filter(k => s.tabs[k]).map(k => s.tabs[k].id);
  m.keys.forEach(k => delete s.tabs[k]);
  await chrome.storage.session.set({ s });
  // Another part may still be using the same tab.
  for (const id of new Set(ids)) if (!Object.values(s.tabs).some(t => t.id === id)) await alive(chrome.tabs.remove(id));
}

// One at a time, so "Open all" makes one window and one group.
let queue = Promise.resolve();
chrome.runtime.onMessage.addListener(m => {
  queue = queue.then(() => m.close ? close(m) : open(m)).catch(e => console.warn('Inlet Tabs:', e));
});

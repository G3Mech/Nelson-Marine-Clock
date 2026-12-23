// Runs on Inlet's own pages only. Tells the page the extension is here, and passes
// its open and close requests to background.js.
const root = document.documentElement;
root.dataset.inletTabs = chrome.runtime.getManifest().version;
// The Parts Catalog docks itself on the left whenever it opens in a normal browser window.
if (/\/board\.html$/.test(location.pathname) && ['parts', 'orders'].some(k => new URLSearchParams(location.search).has(k)))
  chrome.runtime.sendMessage({ dock: true });
window.addEventListener('message', e => {
  if (e.source !== window || e.origin !== location.origin || !e.data || !e.data.inletTabs) return;
  try { chrome.runtime.sendMessage(e.data.inletTabs); }
  catch (err) { delete root.dataset.inletTabs; } // the extension was removed or reloaded
});

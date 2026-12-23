/* Shared waffle menu (Navy & Brass). Replaces the contents of #menuOverlay on
 * pages that have the old hamburger menu. The page keeps its own open/close
 * code: it just adds/removes the "show" class on #menuOverlay and uses the
 * ids menuCloseBtn, menuWhoName and menuSwitchUser, which are kept here.
 * Load this right after the #menuOverlay element:
 *   <script src="nm-menu.js" data-current="task-history.html" data-who="1"></script>
 * data-current marks the page's own row "You are here"; data-who="1" shows the
 * signed-in card (only pages that have a signed-in user). */
(function(){
  var sc = document.currentScript, ov = document.getElementById('menuOverlay');
  if (!sc || !ov) return;
  var cur = sc.getAttribute('data-current') || '', who = sc.getAttribute('data-who') === '1';
  var css = '' +
  '.nm-menu{position:fixed;inset:0;z-index:60;display:none;flex-direction:column;overflow-y:auto;background:#0b1a2b;color:#fff;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-user-select:none;user-select:none}' +
  '.nm-menu.show{display:flex}' +
  '.nm-in{width:100%;max-width:480px;margin:0 auto;padding:calc(env(safe-area-inset-top,0px) + 12px) 16px calc(env(safe-area-inset-bottom,0px) + 32px)}' +
  '.nm-top{display:flex;align-items:center;justify-content:space-between;height:56px}' +
  '.nm-title{font-size:24px;font-weight:700}' +
  '.nm-close{width:44px;height:44px;border-radius:50%;border:0;background:rgba(255,255,255,.14);color:#fff;font-size:28px;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}' +
  '.nm-who{display:flex;align-items:center;gap:16px;margin:8px 0 24px;padding:16px;border-radius:20px;background:#16365c}' +
  '.nm-av{width:48px;height:48px;flex:none;border-radius:50%;background:#d9a441;color:#2b1d00;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:700}' +
  '.nm-wt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}' +
  '.nm-lab{font-size:13px;color:#b8cde6}' +
  '.nm-name{font-size:20px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.nm-sw{flex:none;height:40px;padding:0 16px;border-radius:999px;border:1px solid #b8cde6;background:none;color:#fff;font-size:13px;font-weight:600;cursor:pointer}' +
  '.nm-sec{font-size:13px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#b8cde6;margin:8px 8px}' +
  '.nm-list{display:flex;flex-direction:column;border-radius:20px;background:#16365c;overflow:hidden;margin-bottom:24px}' +
  '.nm-item{display:flex;align-items:center;gap:16px;min-height:64px;padding:0 16px;color:#fff;text-decoration:none;font-size:17px;font-weight:600}' +
  '.nm-item+.nm-item{border-top:1px solid rgba(255,255,255,.1)}' +
  '.nm-item:active{background:rgba(255,255,255,.08)}' +
  '.nm-ico{width:40px;height:40px;flex:none;border-radius:12px;background:rgba(217,164,65,.16);color:#d9a441;display:flex;align-items:center;justify-content:center}' +
  '.nm-lbl{flex:1;min-width:0}' +
  '.nm-lbl .tag{margin-left:8px;font-size:11px;color:#2b1d00;background:#d9a441;border-radius:999px;padding:2px 8px;vertical-align:middle}' +
  '.nm-chev{flex:none;color:#b8cde6}' +
  '.nm-here{flex:none;font-size:13px;font-weight:600;color:#d9a441}' +
  '.nm-item.cur{background:rgba(217,164,65,.1)}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  function ico(p){ return '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>'; }
  var chev = '<svg class="nm-chev" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  var MAP = '<path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>';
  var LIST = '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
      CLOCK = '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      HOUSE = '<path d="M3 11l9-8 9 8"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
      TIDE = '<path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 12h15a3 3 0 1 1-3 3"/><path d="M3 19c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
      YARD = '<circle cx="13" cy="4" r="2"/><path d="M12.5 8.5L11 14l3 3 1 4.5M11 14l-1.5 4-3 3M12.5 8.5L9 10.5 8 14M12.5 8.5l2.5 3 3.5 1"/>',
      SCAN = '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><path d="M8 8h3v3H8zM13.5 8H16v3M8 13.5V16h3M13.5 13.5H16V16h-2.5z"/>',
      GAUGE = '<path d="M4 18a9 9 0 1 1 16 0"/><path d="M12 14l4-5"/><circle cx="12" cy="14" r="1.5"/>',
      OFFICE = '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v7.5M12 14.5V22M2 12h7.5M14.5 12H22M5 5l5.23 5.23M13.77 13.77L19 19M19 5l-5.23 5.23M10.23 13.77L5 19"/>',
      SHOP = '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>';
  function item(href, icon, label, extra){
    var here = href === cur && href.indexOf('#') < 0;
    return '<a class="nm-item' + (here ? ' cur' : '') + '" href="' + href + '"' + (extra || '') + '><span class="nm-ico">' + ico(icon) + '</span><span class="nm-lbl">' + label + '</span>' + (here ? '<span class="nm-here">You are here</span>' : chev) + '</a>';
  }
  var html = '<div class="nm-in"><div class="nm-top"><span class="nm-title">Menu</span><button class="nm-close" id="menuCloseBtn" aria-label="Close menu">&times;</button></div>' +
    (who ? '<div class="nm-who"><span class="nm-av" id="menuAvatar">?</span><div class="nm-wt"><span class="nm-lab">Signed in as</span><span class="nm-name" id="menuWhoName">\u2014</span></div><button class="nm-sw" id="menuSwitchUser">Switch user</button></div>' : '') +
    '<nav class="nm-list">' + item('index.html', HOUSE, 'Home') +
    '</nav><nav class="nm-list">' +
      item('index.html#slipchart', MAP, 'Slip Chart') + item('index.html#yardwalk', YARD, 'Yard Walk') + item('index.html#tides', TIDE, 'Tide &amp; wind') + item('index.html#scan', SCAN, 'QR Scanner') + item('task-history.html', CLOCK, 'Task History') + item('eloi.html', GAUGE, 'Eloi') +
    '</nav><div class="nm-sec">Switch Mode</div><nav class="nm-list">' +
      item('board.html', SHOP, 'Shop Mode (Tablet or PC Only)', ' onclick="return window.confirmShopMode ? confirmShopMode() : true"') +
      item('board.html?parts', LIST, 'Parts Catalog (PC Only)') +
      item('admin.html', OFFICE, 'Office') +
    '</nav></div>';
  ov.className = 'nm-menu'; ov.innerHTML = html;
  var n = document.getElementById('menuWhoName'), av = document.getElementById('menuAvatar');
  if (n && av){ var sync = function(){ var t = (n.textContent || '').trim(); av.textContent = t && t !== '\u2014' ? t.charAt(0).toUpperCase() : '?'; }; new MutationObserver(sync).observe(n, { childList: true, characterData: true, subtree: true }); sync(); }
})();

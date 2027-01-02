/* Added to every page this server hands out, before anything else runs. */
(function(){
  const S = window.NM_SERVER || {}, KEY = 'nm_server_id', KEEP = ['nmb_crew_key', 'nmAdminKey'];
  // Taps made on one practice copy must never be sent to the next one, or to the real server
  // when this address becomes the real one. Only ever clears what was practice.
  try{
    const was = localStorage.getItem(KEY);
    if (was !== S.id && /^practice-/.test(was || '')){
      Object.keys(localStorage).forEach(k => { if (KEEP.indexOf(k) === -1 || !S.practice) localStorage.removeItem(k); });
      try{ indexedDB.deleteDatabase('nmbWaitingPhotos_v1'); }catch(e){}
    }
    localStorage.setItem(KEY, S.id);
  }catch(e){}
  // Ask the phone not to clear waiting taps when it runs low on space.
  try{ if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }catch(e){}
  window.NMPractice = { signOut: () => fetch('/api', { method: 'POST', body: '{"action":"signOut"}' }).catch(() => {}) };
  if (!S.practice || window.parent !== window) return;
  document.title = 'PRACTICE ' + document.title;
  document.addEventListener('DOMContentLoaded', function(){
    const el = document.createElement('div');
    el.id = 'nmPractice';
    el.innerHTML = '<style>#nmPractice{position:fixed;inset:0;z-index:2147483000;pointer-events:none;border:5px solid #e8590c;box-sizing:border-box}' +
      '#nmPractice button{pointer-events:auto;position:absolute;left:50%;top:-1px;transform:translateX(-50%);border:0;border-radius:0 0 10px 10px;background:#e8590c;color:#fff;font:700 12px/1.3 system-ui,sans-serif;letter-spacing:.08em;padding:3px 14px 5px;max-width:86vw}' +
      '#nmPractice button.open{letter-spacing:0;font-size:14px;padding:10px 16px}@media print{#nmPractice{display:none}}</style><button type="button">PRACTICE</button>';
    const b = el.querySelector('button');
    b.onclick = () => { b.textContent = b.classList.toggle('open') ? 'Practice copy. Nothing here changes the real Inlet. Copied ' + new Date(S.copied).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '.' : 'PRACTICE'; };
    document.documentElement.appendChild(el);
  });
})();

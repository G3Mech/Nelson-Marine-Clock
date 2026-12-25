// Spoken welcome on the Office page, only once the passcode is in and the data has loaded.
// Opening the page plays the welcome. If something is waiting on the office it plays the
// "attention" line instead, and also plays that when something comes up later.
// Each line then stays quiet for 6 hours, remembered on this computer.
(function(){
  const COOLDOWN_MS = 6 * 3600000;
  const ACTIVE_MS = 10 * 60000;      // nobody at the computer for this long: hold it until they're back
  const LOAD_EVERY_MS = 5 * 60000;   // how often to look for newly finished jobs and estimates from other tabs
  const KEY = 'nmbOfficeVoice_v2';   // change the number to make every computer play again: { welcome: time last played, attention: time last played }
  const sounds = { welcome: new Audio('welcome.mp3'), attention: new Audio('welcome-attention.mp3') };
  let activeAt = Date.now(), loadedAt = 0, held = '', playing = false;

  function played(){ try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e){ return {}; } }
  function ready(name){ return !(Date.now() - (played()[name] || 0) < COOLDOWN_MS); }
  function mark(name){
    const all = played(); all[name] = Date.now();
    if (name === 'attention') all.welcome = all.attention;   // it's a welcome too, so not one after the other
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e){}
  }
  function play(name){
    if (playing) return;
    if (!ready(name)){ held = ''; return; }
    playing = true;
    sounds[name].play().then(() => { held = ''; mark(name); }, () => { held = name; })   // blocked: wait for a click
      .then(() => { playing = false; });
  }

  // Waiting on the office, from the same lists as the Today page: work with no
  // work order number, finished jobs to bill, stuck jobs and QuickBooks estimates.
  // "Check the time" and "On the clock now" never set it off.
  async function actionNeeded(){
    if (!DATA.completedTasks || !DATA.qbPendingImports || Date.now() - loadedAt > LOAD_EVERY_MS){
      loadedAt = Date.now();
      try {
        await loadCompleted_();
        DATA.qbPendingImports = (await run('adminGetPendingQBImports')) || [];
        document.getElementById('qbBadge').textContent = DATA.qbPendingImports.length || '';
      } catch (e){}   // offline: go by what is loaded
    }
    const L = todayLists_();
    return L.yard.length + L.ready.length + L.stuck.length + (DATA.qbPendingImports || []).length > 0;
  }

  async function checkAttention(){
    if (held === 'attention' || !ready('attention') || loginVisible_() || document.hidden || Date.now() - activeAt > ACTIVE_MS) return;
    if (await actionNeeded()) play('attention');
  }

  ['pointermove', 'pointerdown', 'keydown', 'wheel'].forEach(ev =>
    document.addEventListener(ev, () => { activeAt = Date.now(); }, { passive: true, capture: true }));
  ['click', 'keydown'].forEach(ev => document.addEventListener(ev, () => { if (held) play(held); }, true));

  initialLoadPromise.then(async () => {
    if (ready('attention') && await actionNeeded()) play('attention'); else play('welcome');
    setInterval(checkAttention, 10000);
  });
})();

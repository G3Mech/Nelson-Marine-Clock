// A spoken welcome the first time each day someone signs in on this device.
// Shop: when they pick their name. Mobile: when they pick their name, or open it
// already signed in. A different line plays if they have paused jobs.
(function(){
  if (window.top !== window) return;                 // pages shown inside Shop stay quiet
  const KEY = 'nmbWelcomed_v1';                      // { name: day last welcomed }
  const sounds = { ok: new Audio('welcome.mp3'), paused: new Audio('welcome-attention.mp3') };
  let waiting = null, freshAt = 0, unlocked = false;

  const today = () => new Date().toDateString();
  function seen(){ try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e){ return {}; } }

  function hasPaused(who){
    const segs = DATA.timeSegments || [];
    return (DATA.tasks || []).some(t => {
      if (t.status === 'done' || t.status === 'flagged') return false;
      const done = String(t.doneRequested || '').split(',').map(x => x.trim());
      if (done[0] === 'yes' || done.indexOf(who) !== -1) return false;
      const mine = segs.filter(s => s.taskId === t.taskId && s.employee === who);
      if (!mine.length || mine.some(s => !s.endedAt)) return false;
      return !mine.reduce((a, b) => String(b.startedAt) > String(a.startedAt) ? b : a).finished;
    });
  }

  function play(sound){
    sound.muted = false;
    sound.currentTime = 0;
    const p = sound.play();
    if (p) p.catch(() => { waiting = sound; });      // blocked until the screen is tapped
  }

  function welcome(who){
    // Only with a recent answer from the marina system, so the paused check isn't stale.
    // Mobile keeps its own time of the last good answer (it cancels requests, so
    // reading them from here is unreliable). Shop uses the one noted below.
    const last = typeof netLog_ !== 'undefined' ? netLog_.okAt : freshAt;
    if (!who || Date.now() - (last || 0) > 60000 || typeof DATA === 'undefined' || !DATA) return;
    const all = seen();
    if (all[who] === today()) return;
    all[who] = today();
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e){}
    play(sounds[hasPaused(who) ? 'paused' : 'ok']);
  }

  // Any tap: play a welcome that was blocked, and let iPhones play the other sounds later.
  function onTap(){
    const held = waiting; waiting = null;
    if (held) play(held);
    if (unlocked) return;
    unlocked = true;
    Object.values(sounds).filter(s => s !== held && s.paused).forEach(s => {
      s.muted = true;
      const p = s.play();
      const reset = () => { if (!s.muted) return; s.pause(); s.currentTime = 0; s.muted = false; };
      if (p) p.then(reset, () => { reset(); unlocked = false; }); else reset();
    });
  }
  ['click', 'keydown'].forEach(ev => document.addEventListener(ev, onTap, true));

  const realFetch = window.fetch;
  window.fetch = function(input){
    const answer = realFetch.apply(this, arguments);
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (/[?&]action=getAll\b/.test(url)){
      answer.then(res => res.clone().json()).then(j => { if (j && !j.error) freshAt = Date.now(); }).catch(() => {});
    }
    return answer;
  };

  // Shop: picking a name. Caught before the page acts on it, so a job being
  // resumed by the same tap still counts as paused.
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('#whoamiButtons [data-name]');
    if (b) welcome(b.dataset.name);
  }, true);

  // Shop's Test button: going into Test forgets who has been welcomed, so it can be tried again.
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('#testBoatBtn');
    if (b && b.getAttribute('aria-pressed') === 'false') try { localStorage.removeItem(KEY); } catch (x){}
  }, true);

  // Mobile.
  if (typeof saveCurrentUser === 'function'){
    const save = saveCurrentUser;
    window.saveCurrentUser = function(name){ welcome(name); return save.apply(this, arguments); };
    setInterval(() => { if (!document.hidden) welcome(currentUser); }, 1000);
  }
})();

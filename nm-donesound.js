// Now and then, plays a recording after a Done has been saved. Used by Shop and Mobile.
// It watches the save requests and never changes them.
(function(){
  const CHANCE = 1 / 3;
  const FRESH_MS = 2 * 60000;      // a Done that waited offline longer than this stays quiet
  const sound = new Audio('done-pun.mp3');
  sound.preload = 'auto';
  let unlocked = false;

  // iPhones only allow sound later if it was started once from a tap.
  function unlock(){
    if (unlocked) return;
    unlocked = true;
    sound.muted = true;
    const p = sound.play();
    const reset = ok => { if (!sound.muted) return; sound.pause(); sound.currentTime = 0; sound.muted = false; if (!ok) unlocked = false; };
    if (p) p.then(() => reset(true), () => reset(false)); else reset(true);
  }
  ['touchend','click','keydown'].forEach(ev => document.addEventListener(ev, unlock, { passive: true, capture: true }));

  function isDone(body){
    return (body.action === 'clockOut' && body.done === true) || (body.action === 'updateTask' && body.status === 'done');
  }
  function maybePlay(){
    if (Math.random() >= CHANCE) return;
    sound.muted = false;
    sound.currentTime = 0;
    const p = sound.play();
    if (p) p.catch(() => {});
  }

  const realFetch = window.fetch;
  window.fetch = function(input, opts){
    const answer = realFetch.apply(this, arguments);
    let body = null;
    try { if (opts && opts.method === 'POST') body = JSON.parse(opts.body); } catch (_) {}
    if (body && isDone(body)){
      const tapped = body.tapAt ? new Date(body.tapAt).getTime() : Date.now();
      if (!(Date.now() - tapped > FRESH_MS)){
        answer.then(res => res.clone().json()).then(json => { if (json && !json.error) maybePlay(); }).catch(() => {});
      }
    }
    return answer;
  };
})();

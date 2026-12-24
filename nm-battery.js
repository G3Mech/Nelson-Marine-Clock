// Warns when a device running Inlet is about to die: a banner plus a recorded line.
// Uses the Battery Status API (Chrome, Edge, Android). Safari and Firefox don't have
// it, so this does nothing there.
(function(){
  if (!navigator.getBattery || window.top !== window) return;   // pages shown inside Shop stay quiet
  const LOW = 10;                  // percent
  const sound = new Audio('battery-low.mp3');
  sound.preload = 'auto';
  let warned = false;              // once per discharge
  let waitingForTap = false;
  let banner = null;

  // Browsers can block sound until someone has touched the page. If so, play on the next tap.
  function play(){
    const p = sound.play();
    if (p) p.then(() => { waitingForTap = false; }).catch(() => { waitingForTap = true; });
  }
  document.addEventListener('click', () => { if (waitingForTap){ waitingForTap = false; play(); } }, true);

  function show(pct){
    if (!banner){
      banner = document.createElement('div');
      banner.id = 'nmBatteryBanner';
      banner.setAttribute('role', 'alert');
      banner.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:100000;' +
        'background:#b3261e;color:#fff;font:600 16px system-ui,sans-serif;padding:12px 18px;border-radius:12px;' +
        'box-shadow:0 4px 16px rgba(0,0,0,.35);white-space:nowrap;pointer-events:none;';
      document.body.appendChild(banner);
    }
    banner.textContent = 'Battery ' + pct + '% - plug in the charger';
  }

  function check(b){
    const pct = Math.round(b.level * 100);
    if (b.charging || pct > LOW){
      if (banner){ banner.remove(); banner = null; }
      sound.pause(); sound.currentTime = 0;
      warned = false; waitingForTap = false;
      return;
    }
    show(pct);
    if (!warned){ warned = true; play(); }
  }

  navigator.getBattery().then(b => {
    b.addEventListener('levelchange', () => check(b));
    b.addEventListener('chargingchange', () => check(b));
    check(b);
  }).catch(() => {});
})();

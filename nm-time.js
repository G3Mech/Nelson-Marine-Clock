/*
 * nm-time.js -- the time a tap is stamped with, on Mobile and Shop.
 *
 * Clock taps and running timers use this device's clock. If that clock is wrong,
 * the hours are wrong, so each answer from the marina system carries its own
 * time and a device that is more than a minute out corrects itself. The
 * correction is remembered, so taps made later with no signal are right too.
 * A device with a correct clock behaves exactly as before.
 */
const NMTime = (function(){
  const KEY = 'nelsonMarineTimeOffset';
  let off = 0;
  try{ off = Number(localStorage.getItem(KEY)) || 0; }catch(e){}
  return {
    // askedAt: Date.now() when the request left.
    sync(serverNow, askedAt){
      const got = Date.now();
      // A slow answer (or a phone that slept on it) says nothing about the clock.
      if (!serverNow || got - askedAt > 30000) return;
      const d = serverNow - got;
      off = Math.abs(d) > 60000 ? d : 0;
      try{ localStorage.setItem(KEY, String(off)); }catch(e){}
    },
    offset(){ return off; },
    now(){ return Date.now() + off; },
    iso(){ return new Date(Date.now() + off).toISOString(); }
  };
})();

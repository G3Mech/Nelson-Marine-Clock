/* Where boats are put, from Mobile and Shop: shown at once, sent when there's signal.
 *
 * const moves = NMBMoves.create({ key, data, post, fresh, keep, online, holdMs, onChange, onPlaced, onRevert })
 *   key       the localStorage list they wait in
 *   data()    the page's current data
 *   post(action, body)   sends one change; its errors carry isNetworkError, isAuthError, ...
 *   fresh()   what the Sheet says right now
 *   keep(key, value)     saves to localStorage
 *   online()  false: don't try. onOffline() is told when a send finds no signal.
 *   onRevert(boatId, why)  the move couldn't be kept; the Sheet's own spot stands.
 *
 * moves.move(boatId, key, where, who)   a key is 'slip:<slipId>', 'stands', 'pad', ... or 'none'
 * moves.apply(data)  lays unsaved moves over data that just came in
 *
 * They have their own list, apart from the clock taps, so a slow move never holds up a
 * clock. They go one at a time in the order they were made, so a quick Undo or a boat
 * going into a slip that was just emptied can't reach the Sheet before the move it
 * depends on. They survive a dead spot, a reload or the app closing.
 */
(function(){
  const typeOf = key => key === 'none' ? '' : key; // 'none' = back to having no location (Undo)
  const isSlip = key => key.indexOf('slip:') === 0;
  function placeOf(d, boatId){
    const l = (d.locations || []).find(x => x.boatId === boatId), b = (d.boats || []).find(x => x.boatId === boatId);
    return l ? 'slip:' + l.slipId : (b && b.locType) || 'none';
  }
  function put(d, boatId, key){
    const locs = d.locations || [], boat = (d.boats || []).find(b => b.boatId === boatId);
    locs.forEach(l => { if (l.boatId === boatId) l.boatId = ''; });
    if (isSlip(key)){ const l = locs.find(x => x.slipId === key.slice(5)); if (l) l.boatId = boatId; if (boat) boat.locType = ''; }
    else if (boat) boat.locType = typeOf(key);
  }

  function create(o){
    // A refresh that left for the server before a move was saved would put the boat
    // back where it was for a while. So each move made here is laid over every fetch
    // until the move is saved and the fetched data shows it (2 minute cap).
    const pending = {};
    const placedAt = {}; // boatId -> when this page last put it somewhere
    let busy = false;
    const list = () => { try{ return JSON.parse(localStorage.getItem(o.key) || '[]'); } catch(e){ return []; } };
    const save = v => o.keep(o.key, v);
    const patch = (id, change) => save(list().map(m => m.id === id ? Object.assign(m, change) : m));

    function apply(json){
      if (!json) return;
      // Moves still waiting to be sent keep showing, however long that takes.
      list().forEach(m => { if (!m.placed) pending[m.boatId] = { key: m.key, at: Date.now(), saving: true }; });
      Object.keys(pending).forEach(boatId => {
        const p = pending[boatId];
        if (Date.now() - p.at > 120000 || (!p.saving && placeOf(json, boatId) === p.key)){ delete pending[boatId]; return; }
        put(json, boatId, p.key);
      });
    }
    function move(boatId, key, where, who){
      const d = o.data(), boat = d.boats.find(b => b.boatId === boatId);
      const m = { id: 'mv' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10), boatId, key, where,
        wasAt: placeOf(d, boatId), hadLoc: (boat && boat.locType) || '', employee: who || '', at: new Date().toISOString() };
      put(d, boatId, key);
      pending[boatId] = { key, at: Date.now(), saving: true };
      save(list().concat(m));
      o.onChange();
      flush();
      return where;
    }
    // Writes one move. False if someone else has moved the boat since: theirs stands.
    async function place(m){
      const locType = typeOf(m.key);
      let cur = m.wasAt, curLoc = m.hadLoc;
      // Just tapped: send it straight away. Waited or half sent: look first, because the
      // boat may already be there (lost reply) or somewhere newer (another device).
      const waited = Date.now() - Date.parse(m.at) > 20000 && !(Date.now() - (placedAt[m.boatId] || 0) < 60000);
      if (m.started || waited){
        const d = await o.fresh(), b = d.boats.find(x => x.boatId === m.boatId);
        if (!b) throw new Error('that boat is no longer in the system');
        cur = placeOf(d, m.boatId); curLoc = b.locType || '';
        // Half sent: out of its old slip but not yet written to the new spot.
        const between = m.started && isSlip(m.wasAt) && cur === (m.hadLoc || 'none');
        if (cur !== m.key && cur !== m.wasAt && !between) return false;
      }
      patch(m.id, { started: true });
      const from = isSlip(cur) ? cur.slice(5) : '';
      if (isSlip(m.key)){
        if (cur !== m.key) await o.post(from ? 'moveBoat' : 'placeBoatInSlip', from ? { fromLocationId: from, toLocationId: m.key.slice(5) } : { boatId: m.boatId, toLocationId: m.key.slice(5) });
        if (curLoc) await o.post('updateBoat', { id: m.boatId, locType: '' });
      } else {
        if (from) await o.post('clearSlip', { locationId: from });
        if (from || curLoc !== locType) await o.post('updateBoat', { id: m.boatId, locType });
      }
      return true;
    }
    async function flush(){
      if (busy || !o.online()) return;
      busy = true;
      try{
        let m;
        while ((m = list()[0])){
          const later = () => list().some(x => x.boatId === m.boatId && x.id !== m.id);
          const drop = all => save(list().filter(x => all ? x.boatId !== m.boatId : x.id !== m.id));
          const revert = why => { drop(true); delete pending[m.boatId]; o.onRevert(m.boatId, why); };
          try{
            if (!m.placed){
              if (!await place(m)){ revert('moved by someone else since, so their spot was kept.'); continue; }
              patch(m.id, { placed: true }); placedAt[m.boatId] = Date.now();
              if (!later() && pending[m.boatId]) pending[m.boatId].saving = false;
              o.onPlaced();
            }
            // wasAt goes along so the Office history can tell when a boat was simply put back.
            try{ await o.post('logBoatLocation', { opId: m.id, boatId: m.boatId, where: m.where, type: (isSlip(m.key) ? 'slip' : typeOf(m.key)) + '@' + m.wasAt, slipId: isSlip(m.key) ? m.key.slice(5) : '', employee: m.employee, at: m.at }); }
            catch(err){ if (!err.isServerError) throw err; }
            drop();
          } catch(err){
            if (err.isAuthError) break;
            if (err.isNetworkError){ if (o.onOffline) o.onOffline(); break; }
            if (err.isTransientError || err.isGarbled){
              if (!m.heldSince){ patch(m.id, { heldSince: Date.now() }); break; }
              if (Date.now() - m.heldSince < o.holdMs) break;
            }
            if ((list()[0] || {}).placed) drop();   // the boat is right; only its history line is missing
            else revert('could not save where it is (' + (err.message || err) + '). Please set it again.');
          }
        }
      } finally { busy = false; o.onChange(); }
    }
    return { list, apply, move, flush };
  }
  window.NMBMoves = { create };
})();

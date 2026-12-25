// What the crew does over and over, worked out from past jobs and parts.
// Shared by Mobile (index.html) and Shop (board.html).
(function(){
  const TEST_BOAT = 'b999', DAY = 86400000;
  const isMove = t => !!(t.moveType || /^\s*(launch|haul|move)/i.test(t.name || ''));
  // "Oil change, oil filter & antifreeze." and "Oil, oil filter and antifreeze" are the same job.
  function jobKey(name){
    return String(name || '').toLowerCase().replace(/\bchange\b/g, '').split(/,|&|\+|\band\b/).map(x => x.replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean).sort().join('|');
  }
  // Jobs done at least twice, most often first, worded the way they're usually worded.
  // Leaves out the ones already open on this boat.
  function common(data, boatId, max){
    const open = {}, by = {};
    (data.tasks || []).forEach(t => { if (t.boatId === boatId && t.status !== 'done') open[jobKey(t.name)] = true; });
    const seen = {};
    (data.completedTasks || []).concat(data.tasks || []).forEach(t => {
      const name = String(t.name || '').trim(), k = jobKey(name);
      if (!k || seen[t.taskId] || t.boatId === TEST_BOAT || isMove(t)) return;
      seen[t.taskId] = true;
      const j = by[k] || (by[k] = { n: 0, last: '', words: {} });
      j.n++; j.words[name] = (j.words[name] || 0) + 1;
      if (String(t.completedAt || '') > j.last) j.last = String(t.completedAt);
    });
    return Object.keys(by).filter(k => by[k].n > 1 && !open[k])
      .sort((a, b) => by[b].n - by[a].n || by[b].last.localeCompare(by[a].last)).slice(0, max || 6)
      .map(k => Object.keys(by[k].words).sort((a, b) => by[k].words[b] - by[k].words[a])[0]);
  }

  const low = v => String(v || '').trim().toLowerCase();
  const partKey = p => low(p.partNumber) || low(p.partName) + '|' + low(p.supplier);
  // The parts this boat took the last time parts went on it, for the finish screen.
  // when: the day; parts: the ones not on this job yet; ids: all of them, already added or not.
  function lastParts(data, t){
    const none = { when: '', parts: [], ids: {} };
    if (!t || isMove(t)) return none;
    const open = {}, have = {};
    (data.tasks || []).forEach(x => { if (x.status !== 'done') open[x.taskId] = true; });
    const boat = (data.parts || []).filter(p => p.boatId === t.boatId && p.partName);
    boat.forEach(p => { if (p.taskId === t.taskId) have[partKey(p)] = true; });
    (data.partOrders || []).forEach(o => { if (o.taskId === t.taskId && o.status === 'held') have[partKey(o)] = true; });
    const past = boat.filter(p => p.taskId !== t.taskId && !open[p.taskId] && Date.now() - Date.parse(p.loggedAt) > DAY)
      .sort((a, b) => String(b.loggedAt).localeCompare(String(a.loggedAt)));
    if (!past.length) return none;
    const newest = Date.parse(past[0].loggedAt), visit = past.filter(p => newest - Date.parse(p.loggedAt) < 3 * DAY), ids = {};
    visit.forEach(p => { ids[p.partId] = true; });
    return { when: past[0].loggedAt, ids, parts: visit.filter(p => { const k = partKey(p); return have[k] ? false : (have[k] = true); }) };
  }
  window.NMBJobs = { common, lastParts };
})();

'use strict';
// A made-up crew and office, doing everything the pages can do, in a random but repeatable order.
const DAY = 86400000, MIN = 60000, iso = t => new Date(Math.round(t)).toISOString();
function crewOf(g, seed) {
  let s = seed, op = 0;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647, pick = a => a[Math.floor(r() * a.length)], chance = p => r() < p;
  const P = ['Nick', 'Cory', 'Doug'], B = ['b1', 'b2', 'b3', 'b4'], used = {}, refused = {};
  const note = (a, res) => { used[a] = (used[a] || 0) + (res && res.error ? 0 : 1); if (res && res.error) refused[a + ': ' + res.error + ' ' + (res.message || '')] = 1; return res; };
  const crew = (action, body, at, opId) => note(action, g.post({ action, ...body, opId: opId || 'op' + seed + '-' + op++ }, at ? Math.round(at) : undefined));
  const office = (name, ...args) => { const res = g.post({ action: 'admin', key: 'office', op: name, args: JSON.parse(JSON.stringify(args)) }); return note(name, res.error ? res : res.result && res.result.error ? res.result : { ok: true, ...(res.result || {}) }); };
  const clock = { on: {} };
  const open = b => g.rows('Active Tasks').filter(t => !b || t.boatId === b), done = () => g.rows('Completed Tasks');
  let n = 0;
  const PARTS = [['Oil filter', '18-7906-2', 'Mesco', 13.99], ['Impeller', '47-43026', 'Mesco', 41.5], ['Zinc', '', 'Hamilton', 6], ['Oil', 'SAE30', '', 5.25], ['Belt', 'AX38', 'NAPA', 19]];
  const part = () => { const [partName, partNumber, supplier, p] = pick(PARTS); return { partName, partNumber, supplier: chance(.8) ? supplier : pick(['Mesco', 'NAPA', 'Hamilton']), listPrice: chance(.8) ? String(Math.round(p * (0.9 + r() * .2) * 100) / 100) : '' }; };
  const clockTo = t => { if (t > g.clock.t) g.clock.t = Math.round(t); };

  function tapClock(t) { // one person's own clock: start, pause, done, sometimes typed in or moved back
    const who = pick(P), jobs = open().filter(j => j.boatId !== 'b999'), j = pick(jobs), on = clock.on[who];
    if (on && chance(.65)) {
      if (chance(.1)) return crew('startedEarlier', { taskId: on.id, employee: who, startedAt: iso(on.at - 10 * MIN), tapAt: iso(t) }, t);
      delete clock.on[who];
      return crew('clockOut', { taskId: on.id, employee: who, done: chance(.6), at: iso(t) }, t);
    }
    if (!j) return;
    if (!on && chance(.08)) return crew('clockOut', { taskId: j.taskId, employee: who, done: true, startedAt: iso(t - 45 * MIN), at: iso(t), note: 'forgot to start' }, t);
    if (chance(.05)) return crew('clockOut', { taskId: j.taskId, employee: who, done: true, at: iso(t) }, t);
    clock.on[who] = { id: j.taskId, at: t };
    crew('clockIn', { taskId: j.taskId, employee: who, at: iso(t) }, t);
  }
  const acts = {
    addTask: t => crew('addTask', { boatId: pick(B), name: pick(['Oil, oil filter', 'Haul', 'Bottom paint', 'Launch', 'Impeller']) + ' ' + ++n, employee: pick(P), estimateMin: chance(.5) ? 30 * (1 + Math.floor(r() * 6)) : '', tapAt: iso(t), billMode: chance(.1) ? 'complete' : undefined }, t),
    clock: tapClock, clock2: tapClock, clock3: tapClock, clock4: tapClock, clock5: tapClock, clock6: tapClock,
    updateTask(t) {
      const k = r(), j = pick(open()), d = pick(done().filter(x => x.status === 'done'));
      if (k < .3 && j) return crew('updateTask', { taskId: j.taskId, note: 'note ' + ++n, tapAt: iso(t) }, t);
      if (k < .5 && j && j.status !== 'active') return crew('updateTask', { taskId: j.taskId, status: 'flagged', segmentEndedAt: iso(t) }, t);
      if (k < .6 && j && j.status === 'flagged') return crew('updateTask', { taskId: j.taskId, status: 'pending', segmentEndedAt: iso(t) }, t);
      if (k < .8 && d) return crew('updateTask', { taskId: d.taskId, status: 'pending', tapAt: iso(t) }, t);
      if (j && j.status !== 'active') return crew('updateTask', { taskId: j.taskId, status: 'done', employee: pick(P), tapAt: iso(t) }, t);
    },
    deleteTask: t => { const j = pick(open()); return j && crew('deleteTask', { taskId: j.taskId }, t); },
    reorderTasks: t => { const l = open('b1').map(x => x.taskId).reverse(); return l.length && crew('reorderTasks', { orderedIds: l }, t); },
    uploadPhoto: t => crew('uploadPhoto', { boatId: pick(B), taskId: chance(.6) && open()[0] ? pick(open()).taskId : '', imageData: 'AQID', mimeType: 'image/jpeg', employee: pick(P), tapAt: iso(t) }, t),
    deletePhoto: t => { const p = pick(g.rows('Photos')); return p && chance(.3) && crew('deletePhoto', { photoId: p.photoId }, t); },
    addPart: t => { const j = pick([...open(), ...done().slice(-3)]); return j && crew('addPart', { ...part(), taskId: j.taskId, boatId: j.boatId, quantity: pick(['1', '2', '3 gal', '']), employee: pick(P), tapAt: iso(t) }, t); },
    addPart2: t => crew('addPart', { ...part(), taskId: '', boatId: pick(B), quantity: '1', employee: pick(P), tapAt: iso(t) }, t),
    updatePart: t => { const p = pick(g.rows('Parts')); return p && crew('updatePart', { partId: p.partId, ...pick([{ quantity: String(1 + Math.floor(r() * 4)) }, { listPrice: '9.5' }, { supplier: 'NAPA' }, { taskId: (pick(open(p.boatId)) || {}).taskId || '' }]), employee: pick(P), tapAt: iso(t) }, t); },
    deletePart: t => { const p = pick(g.rows('Parts')); return p && crew('deletePart', { partId: p.partId, employee: pick(P), tapAt: iso(t) }, t); },
    requestParts: t => { const j = pick(open()), p = part(); return crew('requestParts', { employee: pick(P), tapAt: iso(t), items: [{ orderId: 'ord' + seed + '-' + ++n, ...p, priceTyped: !!p.listPrice, quantity: 1 + Math.floor(r() * 3), unit: chance(.2) ? 'gal' : 'ea', link: chance(.4) ? 'https://example.com/p' + n : '', boatId: j ? j.boatId : '', taskId: j ? j.taskId : '' }] }, t); },
    setPartOrder: t => { const o = pick(g.rows('Part Orders').filter(x => x.status !== 'used' && x.status !== 'cancelled')); return o && crew('setPartOrder', { orderId: o.orderId, status: { toorder: 'ordered', ordered: 'received', held: pick(['ordered', 'held']), stock: pick(['ordered', 'stock']) }[o.status], employee: pick(P), tapAt: iso(t), ...(chance(.3) ? { listPrice: String(20 + Math.floor(r() * 9)) } : {}), ...(chance(.2) ? { link: 'https://example.com/o' } : {}), ...(chance(.2) ? { quantity: 2 } : {}) }, t); },
    setPartOrder2: t => acts.setPartOrder(t),
    releaseParts: t => { const o = pick(g.rows('Part Orders').filter(x => x.status === 'held')); return o && crew('releaseParts', { taskId: o.taskId, orderIds: [o.orderId] }, t); },
    savePartInfo(t) {
      const p = part(), k = r();
      if (k < .3) return crew('savePartInfo', { ...p, listPrice: undefined, inStock: Math.floor(r() * 12), link: 'https://example.com/s', employee: pick(P), tapAt: iso(t) }, t);
      if (k < .7) return crew('savePartInfo', { ...p, addStock: 1 + Math.floor(r() * 5), barcode: pick(['012345678905', '4006381333931']), employee: pick(P), tapAt: iso(t) }, t);
      const i = pick(g.rows('Parts Inventory')); if (!i) return;
      return crew('savePartInfo', { partName: i.partName, partNumber: chance(.5) ? i.partNumber : 'NEW-' + ++n, supplier: pick([i.supplier, 'NAPA']), oldKey: String(i.partKey), oldSupplier: i.supplier, employee: pick(P), tapAt: iso(t) }, t);
    },
    addPartPrice: t => { const p = part(); return crew('addPartPrice', { ...p, listPrice: undefined, price: chance(.9) ? String(10 + Math.floor(r() * 20)) : '', supplierNumber: chance(.3) ? 'S-' + ++n : '', link: chance(.3) ? 'https://example.com/a' : '', usualSupplier: chance(.3) ? 'Mesco' : '', employee: pick(P), tapAt: iso(t) }, t); },
    combineParts: t => { const l = g.rows('Parts Inventory'), a = pick(l), b = pick(l); return a && a !== b && chance(.5) && crew('combineParts', { fromKey: String(a.partKey), toKey: String(b.partKey), partName: b.partName, partNumber: b.partNumber, supplier: b.supplier, employee: pick(P), tapAt: iso(t) }, t); },
    undoCombine: t => { const m = g.rows('Part Merges').filter(x => !x.undoneAt).pop(); // not when the old part is back in the inventory: the Sheet then lists it twice
      return m && !g.rows('Parts Inventory').some(i => String(i.partKey) === JSON.parse(m.details).fromKey) && crew('undoCombine', { mergeId: m.mergeId, employee: pick(P) }, t); },
    setSlipPosition: t => crew('setSlipPosition', { slipId: 'slip' + (1 + Math.floor(r() * 9)), gridRow: 1 + Math.floor(r() * 3), gridCol: 2 }, t),
    savePierSegment: t => { const p = chance(.5) && pick(g.rows('Pier Layout')); return crew('savePierSegment', { pierId: p ? p.pierId : undefined, label: 'Dock ' + ++n, type: 'dock', dir: 'v', row: 2, col: 3, count: 4 }, t); },
    deletePierSegment: t => { const p = pick(g.rows('Pier Layout')); return p && crew('deletePierSegment', { pierId: p.pierId }, t); },
    importFromQuickBooks: t => crew('importFromQuickBooks', { qbNum: String(1000 + Math.floor(r() * 9)), qbDate: '01/02/2027', rawCustomerName: 'Customer ' + n, lineItems: [{ name: 'Haul', quotedAmount: 250 }, { name: 'Paint', quotedAmount: null }] }, t),
    move(t) { // what the move button sends
      const b = pick(B), at = g.rows('Slips').find(s => s.boatId === b), free = g.rows('Slips').filter(s => !s.boatId && s.outOfOrder !== true), to = chance(.6) && pick(free), cur = g.rows('Boats').find(x => x.boatId === b), type = pick(['stands', 'trailer', 'left', 'pad', 'liftwell1']);
      if (to) {
        if (at) crew('moveBoat', { fromLocationId: at.slipId, toLocationId: to.slipId }, t); else crew('placeBoatInSlip', { boatId: b, toLocationId: to.slipId }, t);
        if (cur.locType) crew('updateBoat', { id: b, locType: '' }, t + 900);
        crew('logBoatLocation', { boatId: b, where: to.slipId, type: 'slip@' + (at ? 'slip' : cur.locType || 'none'), slipId: to.slipId, employee: pick(P), at: iso(t - 5000) }, t + 1800);
      } else {
        if (at) crew('clearSlip', { locationId: at.slipId }, t);
        crew('updateBoat', { id: b, locType: type }, t + 900);
        crew('logBoatLocation', { boatId: b, where: type, type: type + '@none', employee: pick(P), at: iso(t - 5000) }, t + 1800);
      }
    },
    updateBoat: t => crew('updateBoat', { id: pick(B), ...pick([{ loa: "28'6\"" }, { engine: 'Yanmar 2GM' }, { engines: [{ name: 'Volvo D2', hours: String(100 + n++), hoursAt: iso(t), parts: [{ what: 'Filter', number: '123' }], junk: 1 }] }, { thumbnailPhotoId: 'ph1' }, { boatName: '-Dash ' + n }]) }, t),
    addBoat: t => chance(.3) && crew('addBoat', { boatName: 'Yard ' + ++n, model: 'Sloop', loa: '30', owner: pick(['New Owner ' + n, 'Customer One', '']), ...pick([{ locType: 'stands' }, { slipId: 'slip9', slipName: 'A9' }, {}]), employee: pick(P), tapAt: iso(t) }, t),
    addBoatNote: t => crew('addBoatNote', { boatId: pick(B), text: 'Key in office ' + ++n, employee: pick(P), tapAt: iso(t) }, t),
    updateBoatNote: t => { const x = pick(g.rows('Boat Notes')); return x && crew('updateBoatNote', { noteId: x.noteId, pinned: chance(.5) }, t); },
    deleteBoatNote: t => { const x = pick(g.rows('Boat Notes')); return x && crew('deleteBoatNote', { noteId: x.noteId }, t); },
    resetTestTimers(t) {
      let j = open('b999')[0]; if (!j) { crew('addTask', { boatId: 'b999', name: 'Test job', employee: 'Nick' }, t); j = open('b999')[0]; }
      crew('clockIn', { taskId: j.taskId, employee: 'Test', at: iso(t) }, t); crew('clockOut', { taskId: j.taskId, employee: 'Test', at: iso(t + 5 * MIN) }, t + 5 * MIN); crew('resetTestTimers', {}, t + 6 * MIN);
    },
    adminEditEntry(t) { const e = pick(g.rows('Recorded Times')); clockTo(t); return e && office('adminEditEntry', { id: e.taskId, taskId: e.taskId, employee: chance(.3) && !open().some(j => j.taskId === e.taskId) ? pick(P) : e.employee, taskName: e.taskName, segStart: e.segStart, segEnd: e.segEnd, durationMin: chance(.7) ? 15 * (1 + Math.floor(r() * 12)) : e.durationMin }); },
    adminDeleteEntry(t) { const e = pick(g.rows('Recorded Times')); clockTo(t); return e && chance(.2) && office('adminDeleteEntry', e.taskId); },
    adminDeletePhoto(t) { const p = pick(g.rows('Photos')); clockTo(t); return p && chance(.3) && office('adminDeletePhoto', p.photoId); },
    adminDeletePart(t) { const p = pick(g.rows('Parts')); clockTo(t); return p && chance(.3) && office('adminDeletePart', p.partId); },
    adminLocations(t) { clockTo(t); const id = 'x' + ++n; office('adminAddLocation', { id, boatId: '' }); if (chance(.5)) office('adminDeleteLocation', id); office('adminGenerateSlips', 9 + Math.floor(r() * 3)); const s = pick(g.rows('Slips').filter(x => !x.boatId)); if (s) office('adminSetSlipOutOfOrder', { locationId: s.slipId, outOfOrder: chance(.4) }); },
    adminMoves(t) {
      clockTo(t); const at = pick(g.rows('Slips').filter(s => s.boatId)), to = pick(g.rows('Slips').filter(s => !s.boatId && s.outOfOrder !== true));
      if (at && to) office('adminMoveBoat', { fromLocationId: at.slipId, toLocationId: to.slipId });
      const again = pick(g.rows('Slips').filter(s => s.boatId)), free = pick(g.rows('Slips').filter(s => !s.boatId && s.outOfOrder !== true));
      if (again) { office('adminClearSlip', { locationId: again.slipId }); if (free) office('adminPlaceBoatInSlip', { boatId: again.boatId, toLocationId: free.slipId }); }
    },
    adminAssignWorkOrder(t) { clockTo(t); const b = pick(B), keep = open(b).filter(() => chance(.5)).map(x => ({ keepId: x.taskId, name: x.name })), at = g.rows('Slips').find(s => s.boatId === b); return office('adminAssignWorkOrder', { locationId: at ? at.slipId : '', boatId: b, workOrder: chance(.8) ? 'WO #' + (1000 + ++n) : '', tasks: [...keep, { name: 'Office job ' + n, billMode: pick(['timed', 'complete']), estimateMin: 60 }] }); },
    adminDeleteWorkOrder(t) { clockTo(t); const j = pick(open()); return j && chance(.3) && office('adminDeleteWorkOrder', j.boatId, chance(.9) ? String(j.workOrder) : undefined); },
    adminNumberWork(t) { clockTo(t); return office('adminNumberWork', { boatId: pick(B), workOrder: String(2000 + ++n) }); },
    adminSetBilled(t) { clockTo(t); const j = pick(done()); if (!j) return; const w = g.rows('Work Orders').find(x => x.boatId === j.boatId && String(x.workOrder) === String(j.workOrder)); return office('adminSetBilled', { boatId: j.boatId, workOrder: String(j.workOrder), billed: !(w && chance(.5)) }); },
    adminTasks(t) { clockTo(t); office('adminAddTask', { boatId: pick(B), name: 'Added by office ' + ++n, billMode: 'timed', priority: 1 }); const j = pick(open()); office('adminUpdateTask', { id: j.taskId, name: 'Renamed ' + n, billMode: pick(['timed', 'complete']) }); if (chance(.2)) office('adminDeleteTask', pick(open()).taskId); },
    adminPeople(t) { clockTo(t); office('adminAddEmployee', 'Temp ' + ++n); if (chance(.5)) office('adminDeleteEmployee', 'Temp ' + n); },
    adminCustomers(t) { clockTo(t); const c = office('adminAddCustomer', { name: 'Office customer ' + ++n, phone: '555', email: 'x@example.com', address: '' }); if (chance(.5)) office('adminUpdateCustomer', { id: c.id, phone: '556' }); if (chance(.3)) office('adminDeleteCustomer', c.id); },
    adminBoats(t) { clockTo(t); const b = office('adminAddBoat', { customerId: 'c1', model: 'Ketch', boatName: 'Office ' + ++n, loa: '40 ft' }); if (chance(.5)) office('adminUpdateBoat', { id: b.id, currentWorkOrder: 'WO #' + n }); if (chance(.3)) office('adminDeleteBoat', b.id); },
    adminCheckBoat(t) { clockTo(t); const b = pick(g.rows('Boats').filter(x => String(x.boatId).length > 9)); return b && office('adminCheckBoat', { id: b.boatId, boatName: 'Checked ' + ++n, model: b.model, loa: '31', owner: pick(['Customer One', 'Brand new ' + n, '']) }); },
    adminQB(t) { clockTo(t); const e = pick(g.rows('QB Pending Imports').filter(x => x.status === 'pending')); if (!e) return; office('adminUpdateQBImport', e.importId, { rawCustomerName: 'Fixed ' + n, lineItems: [{ name: 'Haul', quotedAmount: '300', billModeGuess: 'complete' }] }); return office(chance(.5) ? 'adminMarkQBImportUsed' : 'adminDismissQBImport', e.importId); }
  };
  return { acts, r, pick, crew, office, used, refused, clock, iso };
}
function seed(g) {
  g.ctx.addSlipLayoutColumns(); g.ctx.setupPierLayout(); g.ctx.priceGrid_(true);
  g.add('Customers', { customerId: 'c1', name: 'Customer One', phone: '555-0100' });
  for (const b of ['b1', 'b2', 'b3', 'b4', 'b999']) g.add('Boats', { boatId: b, customerId: 'c1', model: 'M' + b, boatName: 'Boat ' + b });
  for (let i = 1; i <= 9; i++) g.add('Slips', { slipId: 'slip' + i });
  g.ctx.placeBoatInSlip_({ boatId: 'b1', toLocationId: 'slip1' });
}
module.exports = { crewOf, seed, DAY, MIN, iso };

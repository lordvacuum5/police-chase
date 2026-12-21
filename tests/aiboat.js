// The computer's fire boat (game/boats.js _aiFireBoat): waterside fires called in, on a loaded map with boats, you elsewhere.
//   const m = await import('/tests/aiboat.js');  m.aiBoat(3)      // window.__ab, .done when finished
// For each: set off, s to start spraying, s until the fire was out, s until the boat was home, longest it sat still, s.
export async function aiBoat(n = 3) {
  const G = window.__game, em = G.emergency, B = G.boats, out = window.__ab = { rows: [], done: false };
  window.__noIdleCam = true; G.paused = true;
  if (G.planeCrash) G.planeCrash.update = () => {};
  em.planeComing = () => false;
  const send = em._sendEngines;
  em._sendEngines = () => {};            // the boat on its own
  const list = B._waterside();
  const tick = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
  for (let k = 0; k < n; k++) {
    em.fire = null;
    em._buildingList = () => list; em._forestSite = () => null;
    em.startFire(null, undefined, 'building', [60, Infinity]);
    delete em._buildingList; delete em._forestSite;
    const f = em.fire;
    if (!f) { out.rows.push('no fire'); continue; }
    f.reportAt = 0;
    let set = false, spray = null, gone = null, home = null, still = 0, hung = 0, run = 0;
    for (let i = 0; i < 260 * 60; i++) {
      G._update(1 / 60);
      const A = B.ai;
      if (A) {
        set = true;
        if (spray === null && A.jet.spraying) spray = Math.round(i / 60);
        const moving = A.v.speed > 0.8 || A.jet.spraying;
        run = moving ? 0 : run + 1 / 60; still = Math.max(still, run);
        if (A.still > 5.9) hung++;
      }
      if (set && gone === null && (!em.fire || em.fire !== f || f.out)) gone = Math.round(i / 60);
      if (set && !B.ai) { home = Math.round(i / 60); break; }
      if (!set && i > 600) break;
      if (i % 300 === 0) await tick();
    }
    out.rows.push({ set, spray, out: gone, home, still: Math.round(still), hung });
    if (B.ai) { B.ai.v.aiDriven = false; B.ai = null; em.boatJet = null; }
  }
  em._sendEngines = send;
  out.done = true;
  return out.rows;
}

// Who is doing what down the mine, every `every` s of a rig in tests/minechase.js:  minewatch.on(); ...; window.__MW
export function on(every = 5) {
  const g = window.__game, step = g.stepHeadless.bind(g); window.__MW = []; let next = g.clock || 0;
  if (g.__mw) return; g.__mw = true;
  g.stepHeadless = (s, c) => { const r = step(s, c); if (g.clock >= next || g.clock < next - every) { next = g.clock + every; const M = g.mineRun, k = g.dispatcher.knowledge;
    window.__MW.push(`${Math.round(g.clock)} you ${Math.round(g.player.position.x)},${Math.round(g.player.position.z)} v${Math.round(g.player.speed)} in${+!!(M && M.inside(g.player.position))} word ${M && M.word ? (M.word.sure ? 'sure' : 'lost') : '-'} since ${k.timeSinceSeen.toFixed(0)} | ` + g.dispatcher.units.map((u) => { const q = u.vehicle.position, j = M && M.jobs.get(u); return `${u.callsign} ${Math.round(q.x)},${Math.round(q.z)} v${Math.round(u.vehicle.speed)} ${u.role}/${u._mode} ${j ? (j.in ? 'in' : 'at') + j.m : ''}${u.vehicle.disabled ? ' dead' : ''}`; }).join(' ; ')); } return r; };
}

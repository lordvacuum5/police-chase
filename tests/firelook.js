// A fire to look at: a building's (or a wood's) burnt for `secs`, the camera on the road before it, drawn once. For screenshots.
//   const m = await import('/tests/firelook.js');  m.view(90, 'building', 15)   // at least 15 m tall;  m.view(90, 'forest')
export function view(secs = 90, kind = 'building', minH = 0) {
  const g = window.__game, em = g.emergency;
  g.paused = true;
  for (const d of document.body.children) if (d.tagName !== 'CANVAS') d.style.visibility = 'hidden';
  let tries = 0;
  do { em.fire = null; em.rescue = null; em.startFire(null, true, kind); tries++; } while (kind === 'building' && em.fire && em.fire.bld && em.fire.bld.top - em.fire.ground < minH && tries < 80);
  const f = em.fire;
  if (!f) return 'no fire';
  for (let k = 0; k < secs * 20; k++) { em._fireUpdate(1 / 20); if (k > secs * 20 - 200) em._drawFx(1 / 20); }
  const F = f.face, c = g.camera;
  if (F) {
    c.position.set(F.fx + F.nx * 24 + F.tx * 12, f.ground + 5, F.fz + F.nz * 24 + F.tz * 12);
    c.lookAt(F.fx, f.ground + Math.min(f.bld.top - f.ground, 20) / 2, F.fz);
  } else {
    const y = g.groundAt(f.x, f.z);
    c.position.set(f.x + 30, y + 14, f.z + 30);
    c.lookAt(f.x, y + 3, f.z);
  }
  g.player.teleport({ x: c.position.x + 3, y: g.groundAt(c.position.x + 3, c.position.z) + 1, z: c.position.z }, 0);
  em._drawFx(0.016);
  g.renderer.render(g.scene, c);
  return { kind: f.kind, cells: f.cells.size, h: f.bld && +(f.bld.top - f.ground).toFixed(1), floors: f.floors, cols: f.cols, trapped: f.trapped && f.trapped.state };
}

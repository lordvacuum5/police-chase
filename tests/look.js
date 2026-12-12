// A still from anywhere, for screenshots: the game paused, the HUD hidden, the camera at `from` looking at `at`, drawn once.
//   const m = await import('/tests/look.js'); m.at({x, y, z}, {x, y, z});   m.done() to unpause and show the HUD again.
export function at(from, to) {
  const g = window.__game, c = g.camera;
  g.paused = true;
  for (const d of document.body.children) if (d.tagName !== 'CANVAS') d.style.visibility = 'hidden';
  c.position.set(from.x, from.y, from.z);
  c.lookAt(to.x, to.y, to.z);
  c.updateMatrixWorld();
  g.renderer.render(g.scene, c);
  return true;
}

export function done() {
  const g = window.__game;
  g.paused = false;
  for (const d of document.body.children) if (d.tagName !== 'CANVAS') d.style.visibility = '';
}

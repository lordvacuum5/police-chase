// The old mine's mouths, from outside: a sheet of pictures (`sheet`), and the sky seen where rock should be, counted (`sky`).
const M3 = [[-262, -560, -1], [-262, -745, -1], [531, -545, 1]];
export function sheet(views = [[26, 3.5, 5, -20, 0], [14, 1.8, 7, -10, -6], [14, 1.8, -7, -10, 6]]) {
  const g = window.__game, h = (x, z) => g.sim.heightAt(x, z);
  document.getElementById('pause').style.display = 'none';
  const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 900; const X = cv.getContext('2d'); let i = 0;
  for (const [x, z, d] of M3) for (const [out, up, across, on, to] of views) {
    const y = h(x, z), c = g.camera; c.position.set(x + d * out, Math.max(y + up, h(x + d * out, z + across) + 1.2), z + across); c.fov = 62; c.aspect = 4 / 3; c.updateProjectionMatrix();
    c.lookAt(x + d * on, y + 2.5, z + to); c.updateMatrixWorld(); g.renderer.render(g.scene, c);
    X.drawImage(g.renderer.domElement, (i % 3) * 400, (i / 3 | 0) * 300, 400, 300); i++;
  }
  const old = document.getElementById('sheet'); if (old) old.remove();
  cv.id = 'sheet'; cv.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:99999'; document.body.appendChild(cv);
}

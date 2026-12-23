// Wait for the page's game, paused, then run a rig: (await import('/tests/boot.js')).go(async () => ...) ; results in window.__O, done in window.__T.
export function go(fn) {
  window.__T = null; window.__O = [];
  (async () => {
    for (let i = 0; i < 200 && !(window.__game && __game.renderer && __game.emergency && __game.dispatcher && __game.boats); i++) await new Promise((r) => setTimeout(r, 300));
    await new Promise((r) => setTimeout(r, 1200)); __game.paused = true;
    await fn(window.__O); window.__T = 1;
  })().catch((e) => { window.__T = 'E ' + e.stack; });
}

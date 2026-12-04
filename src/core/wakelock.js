// The screen kept on while the game is played.
//
// "Is there a way to make it that when I'm in the app, like the screen doesn't turn off for like 5 minutes?" The browser's wake lock
// (Chrome and the browsers built on it, Vivaldi among them, on a phone and a computer): asked for on a touch, a click or a key, held
// until IDLE_FOR of none of them, then let go so a phone left on the table still goes to sleep. A page out of view loses it; coming
// back, it is asked for again. Where there is no wake lock, nothing happens.

const IDLE_FOR = 5 * 60 * 1000;

export function keepScreenOn() {
  if (!('wakeLock' in navigator)) return;
  let lock = null, asking = false, last = performance.now();
  const want = async () => {
    if (lock || asking || document.hidden) return;
    asking = true;
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    } catch (e) { lock = null; }
    asking = false;
  };
  const poke = () => { last = performance.now(); want(); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, poke, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && performance.now() - last < IDLE_FOR) want(); });
  setInterval(() => {
    if (lock && performance.now() - last > IDLE_FOR) { lock.release().catch(() => {}); lock = null; }
  }, 10000);
}

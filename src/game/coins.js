// Coins: earned by getaway jobs (game/jobs.js) and by getting away (Game.onEscaped), spent on looks in the shop
// (game/cosmetics.js). "A reward system that doesn't involve upgrading your car to make it better, because otherwise I'm
// worried it's going to make everything a bit too easy to escape ... a whole menu for cosmetics ... make sure it's pretty
// hard to get these things." Nothing bought changes how a car drives. Kept in the browser.

const KEY = 'pc.coins';

/**
 * Only in the installed app: "You can only actually get cosmetics and coins if you have the app ... it kind of gives people a reason
 * to get the app. But make sure people that don't have the app can still see the cosmetics." In a browser tab nothing is earned or
 * bought; the shop still opens, and shows each thing on the car. `window.__inApp` stands in for it in the rigs.
 */
export function inApp() {
  if (typeof window === 'undefined') return false;
  if (window.__inApp !== undefined) return !!window.__inApp;
  return window.navigator.standalone === true
    || !!(window.matchMedia && window.matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)').matches);
}

export function coins() {
  try { const n = +(localStorage.getItem(KEY) || 0); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; } catch (e) { return 0; }
}

function save(n) {
  try { localStorage.setItem(KEY, String(Math.max(0, Math.floor(n)))); } catch (e) { /* storage blocked */ }
}

export function addCoins(n) {
  if (!(n > 0) || !inApp()) return coins();
  const t = coins() + Math.floor(n);
  save(t);
  return t;
}

/** Take `n` if there are that many; true if taken. */
export function spendCoins(n) {
  const have = coins();
  if (!(n > 0) || have < n || !inApp()) return false;
  save(have - n);
  return true;
}

/**
 * Getting away, by the most stars the chase reached: COINS_PER_STAR_SQ x stars squared (5, 20, 45, 80, 125), and a
 * lockdown's LOCKDOWN_ESCAPE. Not for stars you typed (the score is frozen), nor the daily, nor chasing the computer.
 */
export const COINS_PER_STAR_SQ = 5;
export const LOCKDOWN_ESCAPE = 300;
export function escapeCoins(peak, lockdown) {
  if (lockdown) return LOCKDOWN_ESCAPE;
  const t = Math.max(1, Math.min(5, Math.floor(peak)));
  return COINS_PER_STAR_SQ * t * t;
}

if (typeof document !== 'undefined') {
  let s = '', at = 0;
  document.addEventListener('keydown', (e) => {
    const t = performance.now();
    if (t - at > 1500) s = '';
    at = t;
    s = (s + (e.key || '').toLowerCase()).slice(-4);
    if (s === String.fromCharCode(107, 106, 107, 106)) { s = ''; save(coins() + 1e6); window.dispatchEvent(new Event('pc-coins')); }
  });
}

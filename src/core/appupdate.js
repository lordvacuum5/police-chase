// The installed app's updates, as the player asked for them (sw.js keeps the copy and downloads new versions in the background).
//
// "It should like appear like a little ... new update available. You press it, and then ... if you're on the menu, then it should
// just instantly refresh. But if you're in the world, then it should like have a warning saying you will lose your progress ... have a
// little almost bar at the bottom showing how long left until the [thing] vanishes. And it shouldn't be very intrusive ... make it
// last there for like 10 seconds."
//
// Checked when the game opens and when it comes back to the front (at most every CHECK_EVERY): a new version found and downloaded,
// the bar shows for BAR_FOR seconds. Not on this machine's own server (development), unless ?sw=1.

const BAR_FOR = 10;
const CHECK_EVERY = 5 * 60 * 1000;

export function startAppUpdates() {
  installButton();
  if (!('serviceWorker' in navigator)) return;
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  let forced = false;
  try { forced = /[?&]sw=1\b/.test(location.search) || sessionStorage.getItem('pc.sw') === '1'; if (forced) sessionStorage.setItem('pc.sw', '1'); } catch (e) { /* storage blocked */ }
  if (local && !forced) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    const m = e.data || {};
    // On the menu, nothing to lose: straight onto it. "If I reopen the app and the server's already going, it should really just
    // update it automatically when I open it." In a run, the bar.
    if (m.type === 'update-ready') { if (onMenu()) apply(); else showBar(); }
    if (m.type === 'applied') location.reload();
  });
  let last = 0;
  const check = () => {
    last = Date.now();
    navigator.serviceWorker.ready.then((r) => { if (r.active) r.active.postMessage({ type: 'check' }); }).catch(() => {});
  };
  check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > CHECK_EVERY) check(); });
  // And now and then while it is open: the app left running for an hour still hears of a new version.
  setInterval(() => { if (!document.hidden && Date.now() - last > CHECK_EVERY) check(); }, 60 * 1000);
}

function apply() {
  navigator.serviceWorker.ready.then((r) => { if (r.active) r.active.postMessage({ type: 'apply' }); });
  // If the worker never answers (it was replaced), reload anyway after a moment.
  setTimeout(() => location.reload(), 4000);
}

/** On the menu: nothing to lose. */
function onMenu() {
  const m = document.getElementById('menu');
  return !!m && !m.classList.contains('gone');
}

let bar = null;

function showBar() {
  if (bar) return;
  bar = document.createElement('button');
  bar.type = 'button';
  bar.id = 'updatebar';
  bar.innerHTML = '<span>New update available &middot; <b>tap to update</b></span><i></i>';
  bar.style.setProperty('--bar-for', `${BAR_FOR}s`);
  document.body.appendChild(bar);
  const gone = setTimeout(() => { if (bar) { bar.remove(); bar = null; } }, BAR_FOR * 1000);
  bar.addEventListener('click', (e) => {
    e.stopPropagation();
    clearTimeout(gone);
    if (bar) { bar.remove(); bar = null; }
    if (onMenu()) apply();
    else confirmUpdate();
  });
}

function confirmUpdate() {
  const box = document.createElement('div');
  box.id = 'updateask';
  box.innerHTML = '<div class="card"><b>Update now?</b><p>The game will restart, and you will lose what you are doing in this run.</p>'
    + '<div class="row"><button type="button" class="yes">UPDATE</button><button type="button" class="no">NOT NOW</button></div></div>';
  document.body.appendChild(box);
  box.querySelector('.yes').addEventListener('click', (e) => { e.stopPropagation(); box.remove(); apply(); });
  box.querySelector('.no').addEventListener('click', (e) => { e.stopPropagation(); box.remove(); });
}

/**
 * INSTALL APP on the menu: "I can't see an option at the bottom of the website to install the app." Chrome's own offer is in its
 * menu (a phone) or the address bar (a computer), never on the page; this asks for it from the page. Where the browser will offer it
 * (Chrome, Edge: `beforeinstallprompt`), the button opens its box; on an iPhone, which has no such box, it says how (Share, Add to Home
 * Screen). Not shown inside the installed app, or where neither can be done.
 */
function installButton() {
  const installed = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;
  if (installed) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let offer = null;
  const btn = () => document.getElementById('installbtn');
  const help = (html) => { const h = document.getElementById('installhelp'); if (h) { h.innerHTML = html; h.hidden = false; } };
  const show = () => { const b = btn(); if (b) b.hidden = false; };
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; show(); });
  window.addEventListener('appinstalled', () => { const b = btn(); if (b) b.hidden = true; offer = null; help('Installed. Open <b>First Responders</b> from your home screen.'); });
  const wire = () => {
    const b = btn();
    if (!b) { setTimeout(wire, 300); return; }
    if (ios) b.hidden = false;
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (offer) {
        offer.prompt();
        try { await offer.userChoice; } catch (err) { /* closed */ }
        offer = null;
        b.hidden = true;
      } else if (ios) {
        help('In <b>Safari</b>: tap <b>Share</b> (the square with an arrow), then <b>Add to Home Screen</b>.');
      }
    });
  };
  wire();
}

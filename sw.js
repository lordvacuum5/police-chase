// The installed app's own copy of the game: offline, instant, and kept up to date in the background.
//
// "I would want the game to be playable offline ... a lot of the time I'm offline in Bristol." And the free server goes to sleep, so a
// visit waited for it to wake: "it just takes forever to load." So the whole game -- every file version.json lists -- is kept here, and
// the game is played from it, with or without the internet; the server is only asked what the newest version is.
//
// Updates (src/core/appupdate.js): the page asks this to check. version.json, fetched past every cache, names the version on the server
// and a hash of every file in it. A new one is downloaded into a cache of its own in the background -- only the files whose hash
// changed; the rest are copied from the copy in use -- and then the page is told, and shows its "New update available" bar. Tapped,
// this switches to the new copy and the page reloads. Until then nothing changes under a game being played.
//
// Not the server's own: /api (the daily table, the tries), the multiplayer socket and version.json always go to the network.

const META = 'pc-meta';
const NETWORK_ONLY = /\/(api\/|healthz|ws\b|version\.json)/;

let active = null;

async function meta(key) {
  const r = await (await caches.open(META)).match(key);
  return r ? r.text() : null;
}

async function setMeta(key, value) {
  await (await caches.open(META)).put(key, new Response(value));
}

async function activeVersion() {
  if (active === null) active = (await meta('/__active')) || '';
  return active;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NETWORK_ONLY.test(url.pathname)) return;
  e.respondWith(serve(req, url));
});

async function serve(req, url) {
  const v = await activeVersion();
  // No full copy yet: the network first, and what it gives kept for offline. Served from what was kept first, an app whose
  // first copy never finished went on playing the version it first saw, for good.
  if (!v) return bootServe(req, url);
  const cache = await caches.open(`pc-${v}`);
  // The page itself, whatever it was asked for as ("/", "/index.html", "/?map=...").
  const nav = req.mode === 'navigate' || url.pathname.endsWith('/');
  const hit = nav ? await cache.match(new URL('index.html', self.registration.scope).href) : await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  try {
    const res = await fetch(req);
    // Before the first full copy is in, what the game loads is kept as it goes.
    if (res.ok && res.type === 'basic' && !v) cache.put(nav ? new URL('index.html', self.registration.scope).href : req, res.clone());
    return res;
  } catch (err) {
    const any = await caches.match(nav ? new URL('index.html', self.registration.scope).href : req, { ignoreSearch: true });
    if (any) return any;
    throw err;
  }
}

async function bootServe(req, url) {
  const cache = await caches.open('pc-boot');
  const nav = req.mode === 'navigate' || url.pathname.endsWith('/');
  const key = nav ? new URL('index.html', self.registration.scope).href : req;
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok && res.type === 'basic') cache.put(key, res.clone());
    return res;
  } catch (err) {
    const any = await cache.match(key, { ignoreSearch: true });
    if (any) return any;
    throw err;
  }
}

let checking = null;

self.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.type === 'check') e.waitUntil(checking || (checking = check().finally(() => { checking = null; })));
  if (m.type === 'apply') e.waitUntil(apply().then(() => e.source && e.source.postMessage({ type: 'applied' })));
});

async function tell(msg) {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(msg);
}

/** What version is on the server; download it if it is new; say so when it is ready. */
async function check() {
  let info;
  try {
    const r = await fetch(new URL('version.json', self.registration.scope).href, { cache: 'no-store' });
    if (!r.ok) return;
    info = await r.json();
  } catch (err) { return; }    // offline, or the server is not answering: next time
  if (!info || !info.version || !info.files) return;
  const now = await activeVersion();
  // What the first load kept as it went, once a full copy is in use.
  if (now) caches.delete('pc-boot');
  if (info.version === now) return;
  const ready = await meta('/__ready');
  if (ready === info.version) { if (now) tell({ type: 'update-ready', version: info.version }); return; }
  const fresh = await caches.open(`pc-${info.version}`);
  const old = now ? await caches.open(`pc-${now}`) : null;
  const oldFiles = now ? JSON.parse((await meta(`/__files-${now}`)) || '{}') : {};
  const scope = self.registration.scope;
  const names = Object.keys(info.files);
  let i = 0;
  const one = async () => {
    while (i < names.length) {
      const name = names[i++];
      const url = new URL(name, scope).href;
      if (await fresh.match(url)) continue;
      const same = old && oldFiles[name] === info.files[name] && await old.match(url);
      if (same) { await fresh.put(url, same); continue; }
      const res = await fetch(url, { cache: 'reload' });
      // Not there to be had (a file the server does not serve): left out, not the whole copy given up for it.
      if (res.status === 404) continue;
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      await fresh.put(url, res);
    }
  };
  try {
    await Promise.all([one(), one(), one(), one()]);
  } catch (err) { return; }    // half done: the rest next time, what is in `fresh` kept
  await setMeta(`/__files-${info.version}`, JSON.stringify(info.files));
  if (!now) {
    // The first copy: the one in use from now on. A page already open may be running an older one kept before it (an app whose
    // first copy never finished), so it is offered the update too: tapped, it simply reloads onto this one.
    await setMeta('/__active', info.version);
    active = info.version;
    const hadBoot = await caches.has('pc-boot');
    await caches.delete('pc-boot');
    if (hadBoot) tell({ type: 'update-ready', version: info.version });
    return;
  }
  await setMeta('/__ready', info.version);
  tell({ type: 'update-ready', version: info.version });
}

/** The downloaded version in use from now; the old one gone. */
async function apply() {
  const ready = await meta('/__ready');
  if (!ready) return;
  const was = await activeVersion();
  await setMeta('/__active', ready);
  active = ready;
  await (await caches.open(META)).delete('/__ready');
  for (const k of await caches.keys()) if (k.startsWith('pc-') && k !== META && k !== `pc-${ready}`) await caches.delete(k);
  if (was) await (await caches.open(META)).delete(`/__files-${was}`);
}

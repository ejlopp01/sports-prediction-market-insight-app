// Lets the app open on a phone with no signal. The newest page is always tried first, and scores and prices are never stored here.
const PAGE = 'edge-page', FONTS = 'edge-fonts', HOME = new URL('./', self.location).href;
const FILES = [HOME, 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-180.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(PAGE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const page = async url => {
  const c = await caches.open(PAGE), saved = await c.match(HOME);
  const fresh = fetch(url, { cache: 'no-cache' }).then(async r => { if (r.ok) await c.put(HOME, r.clone()); return r; });
  if (!saved) return fresh;
  const slow = new Promise(r => setTimeout(r, 3000, null)); // a weak signal shouldn't leave a blank screen
  fresh.catch(() => {});
  try { const r = await Promise.race([fresh, slow]); return r && r.status < 500 ? r : saved; } catch { return saved; }
};
const kept = async (name, req) => { const c = await caches.open(name), hit = await c.match(req); if (hit) return hit; const r = await fetch(req); if (r.ok || r.type === 'opaque') await c.put(req, r.clone()); return r; };

self.addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url); if (q.method !== 'GET') return;
  if (q.mode === 'navigate' && (u.origin + u.pathname).replace(/index\.html$/, '') === HOME) { e.respondWith(page(HOME)); }
  else if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) e.respondWith(kept(FONTS, q));
  else if (u.origin === self.location.origin && /\.(png|webmanifest)$/.test(u.pathname)) e.respondWith(kept(PAGE, q));
});

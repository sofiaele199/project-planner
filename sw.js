// Offline support: network first for the app's own files, cached copy when there is no signal.
const CACHE = 'planner-v12';
const SHELL = ['./', 'index.html', 'styles.css', 'config.js', 'backend.js', 'sync.js', 'app.js', 'manifest.webmanifest', 'favicon.png', 'favicon-32.png', 'asterlane.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Exchange rates are cached by the app itself; let them go straight to the network.
  if (url.hostname.includes('frankfurter') || url.hostname.endsWith('supabase.co') || url.pathname.startsWith('/_vercel/')) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok && (url.origin === location.origin || url.hostname.includes('fonts.g') || url.hostname === 'cdn.jsdelivr.net')) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});

self.addEventListener('push', e => {
  let kind = '';
  try { kind = e.data?.json()?.kind; } catch {}
  const body = kind === 'invite' ? 'You have a project invitation.' : 'Someone changed a project you share.';
  e.waitUntil(self.registration.showNotification('Plot', { body, icon: 'icon-180.png', badge: 'favicon-32.png' }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async windows => {
    const app = windows.find(w => new URL(w.url).origin === self.location.origin);
    if (app) { await app.focus(); return; }
    await clients.openWindow('./');
  }));
});

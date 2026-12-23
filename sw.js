/* Strongman AI — app-shell service worker (the app page only; /download and 404 stay online-only) */
var CACHE_VERSION = 'strongman-app-shell-v17';

var APP_SHELL = [
  '/manifest.webmanifest',
  '/assets/app-icon.png',
  '/assets/app-icon-192.png',
  '/assets/app-icon-180.png',
  '/',
  '/shared/sites.js',
  '/shared/api.js',
  '/shared/offline-db.js',
  '/shared/pwa-client.js',
  '/css/pwa-install-sheet.css',
  '/css/pwa-update-banner.css',
  '/css/app.css',
  '/js/app.js',
  '/shared/auth-guard.js',
  '/shared/push-client.js',
  '/shared/units.js',
  '/shared/strength-stats.js',
  '/shared/workout-log.js',
  '/shared/pr-log.js',
  '/shared/training-sync.js',
  '/shared/app-data.js',
  '/assets/article-progressive-overload.jpg',
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      return cache.addAll(APP_SHELL);
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (key) {
            return key.indexOf('strongman-app-shell-') === 0 && key !== CACHE_VERSION;
          })
          .map(function (key) {
            return caches.delete(key);
          })
      );
    })
  );
});

self.addEventListener('message', function (event) {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate' || req.destination === 'document') {
    if (url.pathname !== '/') return;
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE_VERSION).then(function (cache) {
              cache.put(req, copy);
            });
          }
          return res;
        })
        .catch(function () {
          return caches.match(req).then(function (cached) {
            if (cached) return cached;
            return caches.match('/');
          });
        })
    );
    return;
  }

  if (
    url.pathname.indexOf('/shared/') === 0 ||
    url.pathname.indexOf('/css/') === 0 ||
    url.pathname.indexOf('/js/') === 0 ||
    url.pathname.indexOf('/assets/') === 0
  ) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        var networkFetch = fetch(req)
          .then(function (res) {
            if (res && res.ok) {
              var copy = res.clone();
              caches.open(CACHE_VERSION).then(function (cache) {
                cache.put(req, copy);
              });
            }
            return res;
          })
          .catch(function () {
            return cached;
          });
        return cached || networkFetch;
      })
    );
  }
});

self.addEventListener('push', function (event) {
  var payload = {
    title: 'Strongman AI',
    body: 'You have a new update.',
    url: '/',
    tag: 'strongman-push',
  };
  try {
    if (event.data) {
      var data = event.data.json();
      if (data && typeof data === 'object') {
        if (data.title) payload.title = String(data.title);
        if (data.body) payload.body = String(data.body);
        if (data.url) payload.url = String(data.url);
        if (data.tag) payload.tag = String(data.tag);
      }
    }
  } catch (e) {
    try {
      var text = event.data && event.data.text();
      if (text) payload.body = text;
    } catch (e2) {}
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      data: { url: payload.url },
      icon: '/assets/app-icon-192.png',
      badge: '/assets/app-icon-192.png',
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/';
  if (url === '/home') url = '/'; // the API still sends the old address
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client.url && 'focus' in client) {
          client.focus();
          if (client.navigate) client.navigate(url);
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});

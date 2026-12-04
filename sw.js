'use strict';
// Removes the old offline copy of Scrapmania (made by tools/web/make-web.js - don't edit).
// version af627accf9
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('scrapmania-')).map(k => caches.delete(k))))
    .then(() => self.registration.unregister())); // no reload: the open page already came from the website
});

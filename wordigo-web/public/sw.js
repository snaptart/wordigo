/*
 * Service worker for de·find·able.
 *
 * It does two things: it makes the app installable, and it shows the daily
 * reminder. It does not cache the app or intercept requests, so a new
 * version is never held back by an old worker.
 *
 * The reminder arrives as an empty push: the server sends no text and
 * nothing about the player. The notice shown is the same for everyone.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('de·find·able', {
      body: "Today's challenge is ready: two minutes, the same words for everyone.",
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'daily-challenge', // a new reminder replaces an unread one
      data: { url: '/daily' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/daily';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      // Use a window that is already open, if there is one
      for (const client of windows) {
        if ('focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

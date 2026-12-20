/**
 * Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
 * Copyright (C) 2026 Kolej Live Contributors
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program; if not, write to the Free Software
 * Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301, USA.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const CACHE_NAME = 'kolej-live-v1.0.20';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/static/style.css?v=1.0.20',
  '/static/app.js?v=1.0.20',
  '/static/leaflet.css',
  '/static/leaflet.js',
  '/static/icons/icon.svg',
  '/static/icons/icon-192.png',
  '/static/icons/icon-512.png',
  '/static/lines_data.json',
  '/static/track_segments.json',
  '/static/fonts/albert-sans-latin-400.woff2',
  '/static/fonts/albert-sans-latin-600.woff2',
  '/static/fonts/albert-sans-latin-700.woff2',
  '/static/fonts/albert-sans-latin-ext-400.woff2',
  '/static/fonts/albert-sans-latin-ext-600.woff2',
  '/static/fonts/albert-sans-latin-ext-700.woff2',
  '/static/fonts/red-hat-mono-latin-500.woff2',
  '/static/fonts/red-hat-mono-latin-700.woff2',
  '/static/fonts/red-hat-mono-latin-ext-500.woff2',
  '/static/fonts/red-hat-mono-latin-ext-700.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // API calls: Network-first, fallback to cache if available
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
    // Purely transient live endpoints are never persisted in CacheStorage to prevent bloat
    if (url.pathname === '/api/time' || url.pathname.startsWith('/api/stats/') || url.pathname === '/api/health' || url.pathname === '/health') {
      event.respondWith(fetch(event.request));
      return;
    }

    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && event.request.method === 'GET') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // HTML, JS, CSS: Network-first so updates are immediately visible, fallback to cache
  if (
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css')
  ) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Other static assets (images, fonts, leaflet): Cache-first, fallback to network
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      });
    })
  );
});

// Push notification received
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'Kolej Live', body: event.data.text() };
    }
  }

  const title = data.title || 'Alert kolejowy (SKM / KM)';
  const targetUrl = data.url || (data.data && data.data.url) || '/';
  const options = {
    body: data.body || 'Nowe utrudnienia na Twojej obserwowanej trasie.',
    icon: '/static/icons/icon-192.png',
    badge: '/static/icons/icon-192.png',
    vibrate: [200, 100, 200],
    data: {
      url: targetUrl
    },
    tag: data.tag || 'disruption-alert',
    renotify: true
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Notification click -> Open window
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = event.notification.data ? event.notification.data.url : '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (let client of windowClients) {
        if (client.url.includes(self.registration.scope) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});

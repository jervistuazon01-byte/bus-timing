const CACHE_NAME = 'sg-bus-v9';
const ASSETS = [
    './',
    './index.html',
    './style.css?v=3',
    './minimal-ui.css?v=4',
    './app.js?v=7',
    './api.js?v=5',
    './icon.png',
    './manifest.json'
];

// Install: Cache assets and skip waiting to activate immediately
self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(
            ASSETS.map(path => new Request(path, { cache: 'reload' }))
        )).then(() => self.skipWaiting())
    );
});

// Activate: Clean up old caches and claim clients
self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then((keyList) => {
            return Promise.all(keyList.map((key) => {
                if (key.startsWith('sg-bus-') && key !== CACHE_NAME) {
                    console.log('[ServiceWorker] Removing old cache', key);
                    return caches.delete(key);
                }
            }));
        }).then(() => self.clients.claim())
    );
});

// Refresh the HTML shell from the network on navigation. Versioned assets
// use the installed app cache; API requests always bypass the worker.
self.addEventListener('fetch', (e) => {
    const url = new URL(e.request.url);
    const base = new URL(self.registration.scope);
    if (e.request.method !== 'GET' || url.origin !== base.origin || url.pathname.includes('/api/')) return;

    const isShell = url.pathname === base.pathname || url.pathname === new URL('index.html', base).pathname;
    if (e.request.mode === 'navigate' && isShell) {
        e.respondWith(fetch(e.request, { cache: 'no-cache' }).catch(async error => {
            const cache = await caches.open(CACHE_NAME);
            const fallback = await cache.match(new URL('index.html', base).href);
            if (fallback) return fallback;
            throw error;
        }));
        return;
    }

    if (ASSETS.some(path => new URL(path, base).href === url.href) && !isShell) {
        e.respondWith(caches.open(CACHE_NAME).then(async cache =>
            (await cache.match(e.request)) || fetch(e.request)
        ));
    }
});

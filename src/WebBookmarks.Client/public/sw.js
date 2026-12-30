// Offline copy of the app shell: the page HTML and the hashed build files. Bookmark
// lists are not stored here; the page keeps its own per-profile copy in localStorage.
//
// Never answered here: /api/ and /cdn-cgi/ requests, non-GET requests, cross-origin
// requests, and redirects. Pages are network-first. A saved page is used only when the
// network fails or answers 5xx. Sign-in pages, redirects and errors are never saved.

const CACHE_PREFIX = 'web-bookmarks-shell-';
// Bump the version when this worker changes; activate deletes older caches.
const CACHE = `${CACHE_PREFIX}v1`;
const PAGE_KEY = '/';
const STATIC_PATHS = new Set([
    '/favicon.svg',
    '/apple-touch-icon.png',
    '/apple-touch-icon.svg',
    '/apple-touch-icon-light.png',
    '/apple-touch-icon-light.svg',
]);

const ignore = () => {};

function isSkippedPath(pathname) {
    return pathname.startsWith('/api/') || pathname.startsWith('/cdn-cgi/');
}

function isStaticAsset(url) {
    return (
        url.pathname.startsWith('/assets/') ||
        url.pathname.startsWith('/vendor/') ||
        STATIC_PATHS.has(url.pathname)
    );
}

// A usable app page: a same-origin 200 HTML document that is not a redirect.
// Sign-in and error pages fail the root-element check in savePage.
function isAppPage(response) {
    return (
        response.status === 200 &&
        response.type === 'basic' &&
        !response.redirected &&
        (response.headers.get('content-type') || '').includes('text/html')
    );
}

async function savedPage() {
    const cache = await caches.open(CACHE);
    return cache.match(PAGE_KEY);
}

async function savePage(copy) {
    const html = await copy.text();
    if (!html.includes('id="root"')) return;
    const cache = await caches.open(CACHE);
    await cache.put(
        PAGE_KEY,
        new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
    );
}

async function fetchPage(event, request) {
    let response;
    try {
        response = await fetch(request);
    } catch {
        return (await savedPage()) ?? Response.error();
    }
    // Redirects (for example to the Access login page) go back to the browser untouched.
    if (response.type === 'opaqueredirect' || response.redirected) return response;
    if (response.status >= 500) return (await savedPage()) ?? response;
    // Clone before returning: the browser reads the body of the response it gets back.
    if (isAppPage(response)) event.waitUntil(savePage(response.clone()).catch(ignore));
    return response;
}

async function cachedAsset(event, request) {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic' && !response.redirected) {
        event.waitUntil(cache.put(request, response.clone()).catch(ignore));
    }
    return response;
}

self.addEventListener('install', () => {
    // A new build takes over without a reload. Pages are network-first, so an open tab
    // is never stuck on an old copy while it is online.
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            for (const key of await caches.keys()) {
                if (key.startsWith(CACHE_PREFIX) && key !== CACHE) await caches.delete(key);
            }
            await self.clients.claim();
        })(),
    );
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin || isSkippedPath(url.pathname)) return;
    if (request.mode === 'navigate') {
        event.respondWith(fetchPage(event, request));
    } else if (isStaticAsset(url)) {
        event.respondWith(cachedAsset(event, request));
    }
});

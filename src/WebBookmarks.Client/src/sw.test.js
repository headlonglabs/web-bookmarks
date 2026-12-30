// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://bookmarks.test';
const APP_HTML = '<!doctype html><html><body><div id="root"></div></body></html>';
const SIGN_IN_HTML = '<!doctype html><html><body>Sign in to continue</body></html>';

// A browser reads a returned response body once. A clone made after that throws, so
// the worker must clone before it returns a response.
class ReadOnceResponse extends Response {
    clone() {
        if (this.bodyUsed) throw new TypeError('Response body is already used');
        return super.clone();
    }
}

function sameOrigin(body, init = {}) {
    const response = new ReadOnceResponse(body, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
        ...init,
    });
    // Same-origin responses are 'basic'; a constructed Response reports 'default'.
    Object.defineProperty(response, 'type', { value: 'basic' });
    return response;
}

function makeCaches() {
    const named = new Map();
    const makeCache = () => {
        const entries = new Map();
        const keyOf = (key) => (typeof key === 'string' ? key : key.url);
        return {
            entries,
            match: async (key) => entries.get(keyOf(key)),
            put: async (key, response) => {
                entries.set(keyOf(key), response);
            },
        };
    };
    return {
        named,
        open: async (name) => {
            if (!named.has(name)) named.set(name, makeCache());
            return named.get(name);
        },
        keys: async () => [...named.keys()],
        delete: async (name) => named.delete(name),
    };
}

// Runs public/sw.js the way the browser does, with fake worker globals.
function loadWorker(fetchImpl) {
    const listeners = {};
    const caches = makeCaches();
    const self = {
        location: { origin: ORIGIN },
        addEventListener: (type, listener) => {
            listeners[type] = listener;
        },
        skipWaiting: vi.fn(),
        clients: { claim: vi.fn(async () => {}) },
    };
    new Function('self', 'caches', 'fetch', 'Response', 'URL', source)(
        self,
        caches,
        fetchImpl,
        Response,
        URL,
    );
    return { listeners, caches, self, fetch: fetchImpl };
}

function fetchEvent(worker, request) {
    const waits = [];
    const event = { request, respondWith: vi.fn(), waitUntil: (p) => waits.push(p) };
    worker.listeners.fetch(event);
    return { responded: event.respondWith.mock.calls[0]?.[0], waits };
}

const navigation = (path) => ({ method: 'GET', url: `${ORIGIN}${path}`, mode: 'navigate' });

async function savedPageHtml(worker) {
    const cache = worker.caches.named.get('web-bookmarks-shell-v1');
    const saved = await cache?.match('/');
    return saved ? saved.text() : undefined;
}

describe('service worker page cache', () => {
    it('copies the page before returning it, so the copy is saved after the browser reads it', async () => {
        const worker = loadWorker(vi.fn(async () => sameOrigin(APP_HTML)));
        const { responded, waits } = fetchEvent(worker, navigation('/'));
        const response = await responded;
        // The browser starts reading the body as soon as it gets the response.
        const bodyRead = response.text();
        expect(await bodyRead).toBe(APP_HTML);
        await Promise.all(waits);
        expect(await savedPageHtml(worker)).toBe(APP_HTML);
    });

    it('serves the saved page when the network fails', async () => {
        let online = true;
        const worker = loadWorker(
            vi.fn(async () => {
                if (!online) throw new TypeError('Failed to fetch');
                return sameOrigin(APP_HTML);
            }),
        );
        const first = fetchEvent(worker, navigation('/'));
        await (await first.responded).text();
        await Promise.all(first.waits);

        online = false;
        const offline = await fetchEvent(worker, navigation('/cards')).responded;
        expect(await offline.text()).toBe(APP_HTML);
    });

    it('serves the saved page on a 5xx answer but not on a 4xx answer', async () => {
        let status = 200;
        let body = APP_HTML;
        const worker = loadWorker(vi.fn(async () => sameOrigin(body, { status })));
        const first = fetchEvent(worker, navigation('/'));
        await (await first.responded).text();
        await Promise.all(first.waits);

        status = 503;
        body = 'Service unavailable';
        expect(await (await fetchEvent(worker, navigation('/')).responded).text()).toBe(APP_HTML);

        status = 404;
        body = 'Not found';
        const notFound = await fetchEvent(worker, navigation('/')).responded;
        expect(notFound.status).toBe(404);
        expect(await notFound.text()).toBe('Not found');
    });

    it('never saves a sign-in page or a redirect', async () => {
        let answer = () => sameOrigin(SIGN_IN_HTML);
        const worker = loadWorker(vi.fn(async () => answer()));
        const signIn = fetchEvent(worker, navigation('/'));
        await (await signIn.responded).text();
        await Promise.all(signIn.waits);
        expect(await savedPageHtml(worker)).toBeUndefined();

        answer = () => ({ type: 'opaqueredirect', status: 0 });
        const redirect = fetchEvent(worker, navigation('/'));
        expect((await redirect.responded).type).toBe('opaqueredirect');
        expect(await savedPageHtml(worker)).toBeUndefined();
    });

    it('does not answer API, Access, cross-origin or non-GET requests', () => {
        const fetchImpl = vi.fn();
        const worker = loadWorker(fetchImpl);
        const cases = [
            navigation('/api/auth/sign-in'),
            navigation('/cdn-cgi/access/logout'),
            { method: 'GET', url: 'https://other.test/page', mode: 'navigate' },
            { method: 'POST', url: `${ORIGIN}/`, mode: 'navigate' },
            { method: 'GET', url: `${ORIGIN}/api/bookmarks`, mode: 'cors' },
        ];
        for (const request of cases) {
            expect(fetchEvent(worker, request).responded, request.url).toBeUndefined();
        }
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('serves a built asset from the cache when the network is gone', async () => {
        const fetchImpl = vi.fn(async () =>
            sameOrigin('console.log(1)', { headers: { 'Content-Type': 'text/javascript' } }),
        );
        const worker = loadWorker(fetchImpl);
        const request = { method: 'GET', url: `${ORIGIN}/assets/index-abc.js`, mode: 'no-cors' };
        const first = fetchEvent(worker, request);
        await (await first.responded).text();
        await Promise.all(first.waits);

        const second = await fetchEvent(worker, request).responded;
        expect(await second.text()).toBe('console.log(1)');
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('takes over on install and deletes older shell caches on activate', async () => {
        const worker = loadWorker(vi.fn());
        await worker.caches.open('web-bookmarks-shell-v0');
        await worker.caches.open('other-app');
        worker.listeners.install({});
        expect(worker.self.skipWaiting).toHaveBeenCalled();

        const waits = [];
        worker.listeners.activate({ waitUntil: (p) => waits.push(p) });
        await Promise.all(waits);
        expect(await worker.caches.keys()).toEqual(['other-app']);
        expect(worker.self.clients.claim).toHaveBeenCalled();
    });
});

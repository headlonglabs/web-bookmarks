// @vitest-environment node
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const bundle = readFileSync(
    new URL('../../../tampermonkey/webbookmarks-palette.user.js', import.meta.url),
    'utf8',
);
const header = readFileSync(
    new URL('../../../tampermonkey/src/header.txt', import.meta.url),
    'utf8',
);
const pages = [];
const bookmark = {
    id: 1,
    name: 'Slow page bookmark',
    shortcut: '',
    url: 'https://example.com',
    isVisible: true,
    bookmarkGroup: 'Test',
    profile: 'home',
};

function page({
    root = true,
    body = false,
    cached = false,
    cachedBookmarks = [bookmark],
    ua = 'Windows',
    platform = 'Win32',
    touches = 0,
    profiles = null,
} = {}) {
    const dom = new JSDOM('<!doctype html><html></html>', {
        url: 'https://example.com',
        runScripts: 'outside-only',
    });
    pages.push(dom);
    const { window } = dom;
    Object.defineProperties(window.navigator, {
        userAgent: { value: ua },
        platform: { value: platform },
        maxTouchPoints: { value: touches },
    });
    if (!body) window.document.body.remove();
    window.document.head.remove();
    if (!root) window.document.documentElement.remove();

    const requests = [];
    const observers = [];
    const menus = [];
    const values = new Map(cached ? [['bookmarks_home', cachedBookmarks]] : []);
    if (profiles) values.set('cachedProfiles', profiles);
    let preferenceListener;
    const NativeObserver = window.MutationObserver;
    window.MutationObserver = class extends NativeObserver {
        constructor(callback) {
            super(callback);
            this.disconnect = vi.fn(() => NativeObserver.prototype.disconnect.call(this));
            observers.push(this);
        }
    };
    Object.assign(window, {
        GM_getValue: (key, fallback) => (values.has(key) ? values.get(key) : fallback),
        GM_setValue: (key, value) => values.set(key, value),
        GM_addValueChangeListener: (_key, callback) => { preferenceListener = callback; },
        GM_xmlhttpRequest: (options) => requests.push(options),
        GM_registerMenuCommand: (label, callback) => menus.push({ label, callback }),
        GM_unregisterMenuCommand: vi.fn(),
        GM_openInTab: vi.fn(),
        matchMedia: () => ({ matches: false }),
    });
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.eval(bundle);

    return {
        window,
        requests,
        observers,
        menus,
        setRemotePreference(mode) {
            const key = 'webBookmarks.openMultiplePreference';
            const record = JSON.stringify({ mode, updatedAt: Date.now() + 10000, version: 1, source: 'app' });
            const previous = values.get(key);
            values.set(key, record);
            preferenceListener(key, previous, record, true);
        },
        host: () => window.document.getElementById('wbp-shadow-host'),
        key(key = '/', code = 'Slash') {
            window.dispatchEvent(
                new window.KeyboardEvent('keydown', {
                    key,
                    code,
                    ctrlKey: key === '/',
                    altKey: key === '/',
                    bubbles: true,
                    composed: true,
                    cancelable: true,
                }),
            );
        },
    };
}

afterEach(() => {
    for (const dom of pages.splice(0)) dom.window.close();
});

describe('userscript startup during page loading', () => {
    it('shows and updates the multiple-opening mode with or without profile tabs', () => {
        const p = page({ cached: true, profiles: ['home', 'work'] });
        p.key();
        const shadow = p.host().shadowRoot;
        const indicator = shadow.querySelector('.wbp-open-multiple-indicator');
        expect(shadow.querySelectorAll('.wbp-profile-tab')).toHaveLength(2);
        expect(indicator.textContent).toBe('Browser tabs');
        expect(indicator.getAttribute('aria-label')).toBe('Multiple bookmarks open in Browser tabs');
        p.menus.find((item) => item.label.endsWith('Cards')).callback();
        expect(indicator.textContent).toBe('Cards page');
        p.setRemotePreference('tabs');
        expect(indicator.textContent).toBe('Browser tabs');
        p.key('Escape', 'Escape');

        const single = page({ cached: true, profiles: ['home'] });
        single.menus.find((item) => item.label.endsWith('Cards')).callback();
        single.key();
        expect(single.host().shadowRoot.querySelectorAll('.wbp-profile-tab')).toHaveLength(0);
        expect(single.host().shadowRoot.querySelector('.wbp-open-multiple-indicator').textContent).toBe('Cards page');
    });

    it.each([
        'https://web-bookmarks.jimlertech.com',
        'http://192.168.2.14:8792',
        'https://jimbrownhome1.tail8ad282.ts.net:8792',
    ])('announces a saved preference when the app bridge starts late at %s', async (origin) => {
        const dom = new JSDOM('<!doctype html><html></html>', {
            url: origin,
            runScripts: 'outside-only',
        });
        pages.push(dom);
        const { window } = dom;
        const record = { mode: 'cards', updatedAt: 1000, version: 1, source: 'userscript' };
        Object.assign(window, {
            GM_getValue: () => JSON.stringify(record),
            GM_setValue: vi.fn(),
            GM_addValueChangeListener: vi.fn(),
            GM_registerMenuCommand: vi.fn(),
            GM_unregisterMenuCommand: vi.fn(),
        });
        const messages = [];
        window.addEventListener('message', (event) => messages.push(event.data));
        window.eval(bundle);
        await new Promise((resolve) => window.setTimeout(resolve, 25));
        expect(messages).toContainEqual({
            type: 'webbookmarks-open-multiple-sync',
            record,
            source: 'userscript',
        });
    });

    it('updates the two multi-open menu commands without duplicates', () => {
        const dom = new JSDOM('<!doctype html><html></html>', {
            url: 'https://web-bookmarks.jimlertech.com',
            runScripts: 'outside-only',
        });
        pages.push(dom);
        const { window } = dom;
        const values = new Map();
        const menus = new Map();
        let nextId = 0;
        Object.assign(window, {
            GM_getValue: (key, fallback) => values.get(key) ?? fallback,
            GM_setValue: (key, value) => values.set(key, value),
            GM_addValueChangeListener: vi.fn(),
            GM_registerMenuCommand: (label, callback) => {
                const id = ++nextId;
                menus.set(id, { label, callback });
                return id;
            },
            GM_unregisterMenuCommand: (id) => menus.delete(id),
        });
        window.eval(bundle);
        [...menus.values()].find((item) => item.label.endsWith('Cards')).callback();
        expect([...menus.values()].map((item) => item.label)).toEqual([
            'Multi-open: Tabs',
            '\u2713 Multi-open: Cards',
        ]);
    });

    it('opens a group in new tabs in bookmark order', () => {
        const bookmarks = ['a', 'b', 'c'].map((name, index) => ({
            ...bookmark,
            id: index + 1,
            name,
            url: `https://${name}.example`,
        }));
        const p = page({ cached: true, cachedBookmarks: bookmarks });
        p.key();
        const group = [...p.host().shadowRoot.querySelectorAll('.wbp-item')].find(
            (row) => row.querySelector('.wbp-item-label').textContent === 'Test',
        );
        group.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, ctrlKey: true }));
        expect(p.window.GM_openInTab.mock.calls).toEqual(
            bookmarks.map((item, index) => [item.url, { active: index === 0, insert: false }]),
        );
    });

    it('opens the cards page in a new tab on Ctrl+Enter', () => {
        const bookmarks = [
            { ...bookmark, name: 'a', url: 'https://a.example' },
            { ...bookmark, id: 2, name: 'b', url: 'https://b.example' },
        ];
        const p = page({ cached: true, cachedBookmarks: bookmarks });
        const cards = new JSDOM('<!doctype html><html></html>', { url: 'about:blank' });
        pages.push(cards);
        cards.window.focus = vi.fn();
        p.window.open = vi.fn(() => cards.window);
        p.menus.find((item) => item.label.endsWith('Cards')).callback();
        p.key();
        const group = [...p.host().shadowRoot.querySelectorAll('.wbp-item')].find(
            (row) => row.querySelector('.wbp-item-label').textContent === 'Test',
        );
        group.dispatchEvent(new p.window.MouseEvent('mouseenter'));
        p.window.dispatchEvent(new p.window.KeyboardEvent('keydown', {
            key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true,
        }));
        expect(p.window.open).toHaveBeenCalledWith('about:blank', '_blank');
        expect(p.window.document.querySelector('.card')).toBeNull();
        expect(cards.window.opener).toBeNull();
        expect(cards.window.focus).toHaveBeenCalledOnce();
        expect([...cards.window.document.querySelectorAll('.card')].map((card) =>
            card.querySelector('.name').textContent,
        )).toEqual(['a', 'b']);
    });

    it('keeps the current page when the new cards tab is blocked', () => {
        const p = page({ cached: true, cachedBookmarks: [
            { ...bookmark, name: 'a' },
            { ...bookmark, id: 2, name: 'b' },
        ] });
        p.window.open = vi.fn(() => null);
        const warn = vi.spyOn(p.window.console, 'warn').mockImplementation(() => {});
        p.menus.find((item) => item.label.endsWith('Cards')).callback();
        p.key();
        const group = [...p.host().shadowRoot.querySelectorAll('.wbp-item')].find(
            (row) => row.querySelector('.wbp-item-label').textContent === 'Test',
        );
        group.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, ctrlKey: true }));
        expect(warn).toHaveBeenCalledOnce();
        expect(p.window.document.querySelector('.card')).toBeNull();
    });

    it('keeps opening the cards page in the current tab by default', () => {
        const p = page({ cached: true, cachedBookmarks: [
            { ...bookmark, name: 'a' },
            { ...bookmark, id: 2, name: 'b' },
        ] });
        p.window.open = vi.fn();
        p.menus.find((item) => item.label.endsWith('Cards')).callback();
        p.key();
        const group = [...p.host().shadowRoot.querySelectorAll('.wbp-item')].find(
            (row) => row.querySelector('.wbp-item-label').textContent === 'Test',
        );
        group.click();
        expect(p.window.open).not.toHaveBeenCalled();
        expect(p.window.document.querySelectorAll('.card')).toHaveLength(2);
    });

    it('opens a file first when the current tab cannot navigate to it', () => {
        const bookmarks = [
            { ...bookmark, name: 'a', url: 'file:///a' },
            { ...bookmark, id: 2, name: 'b', url: 'https://b.example' },
        ];
        const p = page({ cached: true, cachedBookmarks: bookmarks });
        p.key();
        const group = [...p.host().shadowRoot.querySelectorAll('.wbp-item')].find(
            (row) => row.querySelector('.wbp-item-label').textContent === 'Test',
        );
        group.click();
        expect(p.window.GM_openInTab.mock.calls).toEqual([
            ['file:///a', { active: true, insert: true }],
            ['https://b.example', { active: false, insert: false }],
        ]);
    });

    it('selects bookmarks from a huge numeric range without freezing', () => {
        const p = page({ cached: true });
        p.key();
        const shadow = p.host().shadowRoot;
        const input = shadow.querySelector('.wbp-input');
        input.value = 'Slow 1-99999999999';
        input.dispatchEvent(new p.window.Event('input', { bubbles: true }));
        expect(shadow.querySelector('.wbp-item-selected')?.textContent).toContain('Slow page bookmark');
    });

    it('keeps the initially focused palette container free of a browser outline', () => {
        expect(bundle).toMatch(/\.wbp-container:focus\s*\{\s*outline: none;/);
        const css = readFileSync(new URL('./App.css', import.meta.url), 'utf8');
        expect(css).toMatch(
            /\.palette-container\[tabindex='-1'\]:focus,\s*\.modal-backdrop-custom\[tabindex='-1'\]:focus\s*\{\s*outline: none;/,
        );
        expect(css).not.toMatch(/input:focus\s*\{\s*outline: none;/);
    });

    it.each([
        ['desktop', 'Windows', 'Win32', 0, 'wbp-input'],
        ['iPhone', 'iPhone', 'iPhone', 5, 'wbp-container'],
        ['iPad', 'iPad', 'iPad', 5, 'wbp-container'],
        ['desktop-UA iPad', 'Macintosh', 'MacIntel', 5, 'wbp-container'],
    ])(
        'opens safely on %s and allows explicit input focus',
        (_name, ua, platform, touches, expected) => {
            const p = page({ ua, platform, touches, cached: true });
            p.key();
            const shadow = p.host().shadowRoot;
            expect(shadow.activeElement.className).toBe(expected);
            const input = shadow.querySelector('.wbp-input');
            input.focus();
            expect(shadow.activeElement).toBe(input);
        },
    );

    it('ships document-start timing and the menu grant in source and bundle metadata', () => {
        expect(bundle.startsWith(header.trimEnd())).toBe(true);
        for (const text of [header, bundle]) {
            expect(text).toMatch(/@version\s+\d+\.\d+\.\d+(?:\r?\n|$)/);
            expect(text).toMatch(/@run-at\s+document-start/);
            expect(text).toMatch(/@grant\s+GM_registerMenuCommand/);
        }
    });

    it('registers the menu and shortcut before any document root exists', () => {
        const p = page({ root: false });
        expect(p.menus[0].label).toBe('Open WebBookmarks Palette');
        p.key();
        expect(p.observers).toHaveLength(1);
        expect(p.host()).toBeNull();
    });

    it('opens when the root arrives without waiting for a head, body or page load', async () => {
        const p = page({ root: false });
        p.key();
        const root = p.window.document.createElement('html');
        p.window.document.appendChild(root);
        await Promise.resolve();
        expect(p.observers[0].disconnect).toHaveBeenCalledOnce();
        expect(p.host().parentNode).toBe(root);
        expect(p.window.document.head).toBeNull();
        expect(p.window.document.body).toBeNull();
        expect(p.host().shadowRoot.textContent).toContain('Loading');
        expect(p.host().shadowRoot.activeElement.className).toBe('wbp-input');
    });

    it('cancels a queued open on the second shortcut and disconnects the observer', async () => {
        const p = page({ root: false });
        p.key();
        p.key();
        p.window.document.appendChild(p.window.document.createElement('html'));
        await Promise.resolve();
        expect(p.observers).toHaveLength(1);
        expect(p.observers[0].disconnect).toHaveBeenCalledOnce();
        expect(p.host()).toBeNull();
        p.key();
        expect(p.host()).not.toBeNull();
    });

    it('queues repeated menu opens once and opens only one host after root arrival', async () => {
        const p = page({ root: false });
        p.menus[0].callback();
        p.menus[0].callback();
        p.window.document.appendChild(p.window.document.createElement('html'));
        await Promise.resolve();
        expect(p.observers).toHaveLength(1);
        expect(p.window.document.querySelectorAll('#wbp-shadow-host')).toHaveLength(1);
    });

    it('shows and focuses the loading palette while bookmark requests remain pending', () => {
        const p = page();
        p.key();
        expect(p.requests.length).toBeGreaterThan(0);
        expect(p.host().shadowRoot.textContent).toContain('Loading');
        expect(p.host().shadowRoot.activeElement.className).toBe('wbp-input');
        expect(p.window.document.documentElement.querySelector('style').textContent).toContain(
            '@font-face',
        );
    });

    it('shows cached bookmarks before a slow refresh returns', () => {
        const p = page({ cached: true });
        p.key();
        expect(p.host().shadowRoot.textContent).toContain(bookmark.name);
        expect(p.host().shadowRoot.textContent).not.toContain('Loading');
        expect(p.requests.length).toBeGreaterThan(0);
    });

    it('keeps one connected palette through body creation and replacement', () => {
        const p = page({ cached: true });
        p.key();
        const host = p.host();
        const root = p.window.document.documentElement;
        root.appendChild(p.window.document.createElement('body'));
        p.window.document.body.replaceWith(p.window.document.createElement('body'));
        expect(host.parentNode).toBe(root);
        expect(host.isConnected).toBe(true);
        expect(p.window.document.querySelectorAll('#wbp-shadow-host')).toHaveLength(1);
    });

    it('reattaches a detached palette on the shortcut or menu', () => {
        const p = page({ cached: true });
        p.key();
        const host = p.host();
        host.remove();
        p.key();
        expect(p.host()).toBe(host);
        expect(host.shadowRoot.activeElement.className).toBe('wbp-input');
        host.remove();
        p.menus[0].callback();
        expect(p.host()).toBe(host);
    });

    it('still toggles and closes with Escape, without duplicating the font style', () => {
        const p = page({ cached: true });
        p.key();
        p.key();
        expect(p.host()).toBeNull();
        p.menus[0].callback();
        p.key('Escape', 'Escape');
        expect(p.host()).toBeNull();
        expect(p.window.document.documentElement.querySelectorAll(':scope > style')).toHaveLength(
            1,
        );
    });
});

// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { sanitizeUrl, escapeHtml, openUrls, renderSafariOpenUrlsPage } from './utils';

// Locks in the XSS guard (fix from ace0af7 / #4): dangerous URL schemes must be
// neutralized to about:blank, including control-character bypass payloads, while
// safe URLs pass through untouched.
describe('sanitizeUrl', () => {
    it('neutralizes dangerous schemes to about:blank', () => {
        for (const url of [
            'javascript:alert(1)',
            'JavaScript:alert(1)',
            '  javascript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'vbscript:msgbox(1)',
        ]) {
            expect(sanitizeUrl(url)).toBe('about:blank');
        }
    });

    it('neutralizes control-character bypass payloads', () => {
        expect(sanitizeUrl('java\tscript:alert(1)')).toBe('about:blank');
        expect(sanitizeUrl('java\nscript:alert(1)')).toBe('about:blank');
        expect(sanitizeUrl('\u0000javascript:alert(1)')).toBe('about:blank');
    });

    it('leaves safe and relative URLs untouched', () => {
        for (const url of [
            'https://example.com',
            'http://example.com/path?q=1',
            'mailto:a@b.com',
            '/relative/path',
            'tel:+15551234567',
        ]) {
            expect(sanitizeUrl(url)).toBe(url);
        }
    });

    it('handles empty / nullish input safely', () => {
        expect(sanitizeUrl('')).toBe('');
        expect(sanitizeUrl(undefined as unknown as string)).toBe('');
    });
});

// Multi-open requests extra URLs synchronously inside the click gesture.
describe('openUrls (multi-open, same tab)', () => {
    afterEach(() => vi.restoreAllMocks());

    it('opens the remaining URLs synchronously and navigates to the first', () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
        const setHref = vi.fn();
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: {
                get href() {
                    return 'https://self.example';
                },
                set href(v: string) {
                    setHref(v);
                },
            },
        });

        openUrls(
            [
                { name: 'a', url: 'https://a.example' },
                { name: 'b', url: 'https://b.example' },
                { name: 'c', url: 'https://c.example' },
            ],
            false,
        );

        expect(open).toHaveBeenCalledTimes(2);
        expect(open).toHaveBeenNthCalledWith(1, 'https://b.example', '_blank', 'noopener');
        expect(open).toHaveBeenNthCalledWith(2, 'https://c.example', '_blank', 'noopener');
        expect(focus).toHaveBeenCalledOnce();
        expect(setHref).toHaveBeenCalledWith('https://a.example');
    });
});

describe('renderSafariOpenUrlsPage', () => {
    it('renders sanitized, escaped links in order with the return URL and new-tab behavior', () => {
        const html = renderSafariOpenUrlsPage('https://self.example/?from=<bookmarks>', [
            { name: '<script>alert("first")</script>', url: 'javascript:alert(1)' },
            { name: 'Second & last', url: 'https://b.example/?q="safe"' },
        ]);
        const document = new DOMParser().parseFromString(html, 'text/html');
        const cards = [...document.querySelectorAll<HTMLAnchorElement>('.card')];

        expect(document.querySelector('h1')?.textContent).toBe('Open bookmarks');
        expect(document.querySelector('.back')?.getAttribute('href')).toBe(
            'https://self.example/?from=<bookmarks>',
        );
        expect(cards.map((card) => card.textContent?.trim())).toEqual([
            '<script>alert("first")</script>↗',
            'Second & last↗',
        ]);
        expect(cards.map((card) => card.getAttribute('href'))).toEqual([
            'about:blank',
            'https://b.example/?q="safe"',
        ]);
        expect(cards.every((card) => card.target === '_blank')).toBe(true);
        expect(cards.every((card) => card.rel === 'noopener noreferrer')).toBe(true);
        expect(document.querySelector('script')).toBeNull();
        expect(document.querySelector('.note')?.textContent).toContain(
            'Use Tab to focus a link, then press Enter to open it.',
        );
    });
});
describe('openUrls (new tabs)', () => {
    afterEach(() => vi.restoreAllMocks());

    it('requests focus on the new cards tab', () => {
        vi.stubGlobal('localStorage', {
            getItem: () => JSON.stringify({
                mode: 'cards', updatedAt: 1, version: 1, source: 'app',
            }),
        });
        const frame = document.createElement('iframe');
        document.body.appendChild(frame);
        const cardWindow = frame.contentWindow;
        if (!cardWindow) throw new Error('Could not create cards window');
        const focus = vi.spyOn(cardWindow, 'focus').mockImplementation(() => {});
        vi.spyOn(window, 'open').mockReturnValue(cardWindow);
        try {
            openUrls([{ name: 'a', url: 'https://a.example' }, { name: 'b', url: 'https://b.example' }], true);
            expect(cardWindow.document.querySelectorAll('.card')).toHaveLength(2);
            expect(focus).toHaveBeenCalledOnce();
        } finally {
            vi.unstubAllGlobals();
            frame.remove();
        }
    });

    it('opens bookmarks in list order and requests focus on the first tab', () => {
        const firstTab = Object.create(window) as Window;
        Object.defineProperty(firstTab, 'opener', { value: window, writable: true });
        Object.defineProperty(firstTab, 'location', { value: { href: '' } });
        const focus = vi.fn();
        Object.defineProperty(firstTab, 'focus', { value: focus });
        const open = vi.spyOn(window, 'open').mockReturnValueOnce(firstTab).mockReturnValue(null);
        openUrls(
            [
                { name: 'a', url: 'https://a.example' },
                { name: 'b', url: 'https://b.example' },
                { name: 'c', url: 'https://c.example' },
            ],
            true,
        );
        expect(open.mock.calls.map(([url]) => url)).toEqual([
            'about:blank',
            'https://b.example',
            'https://c.example',
        ]);
        expect(firstTab.opener).toBeNull();
        expect(firstTab.location.href).toBe('https://a.example');
        expect(open).toHaveBeenNthCalledWith(2, 'https://b.example', '_blank', 'noopener');
        expect(open).toHaveBeenNthCalledWith(3, 'https://c.example', '_blank', 'noopener');
        expect(focus).toHaveBeenCalledOnce();
    });

    it('reports a blocked first tab and still attempts the remaining tabs', () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        openUrls([{ name: 'a', url: 'https://a.example' }, { name: 'b', url: 'https://b.example' }], true);
        expect(open).toHaveBeenNthCalledWith(2, 'https://b.example', '_blank', 'noopener');
        expect(warn).toHaveBeenCalledOnce();
    });
});

describe('escapeHtml', () => {
    it('escapes HTML-significant characters', () => {
        expect(escapeHtml('<script>"&\'</script>')).toBe(
            '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;',
        );
    });

    it('leaves plain text untouched', () => {
        expect(escapeHtml('hello world 123')).toBe('hello world 123');
    });
});

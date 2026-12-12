// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { sanitizeUrl, openUrls } from './utils';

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
                { id: 1, name: 'a', url: 'https://a.example' },
                { id: 2, name: 'b', url: 'https://b.example' },
                { id: 3, name: 'c', url: 'https://c.example' },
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

describe('openUrls (new tabs)', () => {
    afterEach(() => vi.restoreAllMocks());

    it('opens the hosted cards URL and requests focus', () => {
        vi.stubGlobal('localStorage', {
            getItem: () =>
                JSON.stringify({
                    mode: 'cards',
                    updatedAt: 1,
                    version: 1,
                    source: 'app',
                }),
        });
        const frame = document.createElement('iframe');
        document.body.appendChild(frame);
        const cardWindow = frame.contentWindow;
        if (!cardWindow) throw new Error('Could not create cards window');
        const focus = vi.spyOn(cardWindow, 'focus').mockImplementation(() => {});
        vi.spyOn(window, 'open').mockReturnValue(cardWindow);
        try {
            openUrls(
                [
                    { id: 2, name: 'a', url: 'https://a.example' },
                    { id: 1, name: 'b', url: 'https://b.example' },
                ],
                true,
                'search terms',
            );
            expect(window.open).toHaveBeenCalledWith(
                `${new URL(window.location.href).origin}/cards#ids=2%2C1&query=search+terms`,
                '_blank',
            );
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
                { id: 1, name: 'a', url: 'https://a.example' },
                { id: 2, name: 'b', url: 'https://b.example' },
                { id: 3, name: 'c', url: 'https://c.example' },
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
        openUrls(
            [
                { id: 1, name: 'a', url: 'https://a.example' },
                { id: 2, name: 'b', url: 'https://b.example' },
            ],
            true,
        );
        expect(open).toHaveBeenNthCalledWith(2, 'https://b.example', '_blank', 'noopener');
        expect(warn).toHaveBeenCalledOnce();
    });
});

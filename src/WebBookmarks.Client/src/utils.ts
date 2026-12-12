import type { WebBookmarksItem } from './types';
import { buildCardsUrl, resolveShortcutTargets, sanitizeUrl } from './palette-core';
import { readOpenMultipleMode } from './lib/openMultiplePreference';

export { wildcardMatch, resolveBookmarkUrl, sanitizeUrl } from './palette-core';

export function openUrls(
    items: Pick<WebBookmarksItem, 'id' | 'name' | 'url'>[],
    openInNewTab = false,
    query = '',
) {
    if (items.length === 0) return;
    if (items.length > 1 && readOpenMultipleMode() === 'cards') {
        const cardsUrl = buildCardsUrl(
            window.location.href,
            items.map((item) => item.id),
            query,
        );
        if (openInNewTab) {
            const cardWindow = window.open(cardsUrl, '_blank');
            if (cardWindow) {
                cardWindow.opener = null;
                cardWindow.focus();
            } else {
                console.warn('[WebBookmarks] The bookmark cards tab could not be opened.');
            }
        } else {
            window.location.href = cardsUrl;
        }
    } else if (openInNewTab) {
        if (items.length === 1) {
            window.open(sanitizeUrl(items[0].url), '_blank', 'noopener');
            return;
        }
        const firstTab = window.open('about:blank', '_blank');
        if (firstTab) {
            firstTab.opener = null;
            firstTab.location.href = sanitizeUrl(items[0].url);
        } else {
            console.warn('[WebBookmarks] The first bookmark tab could not be opened.');
        }
        for (let i = 1; i < items.length; i++) {
            window.open(sanitizeUrl(items[i].url), '_blank', 'noopener');
        }
        firstTab?.focus();
    } else {
        // Keep popup requests in the click's user-gesture stack. Browsers may
        // still require popup permission to open more than one tab.
        for (let i = 1; i < items.length; i++) {
            window.open(sanitizeUrl(items[i].url), '_blank', 'noopener');
        }
        if (items.length > 1) window.focus();
        window.location.href = sanitizeUrl(items[0].url);
    }
}

// Matching and URL resolution are shared with the palette.
export function navigateByShortcut(
    input: string,
    bookmarks: WebBookmarksItem[],
    openInNewTab = false,
): boolean {
    const targets = resolveShortcutTargets(input, bookmarks);
    if (targets.length === 0) return false;
    openUrls(targets, openInNewTab, input);
    return true;
}

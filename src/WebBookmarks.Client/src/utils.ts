import type { WebBookmarksItem } from './types';
import { resolveShortcutTargets, sanitizeUrl } from './palette-core';
import { readOpenMultipleMode } from './lib/openMultiplePreference';

// wildcardMatch, resolveBookmarkUrl and sanitizeUrl now live in the shared
// palette-core; re-exported here so existing '../utils' import sites keep working.
export { wildcardMatch, resolveBookmarkUrl, sanitizeUrl } from './palette-core';

const HTML_ESCAPES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

export function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

function writeCardsPage(target: Window, html: string): void {
    target.document.open();
    target.document.write(html);
    target.document.close();
}

export function renderSafariOpenUrlsPage(selfUrl: string, items: { name: string; url: string }[]) {
    const safeSelfUrl = escapeHtml(sanitizeUrl(selfUrl));
    const cards = items
        .map((item) => {
            const safeUrl = escapeHtml(sanitizeUrl(item.url));
            const safeName = escapeHtml(item.name);
            return `<a class="card" href="${safeUrl}" target="_blank" rel="noopener noreferrer"><span class="name">${safeName}</span><span class="arrow" aria-hidden="true">&#8599;</span></a>`;
        })
        .join('');

    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Web Bookmarks</title>
<style>:root{color-scheme:dark;--bg:#020617;--surface:#0f172a;--surface-2:#172033;--line:#293548;--text:#f8fafc;--muted:#a8b4c6;--accent:#3b82f6;--accent-text:#93c5fd;}*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display',system-ui,sans-serif}body{display:flex;min-height:100vh}main{width:min(100% - 24px, 920px);margin:0 auto;padding:32px 0 48px}.back{display:inline-flex;align-items:center;min-height:44px;color:var(--accent-text);text-decoration:none;font-weight:600}.back:focus-visible,.card:focus-visible{outline:2px solid var(--accent);outline-offset:3px}header{padding:36px 0 20px}h1{margin:0;font-size:clamp(28px,4vw,36px);line-height:1.15}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,200px),1fr));gap:12px;margin-top:12px}.card{min-height:128px;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:20px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--text);text-decoration:none;box-shadow:0 10px 28px rgb(0 0 0 / 20%)}.card:hover{border-color:var(--accent);background:var(--surface-2)}.name{font-size:17px;font-weight:600;overflow-wrap:anywhere}.arrow{flex:none;color:var(--accent-text);font-size:22px}.note{margin-top:24px;color:var(--muted);font-size:13px}@media (max-width:480px){main{width:min(100% - 16px, 920px);padding-top:24px}header{padding-top:18px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.card{min-height:136px;flex-direction:column-reverse;align-items:flex-start;padding:12px}.arrow{align-self:flex-end;font-size:18px}.name{font-size:14px;line-height:1.3;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}}</style></head><body><main><a class="back" href="${safeSelfUrl}" aria-label="Return to Web Bookmarks">&#8592;&nbsp; Web Bookmarks</a><header><h1>Open bookmarks</h1></header><div class="grid">${cards}</div><p class="note">Use Tab to focus a link, then press Enter to open it.</p></main></body></html>`;
}

export function openUrls(items: { name: string; url: string }[], openInNewTab = false) {
    if (items.length === 0) return;
    if (items.length > 1 && readOpenMultipleMode() === 'cards') {
        const html = renderSafariOpenUrlsPage(window.location.href, items);
        if (openInNewTab) {
            const cardWindow = window.open('about:blank', '_blank');
            if (cardWindow) {
                let written = false;
                try {
                    writeCardsPage(cardWindow, html);
                    written = true;
                } catch (error) {
                    cardWindow.close();
                    console.error('[WebBookmarks] Could not open the bookmark cards page in a new tab:', error);
                }
                if (written) {
                    cardWindow.focus();
                    return;
                }
            }
            console.warn('[WebBookmarks] The bookmark cards page was opened in the current tab because the new tab could not be created.');
        }
        writeCardsPage(window, html);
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

// Resolves a raw "<shortcut> <terms…>" command against the bookmark list and, if
// it matches, opens the matching bookmark(s). Matching + URL resolution live in
// palette-core (resolveShortcutTargets) so this and the palette stay in sync.
// Returns true when it navigated, false otherwise.
export function navigateByShortcut(input: string, bookmarks: WebBookmarksItem[], openInNewTab = false): boolean {
    const targets = resolveShortcutTargets(input, bookmarks);
    if (targets.length === 0) return false;
    openUrls(targets, openInNewTab);
    return true;
}

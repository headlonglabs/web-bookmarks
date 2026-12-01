import { useEffect, useState } from 'react';
import { fetchBookmarks } from '../api';
import { parseCardsSelection, resolveBookmarkUrl, sanitizeUrl } from '../palette-core';
import { useFirstLoad } from '../hooks/useFirstLoad';
import type { WebBookmarksItem } from '../types';
import './CardsPage.css';

export default function CardsPage() {
    const [items, setItems] = useState<{ id: number; name: string; url: string }[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    useFirstLoad(!loading, !!error);

    useEffect(() => {
        let active = true;
        let request = 0;
        async function load() {
            const current = ++request;
            setLoading(true);
            setError('');
            setItems([]);
            try {
                const { ids, query } = parseCardsSelection(window.location.hash);
                const bookmarks = await fetchBookmarks(true);
                const byId = new Map<number, WebBookmarksItem>(
                    bookmarks.map((item) => [item.id, item]),
                );
                const missing = ids.filter((id) => !byId.has(id));
                const selected = ids.flatMap((id) => {
                    const item = byId.get(id);
                    return item
                        ? [
                              {
                                  id,
                                  name: item.name,
                                  url: sanitizeUrl(resolveBookmarkUrl(item, query)),
                              },
                          ]
                        : [];
                });
                if (!active || current !== request) return;
                setItems(selected);
                setError(
                    missing.length
                        ? `Some selected bookmarks are no longer available (IDs: ${missing.join(', ')}).`
                        : '',
                );
            } catch (reason) {
                if (!active || current !== request) return;
                console.error('[WebBookmarks] Could not load the cards page:', reason);
                setError(
                    reason instanceof Error
                        ? reason.message
                        : 'Could not load the selected bookmarks.',
                );
            } finally {
                if (active && current === request) setLoading(false);
            }
        }
        void load();
        window.addEventListener('hashchange', load);
        return () => {
            active = false;
            window.removeEventListener('hashchange', load);
        };
    }, []);

    return (
        <main className="cards-page">
            <a className="cards-back" href="/?landing=1" aria-label="Return to Web Bookmarks">
                {'\u2190\u00a0'} Web Bookmarks
            </a>
            <header>
                <h1>Open bookmarks</h1>
            </header>
            {loading && <p role="status">Loading bookmarks...</p>}
            {error && <p role="alert">{error}</p>}
            <div className="cards-grid">
                {items.map((item, index) => (
                    <a
                        className="bookmark-card"
                        key={`${item.id}-${index}`}
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        <span className="card-name">{item.name}</span>
                        <span className="card-arrow" aria-hidden="true">
                            {'\u2197'}
                        </span>
                    </a>
                ))}
            </div>
            {!loading && items.length > 0 && (
                <p className="cards-note">Use Tab to focus a link, then press Enter to open it.</p>
            )}
        </main>
    );
}

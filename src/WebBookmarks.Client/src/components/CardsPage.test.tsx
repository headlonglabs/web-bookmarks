import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchBookmarks } from '../api';
import CardsPage from './CardsPage';

vi.mock('../api', () => ({ fetchBookmarks: vi.fn() }));

let root: Root;
let host: HTMLDivElement;

const bookmark = {
    id: 1,
    name: 'Search',
    shortcut: 'g',
    description: '',
    url: 'https://example.com',
    urls: 'https://example.com/?q={q}',
    isVisible: false,
    bookmarkGroup: 'Group',
    sortOrder: 0,
    profile: 'work',
    isFavorite: false,
};

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    window.history.replaceState({}, '', '/cards#ids=2,1&query=g+a%26b');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    vi.mocked(fetchBookmarks).mockResolvedValue([
        bookmark,
        {
            ...bookmark,
            id: 2,
            name: '<script>unsafe</script>',
            url: 'javascript:alert(1)',
            urls: null,
        },
        { ...bookmark, id: 3, name: 'Not selected' },
    ]);
});

afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    window.history.replaceState({}, '', '/');
    vi.unstubAllGlobals();
    vi.resetAllMocks();
});

it('loads all profiles and hidden records, preserving selection order and safe search destinations', async () => {
    await act(async () => root.render(<CardsPage />));
    expect(fetchBookmarks).toHaveBeenCalledWith(true);
    const cards = [...host.querySelectorAll<HTMLAnchorElement>('.bookmark-card')];
    expect(cards.map((card) => card.querySelector('.card-name')?.textContent)).toEqual([
        '<script>unsafe</script>',
        'Search',
    ]);
    expect(cards.map((card) => card.getAttribute('href'))).toEqual([
        'about:blank',
        'https://example.com/?q=a%26b',
    ]);
    expect(
        cards.every((card) => card.target === '_blank' && card.rel === 'noopener noreferrer'),
    ).toBe(true);
    expect(host.querySelector('script')).toBeNull();
});

it('shows missing records without hiding the available cards', async () => {
    window.history.replaceState({}, '', '/cards#ids=99,1');
    await act(async () => root.render(<CardsPage />));
    expect(host.querySelector('[role=alert]')?.textContent).toContain('99');
    expect(host.querySelectorAll('.bookmark-card')).toHaveLength(1);
});

it('updates the selection when the fragment changes', async () => {
    await act(async () => root.render(<CardsPage />));
    await act(async () => {
        window.history.replaceState({}, '', '/cards#ids=1');
        window.dispatchEvent(new Event('hashchange'));
    });
    expect(host.querySelectorAll('.bookmark-card')).toHaveLength(1);
    expect(host.querySelector('.card-name')?.textContent).toBe('Search');
});

it('shows API failures explicitly', async () => {
    vi.mocked(fetchBookmarks).mockRejectedValue(new Error('Failed to fetch bookmarks: 503'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await act(async () => root.render(<CardsPage />));
        expect(host.querySelector('[role=alert]')?.textContent).toBe(
            'Failed to fetch bookmarks: 503',
        );
        expect(host.querySelectorAll('.bookmark-card')).toHaveLength(0);
    } finally {
        log.mockRestore();
    }
});

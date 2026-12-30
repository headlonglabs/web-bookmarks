import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BookmarkModal from './BookmarkModal';

vi.mock('../api', () => ({
    checkAlias: vi.fn(async () => ({ isDuplicate: false, matches: [] })),
    createBookmark: vi.fn(async () => {
        throw new Error("You're offline. Changes are off until the connection returns.");
    }),
    updateBookmark: vi.fn(),
    fetchGroups: vi.fn(async () => []),
}));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe('BookmarkModal save', () => {
    it('says "Not saved" on a failed save and keeps what was typed', async () => {
        await act(async () => {
            root.render(
                createElement(BookmarkModal, {
                    bookmark: null,
                    allBookmarks: [],
                    activeProfile: 'home',
                    profiles: ['home'],
                    onClose: () => {},
                    onSaved: () => {},
                    prefill: {
                        name: 'Typed name',
                        url: 'https://example.com',
                        bookmarkGroup: 'Group',
                        profile: 'home',
                    },
                }),
            );
        });
        const form = container.querySelector('form')!;
        await act(async () => {
            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });
        expect(container.textContent).toContain(
            "Not saved: You're offline. Changes are off until the connection returns.",
        );
        expect([...container.querySelectorAll('input')].some((i) => i.value === 'Typed name')).toBe(
            true,
        );
    });
});

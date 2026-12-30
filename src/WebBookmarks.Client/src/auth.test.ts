import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { takeSignInFailure } from './auth';

const KEY = 'webbookmarks_sign_in_attempt';

function makeSessionStorage() {
    const map = new Map<string, string>();
    return {
        getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
        setItem: (k: string, v: string) => void map.set(k, String(v)),
        removeItem: (k: string) => void map.delete(k),
    };
}

describe('takeSignInFailure', () => {
    let storage: ReturnType<typeof makeSessionStorage>;
    beforeEach(() => {
        storage = makeSessionStorage();
        vi.stubGlobal('sessionStorage', storage);
    });
    afterEach(() => vi.unstubAllGlobals());

    // A sign-in that comes straight back still signed out should be reported once, not offered again on a loop.
    it('reports a recent sign-in attempt that is still refused, and only once', () => {
        storage.setItem(KEY, String(Date.now()));
        expect(takeSignInFailure()).toBe(true);
        expect(takeSignInFailure()).toBe(false);
    });

    it('ignores an attempt older than two minutes', () => {
        storage.setItem(KEY, String(Date.now() - 5 * 60 * 1000));
        expect(takeSignInFailure()).toBe(false);
    });
});

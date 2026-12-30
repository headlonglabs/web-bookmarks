import type { WebBookmarksItem } from '../types';

// Local (offline) bookmark cache, keyed per profile. Reads adopt-and-migrate the
// legacy un-profiled `bookmarks` key exactly once, after which it is never read
// again; writes only ever touch the profile-aware `bookmarks_<profile>` key.
export function getLocalBookmarks(profile: string): WebBookmarksItem[] | null {
    try {
        const cached = localStorage.getItem(`bookmarks_${profile}`);
        if (cached) return JSON.parse(cached);
        // One-time migration from the legacy un-profiled key: adopt it under the
        // profile-aware key, then drop the legacy key so it's never read again.
        const legacy = localStorage.getItem('bookmarks');
        if (legacy) {
            localStorage.setItem(`bookmarks_${profile}`, legacy);
            localStorage.removeItem('bookmarks');
            return JSON.parse(legacy);
        }
        return null;
    } catch {
        return null;
    }
}

export function setLocalBookmarks(profile: string, data: WebBookmarksItem[]) {
    // Best-effort offline cache: a full store (QuotaExceededError) or a disabled
    // localStorage must never bubble up, or it would reject the fetch success path
    // and surface an error even though fresh bookmarks loaded fine.
    try {
        localStorage.setItem(`bookmarks_${profile}`, JSON.stringify(data));
        localStorage.setItem(`bookmarksSavedAt_${profile}`, new Date().toISOString());
        // Drop the legacy un-profiled key if an older build left it behind.
        localStorage.removeItem('bookmarks');
    } catch {
        // Ignore: skip the offline cache write, still render the fresh data.
    }
}

// When the saved list for a profile was last refreshed from the server, or null if unknown.
export function getLocalBookmarksSavedAt(profile: string): Date | null {
    try {
        const saved = localStorage.getItem(`bookmarksSavedAt_${profile}`);
        if (!saved) return null;
        const date = new Date(saved);
        return Number.isNaN(date.getTime()) ? null : date;
    } catch {
        return null;
    }
}

// True when any saved bookmark list exists, so the gate can show the saved copy
// instead of a blank screen while the server can't be reached.
export function hasAnySavedBookmarks(): boolean {
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key === 'bookmarks' || key?.startsWith('bookmarks_')) return true;
        }
    } catch {
        // Treat unreadable storage as "nothing saved".
    }
    return false;
}

// True when no cached bookmarks exist for the profile (nor under the legacy key),
// used to decide whether the app should show a loading state on first paint.
export function hasNoCachedBookmarks(profile: string): boolean {
    return !localStorage.getItem(`bookmarks_${profile}`) && !localStorage.getItem('bookmarks');
}

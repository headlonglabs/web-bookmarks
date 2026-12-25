import { isIOSDevice } from './modalFocus';

export type OpenMultipleMode = 'cards' | 'tabs';
export type OpenMultipleSource = 'app' | 'userscript';

export interface OpenMultiplePreference {
    mode: OpenMultipleMode;
    updatedAt: number;
    version: 1;
    source: OpenMultipleSource;
}

export const OPEN_MULTIPLE_PREFERENCE_KEY = 'webBookmarks.openMultiplePreference';
export const OPEN_MULTIPLE_SYNC_MESSAGE = 'webbookmarks-open-multiple-sync';

const TRUSTED_ORIGINS = new Set([
    'https://web-bookmarks.headlonglabs.com',
    'http://192.168.2.14:8792',
    'https://jimbrownhome1.tail8ad282.ts.net:8792',
    'https://headlonglabs-vps.tail8ad282.ts.net:8792',
]);

export function isTrustedOpenMultipleOrigin(origin: string): boolean {
    return TRUSTED_ORIGINS.has(origin);
}

export function defaultOpenMultipleMode(): OpenMultipleMode {
    return isIOSDevice() ? 'cards' : 'tabs';
}

export function parseOpenMultiplePreference(value: unknown): OpenMultiplePreference | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (
        (record.mode !== 'cards' && record.mode !== 'tabs') ||
        !Number.isSafeInteger(record.updatedAt) ||
        Number(record.updatedAt) <= 0 ||
        record.version !== 1 ||
        (record.source !== 'app' && record.source !== 'userscript')
    ) {
        return null;
    }

    return {
        mode: record.mode,
        updatedAt: Number(record.updatedAt),
        version: 1,
        source: record.source,
    };
}

export function parseStoredOpenMultiplePreference(
    value: string | null,
): OpenMultiplePreference | null {
    if (!value) return null;
    try {
        return parseOpenMultiplePreference(JSON.parse(value) as unknown);
    } catch (error) {
        console.error('[WebBookmarks] Invalid stored open-multiple preference:', error);
        return null;
    }
}

export function compareOpenMultiplePreferences(
    left: OpenMultiplePreference | null,
    right: OpenMultiplePreference | null,
): number {
    if (!left && !right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    if (left.updatedAt !== right.updatedAt) return left.updatedAt - right.updatedAt;
    if (left.version !== right.version) return left.version - right.version;
    return left.source.localeCompare(right.source) || left.mode.localeCompare(right.mode);
}

export function readOpenMultiplePreference(): OpenMultiplePreference | null {
    try {
        return parseStoredOpenMultiplePreference(
            localStorage.getItem(OPEN_MULTIPLE_PREFERENCE_KEY),
        );
    } catch (error) {
        console.error('[WebBookmarks] Could not read the open-multiple preference:', error);
        return null;
    }
}

export function readOpenMultipleMode(): OpenMultipleMode {
    return readOpenMultiplePreference()?.mode ?? defaultOpenMultipleMode();
}

export function createOpenMultiplePreference(
    mode: OpenMultipleMode,
    previous: OpenMultiplePreference | null,
): OpenMultiplePreference {
    return {
        mode,
        updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1),
        version: 1,
        source: 'app',
    };
}

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    compareOpenMultiplePreferences,
    defaultOpenMultipleMode,
    isTrustedOpenMultipleOrigin,
    parseOpenMultiplePreference,
    type OpenMultiplePreference,
} from './openMultiplePreference';

afterEach(() => vi.unstubAllGlobals());

const appRecord: OpenMultiplePreference = {
    mode: 'cards',
    updatedAt: 1_730_000_000_000,
    version: 1,
    source: 'app',
};

describe('open-multiple preference', () => {
    it('validates persisted records and rejects malformed values', () => {
        expect(parseOpenMultiplePreference(appRecord)).toEqual(appRecord);
        expect(parseOpenMultiplePreference({ ...appRecord, mode: 'windows' })).toBeNull();
        expect(parseOpenMultiplePreference({ ...appRecord, updatedAt: Infinity })).toBeNull();
        expect(parseOpenMultiplePreference({ ...appRecord, source: 'unknown' })).toBeNull();
    });

    it('converges by timestamp, then stable source and mode ordering', () => {
        const newer = { ...appRecord, updatedAt: appRecord.updatedAt + 1, mode: 'tabs' as const };
        expect(compareOpenMultiplePreferences(newer, appRecord)).toBeGreaterThan(0);
        expect(
            compareOpenMultiplePreferences({ ...appRecord, source: 'userscript' }, appRecord),
        ).toBeGreaterThan(0);
        expect(compareOpenMultiplePreferences(null, appRecord)).toBeLessThan(0);
    });

    it('defaults to Cards on iPhone/iPad-like devices and Tabs on desktop', () => {
        vi.stubGlobal('navigator', {
            userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)',
            platform: 'iPad',
            maxTouchPoints: 5,
        });
        expect(defaultOpenMultipleMode()).toBe('cards');

        vi.stubGlobal('navigator', {
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0',
            platform: 'Win32',
            maxTouchPoints: 0,
        });
        expect(defaultOpenMultipleMode()).toBe('tabs');
    });

    it('trusts only the configured app origins', () => {
        expect(isTrustedOpenMultipleOrigin('https://web-bookmarks.headlonglabs.com')).toBe(true);
        expect(isTrustedOpenMultipleOrigin('http://192.168.2.14:8792')).toBe(true);
        expect(isTrustedOpenMultipleOrigin('https://jimbrownhome1.tail8ad282.ts.net:8792')).toBe(
            true,
        );
        expect(isTrustedOpenMultipleOrigin('https://headlonglabs-vps.tail8ad282.ts.net:8792')).toBe(
            true,
        );
        expect(isTrustedOpenMultipleOrigin('https://jimbrownhome1.tail8ad282.ts.net:8793')).toBe(
            false,
        );
        expect(isTrustedOpenMultipleOrigin('https://evil.example')).toBe(false);
        expect(
            isTrustedOpenMultipleOrigin('https://web-bookmarks.headlonglabs.com.evil.example'),
        ).toBe(false);
    });
});

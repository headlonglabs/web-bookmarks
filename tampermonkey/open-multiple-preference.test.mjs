import test from 'node:test';
import assert from 'node:assert/strict';
import {
    nextOpenMultiplePreferenceTimestamp,
    reconcileOpenMultiplePreferences,
} from './src/openMultiplePreference.js';

const appCards = {
    mode: 'cards',
    updatedAt: 10,
    version: 1,
    source: 'app',
};
const scriptTabs = {
    mode: 'tabs',
    updatedAt: 11,
    version: 1,
    source: 'userscript',
};

test('reconciles an app-origin update into GM storage', () => {
    const olderGM = { ...appCards, updatedAt: 9, source: 'userscript' };
    assert.deepEqual(reconcileOpenMultiplePreferences(appCards, olderGM, appCards), {
        record: appCards,
        writeApp: false,
        writeGM: true,
    });
});

test('reconciles a newer GM record into app localStorage', () => {
    assert.deepEqual(reconcileOpenMultiplePreferences(null, scriptTabs), {
        record: scriptTabs,
        writeApp: true,
        writeGM: false,
    });
});

test('converges differing existing records to the newest explicit choice', () => {
    assert.deepEqual(reconcileOpenMultiplePreferences(appCards, scriptTabs), {
        record: scriptTabs,
        writeApp: true,
        writeGM: false,
    });
});

test('includes late and cross-tab records when choosing the winner', () => {
    assert.deepEqual(reconcileOpenMultiplePreferences(appCards, scriptTabs, {
        ...appCards,
        updatedAt: 12,
    }), {
        record: { ...appCards, updatedAt: 12 },
        writeApp: true,
        writeGM: true,
    });
});

test('resolves equal-time races deterministically and leaves empty defaults unpersisted', () => {
    const tie = { ...appCards, source: 'userscript', mode: 'tabs' };
    const first = reconcileOpenMultiplePreferences(appCards, tie);
    const second = reconcileOpenMultiplePreferences(tie, appCards);
    assert.deepEqual(first.record, tie);
    assert.deepEqual(second.record, tie);
    assert.equal(first.writeApp, true);
    assert.equal(second.writeGM, true);
    assert.deepEqual(reconcileOpenMultiplePreferences(null, null), {
        record: null,
        writeApp: false,
        writeGM: false,
    });
});

test('menu choices always advance beyond the newest stored timestamp', () => {
    assert.equal(nextOpenMultiplePreferenceTimestamp(10, appCards), 11);
    assert.equal(nextOpenMultiplePreferenceTimestamp(12, appCards), 12);
});

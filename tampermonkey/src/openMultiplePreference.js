export function compareOpenMultiplePreference(left, right) {
    if (!left && !right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    if (left.updatedAt !== right.updatedAt) return left.updatedAt - right.updatedAt;
    if ((left.version ?? 1) !== (right.version ?? 1)) {
        return (left.version ?? 1) - (right.version ?? 1);
    }
    return left.source.localeCompare(right.source) || left.mode.localeCompare(right.mode);
}

export function reconcileOpenMultiplePreferences(appRecord, gmRecord, incomingRecord = null) {
    const records = [appRecord, gmRecord, incomingRecord].filter(Boolean);
    const record = records.reduce(
        (latest, candidate) =>
            compareOpenMultiplePreference(candidate, latest) > 0 ? candidate : latest,
        null,
    );

    return {
        record,
        writeApp: !!record && compareOpenMultiplePreference(record, appRecord) > 0,
        writeGM: !!record && compareOpenMultiplePreference(record, gmRecord) > 0,
    };
}

export function nextOpenMultiplePreferenceTimestamp(now, previousRecord) {
    const clock = Number.isSafeInteger(now) && now > 0 ? now : Date.now();
    return Math.max(clock, (previousRecord?.updatedAt ?? 0) + 1);
}

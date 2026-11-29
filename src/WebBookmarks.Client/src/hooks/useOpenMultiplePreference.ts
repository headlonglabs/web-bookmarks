import { useCallback, useEffect, useRef, useState } from 'react';
import {
    compareOpenMultiplePreferences,
    createOpenMultiplePreference,
    defaultOpenMultipleMode,
    isTrustedOpenMultipleOrigin,
    OPEN_MULTIPLE_PREFERENCE_KEY,
    OPEN_MULTIPLE_SYNC_MESSAGE,
    parseOpenMultiplePreference,
    parseStoredOpenMultiplePreference,
    readOpenMultiplePreference,
    type OpenMultipleMode,
    type OpenMultiplePreference,
} from '../lib/openMultiplePreference';

function storePreference(record: OpenMultiplePreference): boolean {
    try {
        localStorage.setItem(OPEN_MULTIPLE_PREFERENCE_KEY, JSON.stringify(record));
        return true;
    } catch (error) {
        console.error('[WebBookmarks] Could not save the open-multiple preference:', error);
        return false;
    }
}

export function useOpenMultiplePreference(): {
    mode: OpenMultipleMode;
    setMode: (mode: OpenMultipleMode) => void;
} {
    const [mode, setModeState] = useState<OpenMultipleMode>(
        () => readOpenMultiplePreference()?.mode ?? defaultOpenMultipleMode(),
    );
    const storedRecordRef = useRef<OpenMultiplePreference | null>(readOpenMultiplePreference());

    const setMode = useCallback((nextMode: OpenMultipleMode) => {
        const record = createOpenMultiplePreference(nextMode, storedRecordRef.current);
        if (!storePreference(record)) return;
        storedRecordRef.current = record;
        setModeState(nextMode);

        if (isTrustedOpenMultipleOrigin(window.location.origin)) {
            window.postMessage(
                { type: OPEN_MULTIPLE_SYNC_MESSAGE, record, source: 'app' },
                window.location.origin,
            );
        }
    }, []);

    useEffect(() => {
        let disposed = false;
        let receivedBridgeResponse = false;
        const trustedPage = isTrustedOpenMultipleOrigin(window.location.origin);

        const announceAppRecord = (record: OpenMultiplePreference) => {
            if (!trustedPage) return;
            window.postMessage(
                { type: OPEN_MULTIPLE_SYNC_MESSAGE, record, source: 'app' },
                window.location.origin,
            );
        };

        const acceptRecord = (incoming: OpenMultiplePreference) => {
            const current = readOpenMultiplePreference();
            if (compareOpenMultiplePreferences(incoming, current) > 0) {
                if (!storePreference(incoming)) return;
                storedRecordRef.current = incoming;
                setModeState(incoming.mode);
            } else if (current) {
                storedRecordRef.current = current;
                setModeState(current.mode);
                if (compareOpenMultiplePreferences(current, incoming) > 0) {
                    announceAppRecord(current);
                }
            }
        };

        const handleStorage = (event: StorageEvent) => {
            if (event.key !== OPEN_MULTIPLE_PREFERENCE_KEY) return;
            const incoming = parseStoredOpenMultiplePreference(event.newValue);
            if (incoming) acceptRecord(incoming);
        };

        const handleMessage = (event: MessageEvent<unknown>) => {
            if (
                event.source !== window ||
                !trustedPage ||
                !isTrustedOpenMultipleOrigin(event.origin) ||
                !event.data ||
                typeof event.data !== 'object'
            ) {
                return;
            }
            const message = event.data as Record<string, unknown>;
            if (message.type !== OPEN_MULTIPLE_SYNC_MESSAGE || message.source === 'app') return;

            if (message.request === true && message.source === 'userscript') {
                receivedBridgeResponse = true;
                const current = readOpenMultiplePreference();
                if (current) announceAppRecord(current);
                return;
            }

            if (message.source !== 'userscript') return;
            const incoming = parseOpenMultiplePreference(message.record);
            if (!incoming) return;
            receivedBridgeResponse = true;
            acceptRecord(incoming);
        };

        window.addEventListener('storage', handleStorage);
        window.addEventListener('message', handleMessage);

        if (trustedPage) {
            const requestBridge = () => {
                if (disposed || receivedBridgeResponse) return;
                window.postMessage(
                    { type: OPEN_MULTIPLE_SYNC_MESSAGE, request: true, source: 'app' },
                    window.location.origin,
                );
            };
            requestBridge();
            const bridgeRetry = window.setInterval(requestBridge, 500);
            const stopRetry = window.setTimeout(() => window.clearInterval(bridgeRetry), 5000);
            return () => {
                disposed = true;
                window.clearInterval(bridgeRetry);
                window.clearTimeout(stopRetry);
                window.removeEventListener('storage', handleStorage);
                window.removeEventListener('message', handleMessage);
            };
        }

        return () => {
            disposed = true;
            window.removeEventListener('storage', handleStorage);
            window.removeEventListener('message', handleMessage);
        };
    }, []);

    return { mode, setMode };
}

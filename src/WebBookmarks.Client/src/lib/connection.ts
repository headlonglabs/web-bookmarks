import { useSyncExternalStore } from 'react';

// Whether the bookmark server answered. Lives outside React so api.ts can report
// into it; components read it through useConnectionStatus().
export type ConnectionStatus = 'online' | 'offline' | 'signed-out';

let status: ConnectionStatus =
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online';
const listeners = new Set<() => void>();

function setStatus(next: ConnectionStatus) {
    if (next === status) return;
    status = next;
    listeners.forEach((listener) => listener());
}

export function getConnectionStatus(): ConnectionStatus {
    return status;
}

export function reportOnline(): void {
    setStatus('online');
}

export function reportOffline(): void {
    setStatus('offline');
}

// Cloudflare Access sent the request to its login page. Offline and signed-out
// need different messages, so they are kept apart.
export function reportSignedOut(): void {
    setStatus('signed-out');
}

if (typeof window !== 'undefined') {
    window.addEventListener('offline', reportOffline);
    window.addEventListener('online', () => {
        // Only leave "offline". A signed-out state needs a sign-in, not a reconnect.
        if (status === 'offline') setStatus('online');
    });
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function useConnectionStatus(): ConnectionStatus {
    return useSyncExternalStore(subscribe, getConnectionStatus);
}

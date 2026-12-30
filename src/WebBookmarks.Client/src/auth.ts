const STORAGE_KEY = 'webbookmarks_api_key';

export function getApiKey(): string | null {
    return localStorage.getItem(STORAGE_KEY);
}

export function setApiKey(key: string): void {
    localStorage.setItem(STORAGE_KEY, key);
}

export function clearApiKey(): void {
    localStorage.removeItem(STORAGE_KEY);
}

// A page load the service worker never answers. When the Access session has ended,
// Cloudflare shows its login first and then returns here. Served by the API (Program.cs).
export const SIGN_IN_PATH = '/api/auth/sign-in';

const SIGN_IN_ATTEMPT_KEY = 'webbookmarks_sign_in_attempt';
const SIGN_IN_ATTEMPT_MS = 2 * 60 * 1000;

// Full page load to the sign-in path, with a marker so the next load can tell a
// sign-in that did not finish. The app never starts this on its own: a person clicks.
export function beginSignIn(): void {
    try {
        sessionStorage.setItem(SIGN_IN_ATTEMPT_KEY, String(Date.now()));
    } catch {
        // Storage can be unavailable (private mode). The link still works.
    }
    window.location.assign(SIGN_IN_PATH);
}

// Reads and clears the marker. True means a sign-in was started moments ago and the
// session is still refused, so the UI should say that instead of offering the same step.
export function takeSignInFailure(): boolean {
    try {
        const started = Number(sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY));
        sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY);
        return started > 0 && Date.now() - started < SIGN_IN_ATTEMPT_MS;
    } catch {
        return false;
    }
}

export function clearSignInAttempt(): void {
    try {
        sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY);
    } catch {
        // Nothing to clear when storage is unavailable.
    }
}

// Auth-failure signal. apiFetch raises this when the API rejects a key (401)
// so the UI can drop back to the login gate in-place, instead of doing a full
// page reload — a reload re-fires the same authenticated calls with the same
// bad key and produces a 401 → reload loop / request storm.
const UNAUTHORIZED_EVENT = 'webbookmarks:unauthorized';

export function notifyUnauthorized(): void {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

export function onUnauthorized(handler: () => void): () => void {
    window.addEventListener(UNAUTHORIZED_EVENT, handler);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handler);
}

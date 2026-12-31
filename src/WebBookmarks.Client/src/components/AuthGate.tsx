import { useState, useEffect, type FormEvent, type ReactNode } from 'react';
import {
    getApiKey,
    setApiKey,
    clearApiKey,
    onUnauthorized,
    beginSignIn,
    takeSignInFailure,
    clearSignInAttempt,
} from '../auth';
import { fetchAuthMode, validateApiKey } from '../api';
import { hasAnySavedBookmarks } from '../lib/bookmarkCache';
import { reportOffline, reportOnline, reportSignedOut } from '../lib/connection';
import { useFirstLoad } from '../hooks/useFirstLoad';
import PageLoading from './PageLoading';

// checking: asking the API. open: load the app. key: API-key prompt.
// signed-out: Cloudflare Access session ended. unreachable: no answer from the server.
type Gate = 'checking' | 'open' | 'key' | 'signed-out' | 'unreachable';

export function AuthGate({ children }: { children: ReactNode }) {
    const [gate, setGate] = useState<Gate>(() => (getApiKey() ? 'open' : 'checking'));
    const [attempt, setAttempt] = useState(0);
    const [signInFailed, setSignInFailed] = useState(false);
    // With a saved list, the app opens read-only while the server can't be checked.
    const [hasSaved] = useState(hasAnySavedBookmarks);
    const [value, setValue] = useState('');
    const [error, setError] = useState('');
    const [checking, setChecking] = useState(false);
    useFirstLoad(false, gate === 'key' || gate === 'signed-out' || gate === 'unreachable');

    useEffect(() => {
        if (getApiKey()) return;
        let active = true;
        void fetchAuthMode().then((mode) => {
            if (!active) return;
            if (mode === 'gateway') {
                clearSignInAttempt();
                reportOnline();
                setGate('open');
            } else if (mode === 'key') {
                setGate('key');
            } else if (mode === 'signed-out') {
                reportSignedOut();
                setSignInFailed(takeSignInFailure());
                setGate('signed-out');
            } else {
                reportOffline();
                setGate('unreachable');
            }
        });
        return () => {
            active = false;
        };
    }, [attempt]);

    useEffect(() => {
        if (gate !== 'unreachable') return;
        const again = () => {
            if (!document.hidden) setAttempt((n) => n + 1);
        };
        const timer = setInterval(again, 20_000);
        window.addEventListener('online', again);
        return () => {
            clearInterval(timer);
            window.removeEventListener('online', again);
        };
    }, [gate]);

    // When any API call is rejected (401), drop back to the login gate in-place.
    // This catches a stale/rotated key that looked valid at mount (a key was
    // present, so we optimistically rendered the app) but the server rejected.
    useEffect(
        () =>
            onUnauthorized(() => {
                clearApiKey();
                setError('Your access key is no longer valid. Please re-enter it.');
                setGate('key');
            }),
        [],
    );

    function retry() {
        setGate('checking');
        setAttempt((n) => n + 1);
    }

    if (gate === 'open' || (hasSaved && gate !== 'key')) return <>{children}</>;
    if (gate === 'checking') return <PageLoading />;

    async function handleSubmit(e: FormEvent) {
        e.preventDefault();
        const key = value.trim();
        if (!key) return;
        setChecking(true);
        setError('');
        try {
            const ok = await validateApiKey(key);
            if (ok) {
                setApiKey(key);
                setGate('open');
            } else {
                setError('Invalid key. Please try again.');
            }
        } catch {
            // A network/timeout/server error is NOT an invalid key — keep the user
            // on the gate with a distinct message instead of rejecting the key.
            setError('Could not reach the server. Check your connection and try again.');
        } finally {
            setChecking(false);
        }
    }

    const messageStyle = {
        backgroundColor: '#0f172a',
        padding: '2rem',
        borderRadius: '12px',
        border: '1px solid #1e293b',
        width: 'min(360px, 90vw)',
        display: 'flex',
        flexDirection: 'column' as const,
        gap: '1rem',
    };
    const buttonStyle = {
        padding: '0.6rem',
        backgroundColor: '#1e3a5f',
        color: '#fff',
        border: 'none',
        borderRadius: '8px',
        cursor: 'pointer',
    };
    const pageStyle = {
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#020617',
        color: '#b2bac2',
        fontFamily: "'Roboto Flex', system-ui, sans-serif",
    };

    if (gate === 'signed-out') {
        return (
            <div style={pageStyle}>
                <div style={messageStyle} role="alert">
                    <h1 style={{ fontSize: '1.25rem', margin: 0, color: '#fff' }}>Web Bookmarks</h1>
                    <div style={{ fontSize: '0.875rem' }}>
                        {signInFailed
                            ? "Sign-in didn't finish. Try again, or check that you still have access."
                            : 'Your sign-in has expired.'}
                    </div>
                    <button type="button" onClick={beginSignIn} style={buttonStyle}>
                        Sign in again
                    </button>
                </div>
            </div>
        );
    }

    if (gate === 'unreachable') {
        return (
            <div style={pageStyle}>
                <div style={messageStyle} role="alert">
                    <h1 style={{ fontSize: '1.25rem', margin: 0, color: '#fff' }}>Web Bookmarks</h1>
                    <div style={{ color: '#f87171', fontSize: '0.875rem' }}>
                        {navigator.onLine === false ? "You're offline." : "Can't reach the server."}{' '}
                        Bookmarks load when the connection returns.
                    </div>
                    <button type="button" onClick={retry} style={buttonStyle}>
                        Retry
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div
            style={{
                minHeight: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#020617',
                color: '#b2bac2',
                fontFamily: "'Roboto Flex', system-ui, sans-serif",
            }}
        >
            <form
                onSubmit={handleSubmit}
                style={{
                    backgroundColor: '#0f172a',
                    padding: '2rem',
                    borderRadius: '12px',
                    border: '1px solid #1e293b',
                    width: 'min(360px, 90vw)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1rem',
                }}
            >
                <h1 style={{ fontSize: '1.25rem', margin: 0, color: '#fff' }}>Web Bookmarks</h1>
                <label style={{ fontSize: '0.875rem' }}>
                    Enter your access key
                    <input
                        type="password"
                        autoFocus
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        style={{
                            marginTop: '0.5rem',
                            width: '100%',
                            padding: '0.6rem 0.75rem',
                            backgroundColor: '#020617',
                            color: '#fff',
                            border: '1px solid #334155',
                            borderRadius: '8px',
                            boxSizing: 'border-box',
                        }}
                    />
                </label>
                {error && <div style={{ color: '#f87171', fontSize: '0.8125rem' }}>{error}</div>}
                <button
                    type="submit"
                    disabled={checking}
                    style={{
                        padding: '0.6rem',
                        backgroundColor: '#1e3a5f',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '8px',
                        cursor: checking ? 'default' : 'pointer',
                        opacity: checking ? 0.7 : 1,
                    }}
                >
                    {checking ? 'Checking…' : 'Unlock'}
                </button>
            </form>
        </div>
    );
}

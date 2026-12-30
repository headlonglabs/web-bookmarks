import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import CardsPage from './components/CardsPage';
import { AuthGate } from './components/AuthGate';
import Tooltip from './components/Tooltip';
import { trackSiteIcon } from './siteIcon';
import './App.css';
import './first-load.css';

trackSiteIcon();

// Offline reading needs the worker. Dev builds skip it so Vite's hot reload is never cached.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
            console.warn('[offline] The service worker could not be registered.', error);
        });
    });
}

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <AuthGate>
            {window.location.pathname === '/cards' ? <CardsPage /> : <App />}
            <Tooltip />
        </AuthGate>
    </StrictMode>,
);

import type { OpenMultipleMode } from '../lib/openMultiplePreference';

interface Props {
    mode: OpenMultipleMode;
}

export default function OpenMultipleIndicator({ mode }: Props) {
    const label = mode === 'tabs' ? 'Browser tabs' : 'Cards page';

    return (
        <span
            className="open-multiple-indicator"
            role="status"
            aria-label={`Multiple bookmarks open in ${label}`}
        >
            <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
            >
                {mode === 'tabs' ? (
                    <>
                        <rect x="3" y="4" width="18" height="15" rx="2" />
                        <path d="M3 8h18" />
                        <path d="M7 6h.01M10 6h.01" />
                    </>
                ) : (
                    <>
                        <rect x="3" y="3" width="8" height="8" rx="1.5" />
                        <rect x="13" y="3" width="8" height="8" rx="1.5" />
                        <rect x="3" y="13" width="8" height="8" rx="1.5" />
                        <rect x="13" y="13" width="8" height="8" rx="1.5" />
                    </>
                )}
            </svg>
            <span>{label}</span>
        </span>
    );
}

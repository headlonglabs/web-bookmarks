import type { RefObject } from 'react';
import type { OpenMultipleMode } from '../lib/openMultiplePreference';

type StartupMode = 'none' | 'prompt' | 'palette';

interface Props {
    searchInputRef: RefObject<HTMLInputElement | null>;
    searchFilter: string;
    onSearchChange: (value: string) => void;
    onSearchKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
    onReload: () => void;
    onOpenPalette: () => void;
    optionsRef: RefObject<HTMLDivElement | null>;
    optionsOpen: boolean;
    onToggleOptions: () => void;
    onCloseOptions: () => void;
    openMultipleMode: OpenMultipleMode;
    onOpenMultipleModeChange: (mode: OpenMultipleMode) => void;
    showHidden: boolean;
    onShowHiddenChange: (value: boolean) => void;
    hideHiddenBookmarks: boolean;
    onHideHiddenBookmarksChange: (value: boolean) => void;
    editMode: boolean;
    onEditModeChange: (value: boolean) => void;
    showVisibilityButtons: boolean;
    onShowVisibilityButtonsChange: (value: boolean) => void;
    onImport: () => void;
    onBulkEdit: () => void;
    profiles: string[];
    disabledProfiles: Set<string>;
    onToggleDisabledProfile: (profile: string) => void;
    startupMode: StartupMode;
    onStartupModeChange: (mode: StartupMode) => void;
    onNewBookmark: () => void;
    // Offline or signed out: the controls that change bookmarks are disabled.
    readOnly?: boolean;
}

// Search bar + command-palette button + options dropdown (view toggles, import/bulk
// actions, per-profile enable) + startup-mode radios + new/clear buttons.
export default function Toolbar({
    searchInputRef,
    searchFilter,
    onSearchChange,
    onSearchKeyDown,
    onReload,
    onOpenPalette,
    optionsRef,
    optionsOpen,
    onToggleOptions,
    onCloseOptions,
    openMultipleMode,
    onOpenMultipleModeChange,
    showHidden,
    onShowHiddenChange,
    hideHiddenBookmarks,
    onHideHiddenBookmarksChange,
    editMode,
    onEditModeChange,
    showVisibilityButtons,
    onShowVisibilityButtonsChange,
    onImport,
    onBulkEdit,
    profiles,
    disabledProfiles,
    onToggleDisabledProfile,
    startupMode,
    onStartupModeChange,
    onNewBookmark,
    readOnly = false,
}: Props) {
    return (
        <div className="input-group input-group-sm mb-3">
            <span className="input-group-text input-label-text" onClick={onReload}>
                Search
            </span>
            <input
                ref={searchInputRef}
                className="form-control"
                placeholder="/ bookmarks · @ groups · * favorites"
                value={searchFilter}
                onChange={(e) => onSearchChange(e.target.value)}
                onKeyDown={onSearchKeyDown}
            />
            <button
                className="btn-palette input-group-text"
                onClick={onOpenPalette}
                aria-label="Command Palette"
                data-tip="Command Palette (Ctrl+Alt+/)"
            >
                <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                >
                    <circle cx="10.5" cy="10.5" r="7" />
                    <line x1="15.5" y1="15.5" x2="22" y2="22" />
                </svg>
            </button>
            <div className="dropdown-options-wrap" ref={optionsRef}>
                <button
                    className="btn-options input-group-text"
                    onClick={onToggleOptions}
                    aria-label="Options"
                    data-tip="Options"
                >
                    <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                        <circle cx="12" cy="12" r="3" />
                    </svg>
                </button>
                {optionsOpen && (
                    <div className="dropdown-options-menu">
                        <div className="dropdown-options-heading">View</div>
                        <label className="dropdown-options-item">
                            <input
                                type="checkbox"
                                className="form-check-input mt-0 me-1"
                                checked={showHidden}
                                onChange={(e) => onShowHiddenChange(e.target.checked)}
                            />
                            Hidden
                        </label>
                        <label className="dropdown-options-item">
                            <input
                                type="checkbox"
                                className="form-check-input mt-0 me-1"
                                checked={hideHiddenBookmarks}
                                onChange={(e) => onHideHiddenBookmarksChange(e.target.checked)}
                            />
                            Filter hidden
                        </label>
                        <label className="dropdown-options-item">
                            <input
                                type="checkbox"
                                className="form-check-input mt-0 me-1"
                                checked={editMode}
                                disabled={readOnly}
                                onChange={(e) => onEditModeChange(e.target.checked)}
                            />
                            Edit
                        </label>
                        <label className="dropdown-options-item">
                            <input
                                type="checkbox"
                                className="form-check-input mt-0 me-1"
                                checked={showVisibilityButtons}
                                onChange={(e) => onShowVisibilityButtonsChange(e.target.checked)}
                            />
                            Visibility
                        </label>
                        <div className="dropdown-options-divider" />
                        <div className="dropdown-options-heading">Open multiple bookmarks</div>
                        <label className="dropdown-options-item">
                            <input
                                type="radio"
                                className="form-check-input mt-0 me-1"
                                name="openMultipleMode"
                                checked={openMultipleMode === 'tabs'}
                                onChange={() => onOpenMultipleModeChange('tabs')}
                            />
                            Browser tabs
                        </label>
                        <label className="dropdown-options-item">
                            <input
                                type="radio"
                                className="form-check-input mt-0 me-1"
                                name="openMultipleMode"
                                checked={openMultipleMode === 'cards'}
                                onChange={() => onOpenMultipleModeChange('cards')}
                            />
                            Cards page
                        </label>
                        <div className="dropdown-options-divider" />
                        <div className="dropdown-options-heading">Actions</div>
                        <button
                            className="dropdown-options-item dropdown-options-btn"
                            disabled={readOnly}
                            onClick={() => {
                                onImport();
                                onCloseOptions();
                            }}
                        >
                            <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                <polyline points="17 8 12 3 7 8" />
                                <line x1="12" y1="3" x2="12" y2="15" />
                            </svg>
                            Import
                        </button>
                        <button
                            className="dropdown-options-item dropdown-options-btn"
                            disabled={readOnly}
                            onClick={() => {
                                onBulkEdit();
                                onCloseOptions();
                            }}
                        >
                            <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                            </svg>
                            Bulk Edit
                        </button>
                        {profiles.filter((p) => p !== 'all').length > 1 && (
                            <>
                                <div className="dropdown-options-divider" />
                                <div className="dropdown-options-heading">Profiles</div>
                                {profiles
                                    .filter((p) => p !== 'all')
                                    .map((p) => (
                                        <label key={p} className="dropdown-options-item">
                                            <input
                                                type="checkbox"
                                                className="form-check-input mt-0 me-1"
                                                checked={!disabledProfiles.has(p)}
                                                onChange={() => onToggleDisabledProfile(p)}
                                            />
                                            {p}
                                        </label>
                                    ))}
                            </>
                        )}
                    </div>
                )}
            </div>
            <span className="input-group-text startup-mode-group">
                <label className="startup-mode-option">
                    <input
                        type="radio"
                        className="form-check-input mt-0 me-1"
                        name="startupMode"
                        checked={startupMode === 'prompt'}
                        onChange={() => onStartupModeChange('prompt')}
                    />
                    Prompt
                </label>
                <label className="startup-mode-option">
                    <input
                        type="radio"
                        className="form-check-input mt-0 me-1"
                        name="startupMode"
                        checked={startupMode === 'palette'}
                        onChange={() => onStartupModeChange('palette')}
                    />
                    Palette
                </label>
                <label className="startup-mode-option">
                    <input
                        type="radio"
                        className="form-check-input mt-0 me-1"
                        name="startupMode"
                        checked={startupMode === 'none'}
                        onChange={() => onStartupModeChange('none')}
                    />
                    None
                </label>
            </span>
            <button
                className="btn-new-bookmark input-group-text"
                disabled={readOnly}
                onClick={onNewBookmark}
                aria-label="New Bookmark"
                data-tip="New Bookmark"
            >
                +
            </button>
            <button
                className={`btn-clear input-group-text${searchFilter ? '' : ' btn-clear-inactive'}`}
                onClick={() => searchFilter && onSearchChange('')}
                aria-label="Clear"
                tabIndex={searchFilter ? 0 : -1}
            >
                ×
            </button>
        </div>
    );
}

// Shared, host-agnostic command palette core. Consumed by the React client and
// (via the userscript build) the Tampermonkey userscript. No React/DOM/host deps.
export type { Bookmark, BookmarkGroup, PaletteEntry, MruEntry } from './types';
export type { NumberSelection } from './numbers';
export { wildcardMatch } from './match';
export { resolveBookmarkUrl, sanitizeUrl } from './url';
export { resolveShortcutTargets } from './shortcut';
export { buildCardsUrl, parseCardsSelection } from './cards';
export { parseNumberSelection, detectNumberSelection, assignBookmarkNumbers } from './numbers';
export { filterEntries } from './filter';
export { buildPaletteEntries } from './entries';
export { applyMru, applyMruMany, MRU_LIMIT, MRU_MAX_ENTRIES } from './mru';

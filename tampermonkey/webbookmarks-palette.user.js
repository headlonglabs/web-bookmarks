// ==UserScript==
// @name         WebBookmarks Command Palette
// @namespace    https://web-bookmarks.jimlertech.com
// @version      4.9.54
// @description  Press Ctrl+Alt+/ on any page to open the WebBookmarks command palette
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_openInTab
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @connect      web-bookmarks.jimlertech.com
// @connect      yellow-field-eef5.cloudflareaccess.com
// @run-at       document-start
// @updateURL    https://github.com/jimlertech/web-bookmarks/releases/latest/download/webbookmarks-palette.user.js
// @downloadURL  https://github.com/jimlertech/web-bookmarks/releases/latest/download/webbookmarks-palette.user.js
// ==/UserScript==

(() => {
  // ../src/WebBookmarks.Client/src/palette-core/match.ts
  function wildcardMatchLower(lowerText, lowerPattern) {
    if (!lowerPattern.includes("*")) {
      return lowerText.includes(lowerPattern);
    }
    const parts = lowerPattern.split("*");
    let pos = 0;
    for (const part of parts) {
      if (!part) continue;
      const idx = lowerText.indexOf(part, pos);
      if (idx === -1) return false;
      pos = idx + part.length;
    }
    return true;
  }

  // ../src/WebBookmarks.Client/src/palette-core/url.ts
  function resolveBookmarkUrl(bookmark, query) {
    if (!bookmark.urls) return bookmark.url;
    const parts = query.trim().split(/\s+/);
    if (parts.length < 2) return bookmark.url;
    const firstWord = parts[0].toLowerCase();
    const alias = (bookmark.shortcut || "").trim().toLowerCase();
    if (alias && firstWord === alias || bookmark.name.toLowerCase().startsWith(firstWord)) {
      return bookmark.urls.replace("{q}", encodeURIComponent(parts.slice(1).join(" ")));
    }
    return bookmark.url;
  }
  var UNSAFE_SCHEME = /^\s*(javascript|data|vbscript):/i;
  function sanitizeUrl(url) {
    const value = url ?? "";
    const stripped = value.replace(/[\u0000-\u001F\u007F]/g, "");
    return UNSAFE_SCHEME.test(stripped) ? "about:blank" : value;
  }

  // ../src/WebBookmarks.Client/src/palette-core/numbers.ts
  function parseNumberSelection(input) {
    const ranges = [];
    const parts = input.split(",").map((s) => s.trim());
    for (const part of parts) {
      if (!part) continue;
      const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (rangeMatch) {
        const lo = parseInt(rangeMatch[1], 10);
        const hi = parseInt(rangeMatch[2], 10);
        if (isNaN(lo) || isNaN(hi)) return null;
        ranges.push([Math.min(lo, hi), Math.max(lo, hi)]);
      } else if (/^\d+$/.test(part)) {
        const value = parseInt(part, 10);
        ranges.push([value, value]);
      } else {
        return null;
      }
    }
    return ranges.length > 0 ? { has: (index) => ranges.some(([lo, hi]) => index >= lo && index <= hi) } : null;
  }
  function detectNumberSelection(query) {
    const match = query.match(/^(.*?)\s+([\d,\s-]+)$/);
    if (match) {
      return { searchPart: match[1], numberSelection: parseNumberSelection(match[2]) };
    }
    return { searchPart: query, numberSelection: null };
  }
  function assignBookmarkNumbers(displayList) {
    const map = /* @__PURE__ */ new Map();
    let seq = 1;
    for (let i = 0; i < displayList.length; i++) {
      if (displayList[i].kind === "bookmark") {
        map.set(i, seq++);
      }
    }
    return map;
  }

  // ../src/WebBookmarks.Client/src/palette-core/filter.ts
  function googleSearchEntry(payload, secondary) {
    return {
      kind: "action",
      label: `Search Google: ${payload}`,
      secondary,
      alias: "",
      action: "google-search",
      actionPayload: payload
    };
  }
  var lowerFieldsCache = /* @__PURE__ */ new WeakMap();
  function lowerFields(e) {
    let f = lowerFieldsCache.get(e);
    if (!f) {
      f = { label: e.label.toLowerCase(), secondary: e.secondary.toLowerCase(), alias: e.alias.toLowerCase() };
      lowerFieldsCache.set(e, f);
    }
    return f;
  }
  function matchLabelSecondary(e, lowerNeedle) {
    const f = lowerFields(e);
    return wildcardMatchLower(f.label, lowerNeedle) || wildcardMatchLower(f.secondary, lowerNeedle);
  }
  function matchLabelSecondaryAlias(e, lowerNeedle) {
    const f = lowerFields(e);
    return wildcardMatchLower(f.label, lowerNeedle) || wildcardMatchLower(f.secondary, lowerNeedle) || wildcardMatchLower(f.alias, lowerNeedle);
  }
  function filterEntries(allEntries, searchPart) {
    const q = searchPart.trim();
    if (!q) return allEntries;
    if (q.startsWith("?")) {
      const sub = q.slice(1).trim();
      if (!sub) return allEntries.filter((e) => !e.isRecent);
      return [googleSearchEntry(sub, "Google")];
    }
    if (q === ">") return allEntries.filter((e) => !e.isRecent && e.kind === "action");
    if (q === "/") return allEntries.filter((e) => !e.isRecent && e.kind === "bookmark");
    if (q === "@") return allEntries.filter((e) => !e.isRecent && e.kind === "group");
    if (q === "*")
      return allEntries.filter((e) => !e.isRecent && e.kind === "bookmark" && e.bookmark?.isFavorite).sort((a, b) => a.label.localeCompare(b.label));
    let result;
    if (q.startsWith(">")) {
      const sub = q.slice(1).trim().toLowerCase();
      result = allEntries.filter((e) => !e.isRecent && e.kind === "action" && matchLabelSecondary(e, sub));
    } else if (q.startsWith("/")) {
      const sub = q.slice(1).trim().toLowerCase();
      result = allEntries.filter((e) => !e.isRecent && e.kind === "bookmark" && matchLabelSecondaryAlias(e, sub));
    } else if (q.startsWith("@")) {
      const sub = q.slice(1).trim().toLowerCase();
      result = allEntries.filter((e) => !e.isRecent && e.kind === "group" && matchLabelSecondary(e, sub));
    } else if (q.startsWith("*")) {
      const sub = q.slice(1).trim().toLowerCase();
      result = allEntries.filter(
        (e) => !e.isRecent && e.kind === "bookmark" && e.bookmark?.isFavorite && matchLabelSecondaryAlias(e, sub)
      ).sort((a, b) => a.label.localeCompare(b.label));
    } else {
      const lq = q.toLowerCase();
      const favorites = [];
      const nonFavorites = [];
      const seen = /* @__PURE__ */ new Set();
      const push = (e) => {
        seen.add(e);
        if (e.kind === "bookmark" && e.bookmark?.isFavorite) favorites.push(e);
        else nonFavorites.push(e);
      };
      for (const e of allEntries) {
        if (e.isRecent) continue;
        if (matchLabelSecondaryAlias(e, lq)) push(e);
      }
      if (q.includes(" ")) {
        const shortcutPart = q.split(/\s+/)[0].toLowerCase();
        for (const e of allEntries) {
          if (e.isRecent || e.kind !== "bookmark" || !e.bookmark?.urls || seen.has(e)) continue;
          const f = lowerFields(e);
          if (f.alias === shortcutPart || f.label.startsWith(shortcutPart)) push(e);
        }
      }
      result = [...favorites, ...nonFavorites];
    }
    if (result.length === 0) {
      result = [googleSearchEntry(q, "No bookmark matches — search the web")];
    }
    return result;
  }

  // ../src/WebBookmarks.Client/src/palette-core/mru.ts
  var MRU_LIMIT = 5;
  var MRU_MAX_ENTRIES = 50;
  function applyMru(list, id, now) {
    if (!id) return [...list];
    const next = list.map((e) => ({ ...e }));
    const idx = next.findIndex((e) => e.id === id);
    if (idx >= 0) {
      next[idx].count += 1;
      next[idx].ts = now;
    } else {
      next.push({ id, count: 1, ts: now });
    }
    next.sort((a, b) => b.ts - a.ts || b.count - a.count);
    if (next.length > MRU_MAX_ENTRIES) next.length = MRU_MAX_ENTRIES;
    return next;
  }
  function applyMruMany(list, ids, now) {
    const next = list.map((e) => ({ ...e }));
    const byId = new Map(next.map((e) => [e.id, e]));
    for (const id of ids) {
      if (!id) continue;
      const existing = byId.get(id);
      if (existing) {
        existing.count += 1;
        existing.ts = now;
      } else {
        const entry = { id, count: 1, ts: now };
        next.push(entry);
        byId.set(id, entry);
      }
    }
    next.sort((a, b) => b.ts - a.ts || b.count - a.count);
    if (next.length > MRU_MAX_ENTRIES) next.length = MRU_MAX_ENTRIES;
    return next;
  }

  // ../src/WebBookmarks.Client/src/palette-core/entries.ts
  function buildPaletteEntries(groups, mru, actions) {
    const entries = [];
    const bmById = /* @__PURE__ */ new Map();
    for (const g of groups) for (const b of g.items) bmById.set(b.id, b);
    let added = 0;
    for (const m of mru) {
      const b = bmById.get(m.id);
      if (!b) continue;
      entries.push({
        kind: "bookmark",
        label: b.name,
        secondary: b.bookmarkGroup,
        alias: b.shortcut,
        bookmark: b,
        isRecent: true
      });
      if (++added >= MRU_LIMIT) break;
    }
    for (const g of groups) {
      entries.push({
        kind: "group",
        label: g.name,
        secondary: `${g.items.length} bookmark${g.items.length !== 1 ? "s" : ""}`,
        alias: "",
        group: g
      });
    }
    for (const g of groups) {
      for (const b of g.items) {
        entries.push({
          kind: "bookmark",
          label: b.name,
          secondary: b.bookmarkGroup,
          alias: b.shortcut,
          bookmark: b
        });
      }
    }
    for (const a of actions) entries.push(a);
    return entries;
  }

  // ../src/WebBookmarks.Client/src/utils.ts
  var HTML_ESCAPES = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  };
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
  }
  function renderSafariOpenUrlsPage(selfUrl, items) {
    const safeSelfUrl = escapeHtml(sanitizeUrl(selfUrl));
    const cards = items.map((item) => {
      const safeUrl = escapeHtml(sanitizeUrl(item.url));
      const safeName = escapeHtml(item.name);
      return `<a class="card" href="${safeUrl}" target="_blank" rel="noopener noreferrer"><span class="name">${safeName}</span><span class="arrow" aria-hidden="true">&#8599;</span></a>`;
    }).join("");
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Web Bookmarks</title>
<style>:root{color-scheme:dark;--bg:#020617;--surface:#0f172a;--surface-2:#172033;--line:#293548;--text:#f8fafc;--muted:#a8b4c6;--accent:#3b82f6;--accent-text:#93c5fd;}*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display',system-ui,sans-serif}body{display:flex;min-height:100vh}main{width:min(100% - 24px, 920px);margin:0 auto;padding:32px 0 48px}.back{display:inline-flex;align-items:center;min-height:44px;color:var(--accent-text);text-decoration:none;font-weight:600}.back:focus-visible,.card:focus-visible{outline:2px solid var(--accent);outline-offset:3px}header{padding:36px 0 20px}h1{margin:0;font-size:clamp(28px,4vw,36px);line-height:1.15}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,200px),1fr));gap:12px;margin-top:12px}.card{min-height:128px;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:20px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--text);text-decoration:none;box-shadow:0 10px 28px rgb(0 0 0 / 20%)}.card:hover{border-color:var(--accent);background:var(--surface-2)}.name{font-size:17px;font-weight:600;overflow-wrap:anywhere}.arrow{flex:none;color:var(--accent-text);font-size:22px}.note{margin-top:24px;color:var(--muted);font-size:13px}@media (max-width:480px){main{width:min(100% - 16px, 920px);padding-top:24px}header{padding-top:18px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.card{min-height:136px;flex-direction:column-reverse;align-items:flex-start;padding:12px}.arrow{align-self:flex-end;font-size:18px}.name{font-size:14px;line-height:1.3;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}}</style></head><body><main><a class="back" href="${safeSelfUrl}" aria-label="Return to Web Bookmarks">&#8592;&nbsp; Web Bookmarks</a><header><h1>Open bookmarks</h1></header><div class="grid">${cards}</div><p class="note">Use Tab to focus a link, then press Enter to open it.</p></main></body></html>`;
  }

  // src/openMultiplePreference.js
  function compareOpenMultiplePreference(left, right) {
    if (!left && !right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    if (left.updatedAt !== right.updatedAt) return left.updatedAt - right.updatedAt;
    if ((left.version ?? 1) !== (right.version ?? 1)) {
      return (left.version ?? 1) - (right.version ?? 1);
    }
    return left.source.localeCompare(right.source) || left.mode.localeCompare(right.mode);
  }
  function reconcileOpenMultiplePreferences(appRecord, gmRecord, incomingRecord = null) {
    const records = [appRecord, gmRecord, incomingRecord].filter(Boolean);
    const record = records.reduce(
      (latest, candidate) => compareOpenMultiplePreference(candidate, latest) > 0 ? candidate : latest,
      null
    );
    return {
      record,
      writeApp: !!record && compareOpenMultiplePreference(record, appRecord) > 0,
      writeGM: !!record && compareOpenMultiplePreference(record, gmRecord) > 0
    };
  }
  function nextOpenMultiplePreferenceTimestamp(now, previousRecord) {
    const clock = Number.isSafeInteger(now) && now > 0 ? now : Date.now();
    return Math.max(clock, (previousRecord?.updatedAt ?? 0) + 1);
  }

  // src/palette.user.js
  (function() {
    "use strict";
    const APP_URL = "https://web-bookmarks.jimlertech.com";
    const APP_LOCAL_URL = "http://192.168.2.14:8792";
    const APP_PRIVATE_URL = "https://jimbrownhome1.tail8ad282.ts.net:8792";
    const API_BASE = APP_URL + "/api/bookmarks";
    const OPEN_MULTIPLE_PREFERENCE_KEY = "webBookmarks.openMultiplePreference";
    const OPEN_MULTIPLE_SYNC_MESSAGE = "webbookmarks-open-multiple-sync";
    const OPEN_MULTIPLE_VERSION = 1;
    const multiOpenMenuIds = /* @__PURE__ */ new Map();
    let updateOpenMultipleIndicator = () => {
    };
    function normalizeOpenMultipleMode(value) {
      return value === "cards" || value === "tabs" ? value : null;
    }
    function buildOpenMultiplePreference(mode, source = "userscript", now = Date.now()) {
      const normalized = normalizeOpenMultipleMode(mode);
      if (!normalized) return null;
      const updatedAt = Number.isFinite(now) && Number(now) > 0 ? Math.trunc(Number(now)) : Date.now();
      return {
        mode: normalized,
        updatedAt,
        version: OPEN_MULTIPLE_VERSION,
        source: source === "app" ? "app" : "userscript"
      };
    }
    function parseOpenMultiplePreference(rawValue) {
      if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) return null;
      const mode = normalizeOpenMultipleMode(rawValue.mode);
      if (!mode) return null;
      const updatedAt = rawValue.updatedAt;
      const version = rawValue.version ?? OPEN_MULTIPLE_VERSION;
      if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0 || version !== OPEN_MULTIPLE_VERSION) {
        return null;
      }
      const source = rawValue.source;
      if (source !== "app" && source !== "userscript") return null;
      return { mode, updatedAt, version, source };
    }
    function parseStoredOpenMultiplePreference(rawValue) {
      if (typeof rawValue !== "string" || !rawValue.trim()) return null;
      try {
        return parseOpenMultiplePreference(JSON.parse(rawValue));
      } catch (error) {
        console.error("[WebBookmarks] Invalid stored open-multiple preference:", error);
        return null;
      }
    }
    function normalizeLegacyOpenMultiplePreference(value) {
      if (typeof value === "string") {
        const mode = normalizeOpenMultipleMode(value);
        return mode ? buildOpenMultiplePreference(mode, "userscript") : null;
      }
      return parseOpenMultiplePreference(value);
    }
    function defaultOpenMultiplePreference() {
      return buildOpenMultiplePreference(isIOSDevice2() ? "cards" : "tabs", "userscript");
    }
    function getAllowedOpenMultipleOrigins() {
      return [APP_URL, APP_LOCAL_URL, APP_PRIVATE_URL];
    }
    function isAuthorizedOpenMultipleOrigin(origin) {
      return !!origin && getAllowedOpenMultipleOrigins().includes(origin);
    }
    function readStoredGMOpenMultiplePreference() {
      try {
        return parseStoredOpenMultiplePreference(GM_getValue(OPEN_MULTIPLE_PREFERENCE_KEY, null));
      } catch (error) {
        console.error("[WebBookmarks] Could not read the open-multiple preference:", error);
        return null;
      }
    }
    function readStoredAppOpenMultiplePreference() {
      if (!isAuthorizedOpenMultipleOrigin(location.origin)) return null;
      try {
        return parseStoredOpenMultiplePreference(localStorage.getItem(OPEN_MULTIPLE_PREFERENCE_KEY));
      } catch (error) {
        console.error("[WebBookmarks] Could not read the app open-multiple preference:", error);
        return null;
      }
    }
    function getStoredOpenMultiplePreference() {
      const reconciliation = reconcileOpenMultiplePreferences(
        readStoredAppOpenMultiplePreference(),
        readStoredGMOpenMultiplePreference()
      );
      return reconciliation.record;
    }
    function getOpenMultiplePreference() {
      return getStoredOpenMultiplePreference() || defaultOpenMultiplePreference();
    }
    function persistOpenMultiplePreference(record, { writeGM = true, writeLocal = false, notifyBridge = false } = {}) {
      const normalized = normalizeLegacyOpenMultiplePreference(record) || buildOpenMultiplePreference(record.mode, record.source || "userscript", Date.now());
      if (!normalized) return false;
      if (writeGM) {
        try {
          GM_setValue(OPEN_MULTIPLE_PREFERENCE_KEY, JSON.stringify(normalized));
        } catch (err) {
          console.error("[WebBookmarks] Failed to persist the open-multiple preference:", err);
          return false;
        }
      }
      if (writeLocal && isAuthorizedOpenMultipleOrigin(location.origin)) {
        try {
          localStorage.setItem(OPEN_MULTIPLE_PREFERENCE_KEY, JSON.stringify(normalized));
        } catch (err) {
          console.error("[WebBookmarks] Failed to sync the app open-multiple preference:", err);
          return false;
        }
      }
      if (notifyBridge && isAuthorizedOpenMultipleOrigin(location.origin)) {
        try {
          window.postMessage({ type: OPEN_MULTIPLE_SYNC_MESSAGE, record: normalized, source: "userscript" }, location.origin);
        } catch (err) {
          console.error("[WebBookmarks] Failed to bridge the open-multiple preference:", err);
          return false;
        }
      }
      registerMultiOpenModeMenu();
      return true;
    }
    function setOpenMultiplePreference(mode, syncPage = true) {
      const normalized = normalizeOpenMultipleMode(mode);
      if (!normalized) return false;
      const previous = getStoredOpenMultiplePreference();
      const record = buildOpenMultiplePreference(
        normalized,
        "userscript",
        nextOpenMultiplePreferenceTimestamp(Date.now(), previous)
      );
      if (!record) return false;
      const shouldBridge = syncPage && isAuthorizedOpenMultipleOrigin(location.origin);
      return persistOpenMultiplePreference(record, {
        writeGM: true,
        writeLocal: shouldBridge,
        notifyBridge: shouldBridge
      });
    }
    function reconcileAndPersistOpenMultiplePreference(incomingRecord = null, notifyBridge = true) {
      const appRecord = readStoredAppOpenMultiplePreference();
      const gmRecord = readStoredGMOpenMultiplePreference();
      const reconciliation = reconcileOpenMultiplePreferences(appRecord, gmRecord, incomingRecord);
      const { record } = reconciliation;
      if (!record) return true;
      let success = true;
      let appUpdated = false;
      if (reconciliation.writeGM) {
        try {
          GM_setValue(OPEN_MULTIPLE_PREFERENCE_KEY, JSON.stringify(record));
        } catch (error) {
          console.error("[WebBookmarks] Failed to reconcile the GM preference:", error);
          success = false;
        }
      }
      if (reconciliation.writeApp && isAuthorizedOpenMultipleOrigin(location.origin)) {
        try {
          localStorage.setItem(OPEN_MULTIPLE_PREFERENCE_KEY, JSON.stringify(record));
          appUpdated = true;
        } catch (error) {
          console.error("[WebBookmarks] Failed to reconcile the app preference:", error);
          success = false;
        }
      }
      if (notifyBridge && appUpdated && isAuthorizedOpenMultipleOrigin(location.origin)) {
        try {
          window.postMessage(
            { type: OPEN_MULTIPLE_SYNC_MESSAGE, record, source: "userscript" },
            location.origin
          );
        } catch (error) {
          console.error("[WebBookmarks] Failed to announce the reconciled preference:", error);
          success = false;
        }
      }
      if (success) registerMultiOpenModeMenu();
      return success;
    }
    function registerMultiOpenModeMenu() {
      const selected = getOpenMultiplePreference().mode;
      for (const mode of ["tabs", "cards"]) {
        const label = (selected === mode ? "✓ " : "") + "Multi-open: " + (mode === "cards" ? "Cards" : "Tabs");
        const previousId = multiOpenMenuIds.get(mode);
        if (previousId !== void 0) GM_unregisterMenuCommand(previousId);
        multiOpenMenuIds.set(mode, GM_registerMenuCommand(label, () => setOpenMultiplePreference(mode)));
      }
      updateOpenMultipleIndicator();
    }
    function initializeOpenMultiplePreferenceBridge() {
      if (isAuthorizedOpenMultipleOrigin(location.origin)) {
        reconcileAndPersistOpenMultiplePreference(null, false);
        window.addEventListener("message", (event) => {
          if (event.source !== window || !isAuthorizedOpenMultipleOrigin(event.origin)) return;
          if (!event.data || event.data.type !== OPEN_MULTIPLE_SYNC_MESSAGE) return;
          if (event.data.source === "userscript") return;
          if (event.data.source !== "app") return;
          if (event.data.request === true) {
            reconcileAndPersistOpenMultiplePreference(null, false);
            const current2 = getStoredOpenMultiplePreference();
            if (current2) {
              window.postMessage({ type: OPEN_MULTIPLE_SYNC_MESSAGE, record: current2, source: "userscript" }, location.origin);
            }
            return;
          }
          const record = parseOpenMultiplePreference(event.data.record);
          if (!record) return;
          reconcileAndPersistOpenMultiplePreference(record);
        });
        window.addEventListener("storage", (event) => {
          if (event.key !== OPEN_MULTIPLE_PREFERENCE_KEY) return;
          const record = parseStoredOpenMultiplePreference(event.newValue);
          if (!record) return;
          reconcileAndPersistOpenMultiplePreference(record, false);
        });
        const current = getStoredOpenMultiplePreference();
        window.postMessage(
          current ? { type: OPEN_MULTIPLE_SYNC_MESSAGE, record: current, source: "userscript" } : { type: OPEN_MULTIPLE_SYNC_MESSAGE, request: true, source: "userscript" },
          location.origin
        );
      }
      if (typeof GM_addValueChangeListener === "function") {
        GM_addValueChangeListener(OPEN_MULTIPLE_PREFERENCE_KEY, (_key, _oldValue, newValue) => {
          const record = parseStoredOpenMultiplePreference(newValue);
          if (!record) return;
          reconcileAndPersistOpenMultiplePreference(record);
        });
      }
    }
    initializeOpenMultiplePreferenceBridge();
    if (isAuthorizedOpenMultipleOrigin(location.origin)) {
      registerMultiOpenModeMenu();
      return;
    }
    const FONT_CSS = `
        @font-face {
            font-family: 'Roboto Flex';
            font-style: normal;
            font-weight: 400 500;
            font-stretch: 100%;
            font-display: block;
            src: url(data:font/woff2;base64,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) format('woff2');
            unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF;
        }
        @font-face {
            font-family: 'Roboto Flex';
            font-style: normal;
            font-weight: 400 500;
            font-stretch: 100%;
            font-display: swap;
            src: url(data:font/woff2;base64,d09GMgABAAAAAUlQABUAAAACVuQAAUjUAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGrcKG4HOdByESj9IVkFSlWk/TVZBUoE8BmA/U1RBVIRAJywAgmAvgTARCAr+TOMQC4QcADCFz2YBNgIkA4gyBCAFjRAHlhUMB1ueRXKFWnG7fTox6Lltq3aJIHkBD4jj9hSweTRwlXIZ7zsq2LEncTvIPPv6yGf///+fnkyeY3+3l9sGgEjJrz7khhyOUAY5y5AkQ7XcUuOUgUDArdrVNpHeoOuDO4XMpvbSVkWdaGAXjRNmaoPdIyB2YVnvtE2e+04PYTh2U0/40ykx3zeP9MAmNFAtFuQyJhkuP+qAhFyHQDqFB0WPrR7xOt/tmeaI8eqS9j/zFOLkCLxS+CAo6Fs2O880cx4RlpP42gPT5zP2NS0DrkxrcadphmIZDc0/O/th79s3tZVrD3MoWCt3HN03gvVwR4d+v7nKfy9blb1KFwj57/YqEjuLZXdln2W3hsvcqqOC2Rx/VlYpyhs6ra/pkt3c6XmLp7kMjI2RtY+IdfOpqO4X/p+n6TpvMgklNRlB3NNSxKwr4i3Lqhor4ogWlfxr1Tft/7O6e6YHNBrLJNtasNcHCMb2rv2A6e/G/5vWSJYX0ERLMgAvIB8g+IF3Ww8UIgRXtDgjwxHODBcqCinOwMicgGYelVqaJVmOHGhmZmqcKzOPXHWep1Rmy32ejTP1XJEtzmxcWed5ZLb4w8O8/o2JijuVM2x6MxtGT08c5oxjYsP0jT4mzkz0HRfin7ub2h3HF3XpQl66iGQI56yXNEmbpGZQiohMrDMmZjARfVGdqDBxxhQYg0HRQSnU0iZNclM40zagwgYU2ICvN1sIKeCAAqT+swrkArlA5DyhC6QHUoFUIAXcbxWgDfg+twE59xvwXbMHcuQ9UGD/Mvpkh3Cq/2cHHeAmaZeUcO2QktL+9omp9rV7HVNpBVo5ScO2Y4rNMskgWWRJtmTLQIlBPjzO2fsS+03SNE1FKbSUFrxooci2YjLYmDG5O06ME+OcEzWFh/+n/fT33Jl5EEWjTpw6n4oYdWq0n/prak6/VkWoiWdlUTOOOXEBXD3LOvV3ncfOrwWYVVYMNB8K9ANOoBEzk5FydnVvy6tAFM311/T37uf55ezPOVee2Ihm4hDMKrrbAPX95jL33UmgsqbadpetCTVKjSZIEkJsJKPv/oCb9i9IgBBIiEFCCMG0iBUopSYT7URPxL4tzXb3TeXu6/27nerUu04q66owRHPWbCAJBIJoqBg1OZWt2Zn0/r12/94T70VMiCCJQ+JogpnX0RYC/1/7/Wef3XDxDTC6mQCRjQsL3ef3fxUnImSMiYsRiSLqBf9fY7/zsMTQab9E4n5BEh4ZQoHQ/Mwilqu3QNzrw39z/v/aFK0JVCB4EsSiSAJ79p5JZuJEgCRIvIEgGlK06dx7n3+5SntEfPjn+THmfUAnkUlQMj6zaBq6eOwLbaVbKN62f3joW+t5b3V1T+/uI/wUBuH2fXCxcX7qTcJCAx2PLkZH6cj5+Xez/twbIFCxFfWvZwm0Kyofn088IUDFwWuYFtFiNaGm0ym1EZOFD1x77E12C0SydRXqc9sj0md8VWbz95AlkD1ZZM7Rd9X/Rxa7PeiZWepAV/TX059UlbN7YT0fwCuM3C4mKjUxZ8bJqWmUD0R6pCYhWKJAMcSDALZN2U3u/AP6T272PxdN7kGS9aL50hRe9AwTlpewIgJMA0m30n4xr8QrE5KszglzpZ8CStzP789fSWHfXahuzwcXmw+GBAVABgAIQNnv1T3d83zkViWntAZ4JoDYKBGwZlP7PnigrEBFWBm2SoYQbMW1qf3/r1Sr7b+kmBmUJ0CyTz7k+GnXEBRrCEpV3VtI9unjrlWP465P7XoXCBBSBIK0g4PtACA6A6TkDJBi1gdAKgOg6ZJylF3TNDl7/ABIZwCUKgOkeRIS5U4NOdg1j+5pmHbVvViN866WXb3Y9WI3zovlblj1sqGim+4+zYo93lkAnGUJprk9JoFH2E/7ubr5A+4m9raPH/Z/IlKatzLEZHaIaaW2L7g2SNaXE/yfqVq7H8M9LqDwuFgFylGQvQ6Rfn79LShdiLkNaTmDwWAwWAEEAYnYZYZkMziQhHSm4sMCIAmSkkzpEmXLIWaSDjFdVdiuL7bX1Pf6mLsrr+uvaJuDiExL020UJS0aMjfYZO9PxpggYcgwxM3SAcWlOdKP3BFy/x89V/7kXBrSmUjGfiYFsaCwg+TJ5OOXA5PC2+TizYJSBbmdwEZJzLQSaIDn8W+81z3RuxgGBMHb2lpgLVD/ov7he/7H9j9rtkdKq8aLPDREIqX+fp//yHLm/QCdwwt1w+NCukp7pxBI/k+Kdfchc/7nAtH20ZVv57IrIN2UIh8jIoTcAfkDnj/pi2/OvW8//x7tGi1alIiIEhElSpSorR2lrcWS+b8zG0IVVegaE5og0khz+8d3/vdj6uega9Dho5bafMIjlE9QT4LXsebPmNr7oNRL7QgdM93DlQg4gCciSXP3/3IMTiaXSjXdLAWNwX24g2I1kaBItjiK+jiKdBzF5GgUhxlGiw+BKjFAhQt5sOrCA6DKOglH/DoGbeISgGgTEOYBgu+KtbXKR6u0UqHk1qNwu/UmDX8m5yaSr+A/ivcVtgLJIxiPPssx3dVRv9UGw/XNytyYo9qsKXT8GfCigRYTO23FR3vtJd3lnoBKjHmaJY9Zjyd9SE4NlzfPfaMi1pw2SOlq+mCzzJtUvwESFB5NFDnFraBoDzknSKEG7VOs4tpQwTGqKEcKSEGjRTfC7cnOZEVgaQlYX6pM/aQmZ0XKVe2Jpzh0XgjwclFcxTKcC/AOp9bvkpd26bCrh4YSRdEUgJoGWAmtOiHug9YqyC1pwNxYQuc30t1wonCuVrdYwTKTGZmpccZaG9mJC0AkxSBFpfkzeyJPHnzrrsOMfHyxmAKUqJUMjCApiUd9AVqoixTOYuimzW/PFJbyUymRUG21BWcAuouvAqIopZSefIDBMlYnheBoxvNrYDkMg3w2T1d1U/jUoMmbgIGK5QXuwk0BOIG9Sn3htQBX7NWRF14DcPXjSqJ4J7pyDj+/xNVdmflx7195z5I9Ol6FChpU/EczWf4qGahYDtAUrAkzGbQcoZPl6kna/clXbwySOkeRXl/29W3qJ22DPpyYOPYspqHHp4JMjq5q+vUxkyYv/ngCgCU+WK99nexzEeK8MzhCl/JZSlCJZEdJkf5aUlenknXwJKeYFCHZBCaJDmmO0xymey/udUkKdGCHMpTslLOSmrjk1/NN33OAFv68XQ+glpjeV5lSHDoWabd+GXbuo+L22WqxdI657Ss4A4Z8fdWeRlrFrecMXYIOKF/urZ6uB2dZjZX+0XvVdwr7mxrVTGIdc8rFcoAn1eMrVAdVUP3m1qFRcWN/ezndaCZPRUu2t6OJu+rxxVC49HsOt3/MMvM7wDgeXzYKFGbIR2mw5If/CFagjQn5kjNbN/AQzQjUc3kChSOAiVxzzbybqbunP3ohfCmiqSWhbtnd//7vvxANPsihSPkok/nxvMNdDWsmWp6yNKIL7x18/hQHMRXgde1j1nnZHqTQlKlx2HIX49xbZdnmtcgcRZrRr/V6uocMYFT2uMi/vmw1mFGpeBWod08nTTZEqd0Wig62ElhU6KZuK1EogzGmYZfTpzJNzW2jF8hT99JG9Wy1e7CnBr4eAL67rBtn86uo4BzwBYWJdLPzBj2PboRUoJTnm/w3b9mDFINf7I+/dM8cR/rVErdpD0PnoSTftB/+5klLOgbiv6VuL5U2rvjf5t5VNEWIpH7ylnRU9ISWXeP5euStfR6JOEhc7R3vnqjUwywfg/ygEAl32oiHODxBO0k9VumO5mlt//dCmOb0RhS9bDXAi5ozbNVxyRGTO4CC0FadEFIxKJkllT8mw+s9dU2Nx7aPu2MIng7+7UyjvHcbUIOMLhjVI6CS2MKYR8RUHopIbZ7NikNdh1Ilo8eFYEvqvfPuHHkiBoBtvHAMO0jLAOg1Xjqhq+6cEIrjOLV3oKQIYMnAZa1sNp6k7nMlUDjrV31RCXwVgNHZrw24nj91GCjI9AraQnWlYCGrkpbcNydhokqwxLLPOkl0xeD28qkt1qMh/g5VsoVtB1tQoqC9gVuC8u3p3j47fwGyQ+UumXDJJaWNVV3V1e1QDS7JzoWaal728HnweVktXT/r+us//vduXQF5lM97q0R0qmKDXuSVle82pIDbfqucozrK8NYZt9767vLKMFxFyDXtxTU1LewaYoqBF7lFZXvbQiT+1gxCVoKXNzixfeKJsnoGSKZyh2UsBl7kSFn5tt+q9Zv8QZFP6XnwlJILFK05fLYNnyxSxBadUjuL+J/3Of2841Wn20MJcBrJtmuzOJGA2X8jg+DQGknH070btNGJjCjAg73oADAgIH7dz+X0z+w2DmsRR6rz1hvROCcgSeyJld1WrrLS73diOCN72N38jUDm6wipLWbGgE5b7aav5XozBP3r8uwdLV/0AUI7pdqqlt/+OTDqA6g/VUfyjQczUbb88lXfDisVeqvXPWFVhOzlTWszHPz4nlL0pQ1YcpD5a0EJgW0/dAXD4r9uCbLPVrRD6WthpYTc6aPqjbXMaCfdVcXBEFZrJcFjbh5qqFot25A45u60ZctfEQns9FUtP3yrRNL159y/z+ySD9+30LMjxs57/1lNNtTTI8fPn1u5DhqBIKxRd47xkVOFAiyK2zqUaqjfLRzDcR69hYnENbxliAEJAQnXtFEoYO5aMRIkPXXNbbnbbtPeuXr9xtytX+5b73z43akniUGkeZDJYKSHvAJCRSv6aNHXQe6qJvWu76W5H+YKwpdog9a+AYCBeseHTOYjHzFBNd+IMSCDWmovtR8VAcYUh3J9j9sOjVnG/V2Phck8jeaTusJjA2AAvU1wG4ffGwzGiha5+7HIZdtlRzTNGvZAUxmHFXNue18rpV6zOy+0/KN854+am82pa76RN4mfO8ewlmgVsmdPdpK1eOJ/swcOTJkYii4Py+2EcWIYZxnyCh4JssqwHJd66Oq6wNO+2PZDJb/U4alaUyOlphQKIYdtkn1vQHVi94yO/r5kLD5zcdL5/6PHET7tXYs0a6fFaRyPHa1lO4RUhZBvgiKD4pQYkuWZL06yQfNbhR0LgrAnS0fpo0YZPQqxAVlPL3Mjh48ciWDGipNk7wLvvc7q2dcCrgxLRywpkrnqAPryc/dMZ41orrqSPTgRN4OXMS43zERNL+1YSGSSNHzOt0wC96ySAhSmkNS9IMjNLK3Y7qHx0rvw5q+0PBJ4UbPp+g9qM8WeRenKuXhGjmHeoLyq2Fsf+15s8ZUc02qhjWxqXF7y+yzQDk3CoP1v+3Co8stPmvSIiRJMO4JoIF1fYabFXvbHcbB/+K7Fggnsz/VF5G9d8LsWPjXfaW7S3c88Q3UU8z9uUt4F+bNDlnPdlnq+89SYZVWx0QMjlsCb3hbuf7DFimQjS5IvuNesp/H389WTI+TVtNHdLpDdpy2yYaJTtWjmLPVSShBncMwgNg2d3DhFVLtfzxLfjMaeLq6hE29hnu3/WhsfSU3UKrBhtivueimr6R4oHNQaZsb27JFncWHn4c5teuOxxsaO2tBduFFDXxrxfQWmOgYmWDJzH6TYFeTlbpl6uJtpTP2s143z5s+cxWo7DrZOWDzHbDm8/TepDHcXDaKB/jbmzuibMaNyYMS7meyCxUuav/3POj7zSK1hfPc1qzISHZk5fN/Fb8tYCxbS6pbdwgSepS2AIut2BFE37Pf1uTmveW/z63j+pT/8ETlQ+qpzgSRNYdO7/sLZ8p7yO1K8F3j6j3IuvKimdv4jsmkaMosLGft+rm5PyOVKTZ++M/TSyddc45OPVn57WRauXL9y5Ypc//cT/tozvpjyX8Xkeb6jX0VfNfaL1cfqwuvuuvU2b/UbHxU5W90J7jrzx/NWfz7mDUmBfDklr4tHRxEzRifT1r8rCz6+8ZuMux89+VLDYd4JkKADXTxcPSJr+mEk1BlSwuC6vYuKsvy90TUI358Mr8JqANi8UJ3dobnNHGTHvn0xyEtOYO/Ut0fHlHDt6c0Bb7myLXNRXmIvedsD1hJ7XSMm/OF5bn0nannni1yUhLQ7t7HQuyRxvrqwWf0btbdfv/sTjnOrbS+rDXb7F//6T8XFPDYztLibybNf3Me/9JH8T93xus0uji/97yrBO4ZE9wEija7o4FXlM574nRdFsmuPLj1ngXgimKy/wlz+WJcMPTnrr/VSCu9/6TXy5zzyX7kqc4MNlxjv/fpJFbR/0NHYMcLO385GIFnSOzPO3c4Ud0v4PP/ZL9S2V86if43yj/ZRcgMh0UtdTcRjnh31b7qGUjD5gyCPdhhnUii5u5g8upk8q2qeeRp47rRhQ4PpEOivMk1Pkbs1cn6YoChhZDaLcPCfZoWuBOl1JB1b8iaPoobNCykZnzWj1ibn0mk5SeZJf1LOex5xcZTGnKLcqvyAlZFrRvgTEy1vKf6JriXFoeICnp9FA1OTdnYGifIIKhMs4qxBOjBUnVOkAqftvCIdOGVnFeXAYwZK0dV873QeP//jyuMNLfcJVhYMpEgebQcLIGAAg42+eOcm/Jmh4w3Y+XJFeqL+p9egdmLJw8+wqlA0if3V8C+Av05q+Sv7bxtMo8Ahj361ZYmyxs918N/UGV34j1lQNo352V1YHCrVz7+8pe5nMP9nMNezXAv3axN8HsSAuX7+DwQOjhh0kqxICJKct8LtB5NpEinGscKiFss3DqnHXcnKkwg0+nSpQ8KXvfI5UwQiYpjO4sbj4QiC3Xz86PUsbWEeHNj6GxbJbVzfIJIsN64mr87/G+1yfr6fHnVZK1KdHN+bLNsvinCYc5NXiZjehhut/8dnzqYsfjNj8kZW1lzfl03b7SqW7GBygLixwzDTZ8SMDpoBNA0svtLIcIBBaTMDGI/w9Q4CwOu8r/gjMbpiHP+Qs0njk4+csQR40G+ffMPf8H+lPu/UZGLV/NLgOXNU27xfa6R87dOWIIuSmiGkVoEGybLRwJXcUBq4zcvZQXros9/73HLN/TMPUm2JklUvc3KkVr56l0hwl8WL0hTx8f7dm97q/C/HvXL3JU3zTT21jZt9+DQW214nE6wgyPd3Jcg8Uxtz2PprS3TX8GcPOYXfR3S+6OhsP+7e3lv6y5VXlP2zWmb9BwPxx32rNzfc7idcHByXdxavychGzpeOPjv06NPBw74pDK+VvDq2836fo5MDM6s63eRdXlkuviJkzrO01JsIM3PepeVyg/XE/oE1pIW4YanNCMkTXZK+xw/T6tWzBOSILF+t5AM8f0BVj38ngOkx7Me1QnUoCrwGMGTuqkUYNvZYU/zpzmtTZj831u7P08Gae495yVp+p2nZ/obz3Q42vHG+uVvP6VWFdFo2xRz/HXPcMbd2NpMdvTMXHZTqWi44hpKMlbj29CSGUKpvecUYSmJAFShmebQYSgSQL0FAUFywFJLjh3wWVSyZxJCpMtqGRLY8gKvBPFw0sPpaSyfxvn520kf+Wb3v7FEL/2tIiTzvm7t89tnO73xluSj+tevb914hXt0Gmzz2ki3czdXNv+z/zE8+TaH/jy2gkVlhENYlTn6S7V8F4ixAoQgTWLt6ggaVIfqD84gG+lQyIZgQ6o8Cdwt0Ez24JLgGxKn+t0bwqHxSAxcqfp4otaLNeXHmYTnESeHyv5Un/OWBJrzpprX4bbku/rbdgP6afEMeaFdxvIU3ZZmAq0pbSkAjWH7gWrjFBz6XWz0fU77J3KpfBocB0OssAsBu61P/AeCYEVgHANAgN/F4TCFH3769X/o5AgKbYcPDAlNiOWHhl1DTl4NMgxl9s4vMclwEALyASedZG4cL5FuCwYWQPaPioRJGGtWoDJQytWbdGU1oMKtnk/45dmRvb38Z1INEoEMgDLBfwdMIaWQsI0AYbOGoqDQUcwJgMjyxts2c29bWd17rLrloHTehWu0xmAtFoEMgNAkTlobGMuFRBBdAVh9gNKNSibNhGJvUBeKzfogIjZQ2xheWSz0a2ModFiFcJjxcwPU/WLeuzQ6KtnAxn3ckqCoddGq5496E+MzC0qmBUKHlvOeFIVIAngSWXFa1IXK361ILSwF8/mmw/qnk5a0FWSQAIiiFGkcKyveUumaoBw8oKKeYS5QyWHnrdxo9+zri+2AiTPN/0TGiiIpG0XKqzkI3cKGLXNPTvawPFNg3lqNvGgIt0INMMGEz3NxABJHkFAFEEEQwTalGdYpoZtdwRplkkCGGmclsrncMj4cIIeCR/0mtPBi8CQ4JEILJgVnsdAo3IokgQuOP4QTrOIMn4KwhDGhYZmTxHIvP0LRevfZ4TzNCEf1egHhuI0sUt7rxJJ4/AQht5kCvtoYvCsqeO+5vQhcHYFHG/6Uq/F5Bcvb45+4mbCVK+x9/C0Hda4+NcnKsQ1CAIPpwpAG31qaZ145AZiFESD1Vmdhn4alsIBAPteJMLEG+oPur8FzCPd53ls7u9uSQ2tn9LXPdFOel7k8EBXsgr9RdRo5qK9a8hViXDMqzz9p72W+JrESAWq0a0jbBMy34fzd9TVjFSy1AQOluJp5vwP+KKlIzX4MFrWmiy1feVqYr9yu9FUVFXimt5FeSKtGVgIprxbJCruBlSH3lq3KqHCw7yqayoswvU8r9pagMKj1LRkkrKaWuxPmvxWwxUQwU7UVDUVYUFmlFUhFdhBY+BbOwLowKAqfs53wmH8r785a8Js/PU/I9OT93ze1y43xVDrQvqdJUGkwdSZ5KU1pKStEpNHHTfGImeqLl/YmSpyRXDmEywC0PdbaMfWP6tfVggkdlVYYFpFUAfgd0OcDnAMzfhRFR2QdWRQ9g+aHve2xHj1z1UanwgkfKzX4EcLxI1B49dIi5AkBcfBXiCa1gLAl91SxDyS+kRfLCeMtvPbove0OAAC97FF/KCxDgTqHGw/EgHJl4d3pL441XLdzROQvWXxFNkmolGfiuCahgbUBTQFwUWjSJwJ1Ig+8rs5jS86W2l4x4bzmod2GKpIaW13h9SZLl+a51ol0XAS4Br78gXIdUEVbnA3Uk5ekWLcbS91czlVETqH4L3dXf/VxI062tLs6GCb2H1maLsBDLlMeq9Whpv+ZWZckmWbrmZH90KoawqAdWrTerhnDdiyVBSlOQZWMqAqa58Gh9hvr8b1AkPlghilcOArH00RDv2N5Y97upNK+wy6zoosW4MiCgmJzVFEJky4A5VAZT4NS90qWiIGTGt0qK8fdZpQJJ8S2Qt3BcrD5HR5MXi0cutCeB4TF96WoBiuyCkVXFjiuAJPvO8iEGm2PmSKpmlQpUGV/f6FgpNKTJ/PG3V618Gznx1Yvy6h1T0PhN8yLUhlQeKB8438UXevdI6WwhpJnc8t5NsjwYAmqPp1M98OXTBI+/IXOvSl4sCWXibxVa+VZoPc879ds//V6hsBCS483loObmPcvLewFiE91oVYvCZH1K2odGQGLHZMWOQJH44yugbPxF3TSShDS0gN8rdAYYDqXc70kJQMYBR5x0vtnjDDkjTgVqR089q4h4Q8Lq/cHHbndWpBfbpcgDZRa9LYRl3yrqd/ifcw8cAE/bA5oMwOLnRPNQNyzFZ138tb9RePqESSK4eTxizLgJk6Y89Mi0xzBqU5aQqQEEd3+rlKUynkNSMXHcjqqWR3JRXjBKK1sG5VUEOmcG5Q1UtLcEOrtANacHg5JUkGwknkYiFEd9C6vO1Zl6GeE7V/vs9g20suz6+WAZzqbC+ok9dpzDfFutGhhYaJpv4q6+4Tv0iy8YK2WZ6nrcwvr2gMGOSL0y3DaB0LRIqVLAzD9g8tT30HOa6ILwKx5l27FcA9L59SQO/1akkCWnrcQ/p0fsnnlMu1isKBDdEkQ30TWQY8WN3vLRODv8UjjLNd4th3DLFqYqANEWmFxhdVHlOj8Hk8ev48Qvq5RwHYdalGoVfWx937WN8eB09kq0iN3SeGQXs6n52UFrLsl/cOQHgktAc/Mt+YrWS9qcoXXeJIv9eKfFTE6zOFcqo35sN12vR3cOO6m/d2youIsjZX+o7vmgETY7weBnaGPuip5UgMh1YOjmH+mKJNAbayBx1iKNOccXp8WF8ooTnArA2P9bG0PTGVph605cm2uLX20+s+O3mRZHUtK3DtsbU1/NxFwPIFKNB3e/kcu95in75obwaOg8crkoH489ZlenvshkDHjf5MuXdJFOEVzbmRlnKK71IpV8+Pnv1u5meWSd3hjO8gZfw3/vsuTQ9FTFnt1kj/BwgnvwaEYkSd+flALPVwmgMGYOY8z0spxP0ng0kXDh8bwZea1lP9Guo3qdeCzJcV+SxqXphG7u/t8nDnGysg49xqfVQPwNDONFoMfze/NBaz7epOx4FoP4mWxipZriMd2Kh97FoJCSkhCHlx625HGvxPEtKeJ2YMhEtcatehBfys0ejyN+UH/ENRqOK1QTl+puXLjVrXNx3l526HEmeITjsi55Jj4KLT603x1mvD9EU4lje9gXH+l64Ny/cj167IA0xIu3jx2fqXiu+w7x9PyrxROhxX4hkWmVvRgP/tkZKLHTa4GPuwP0/07quGN/7S9uDaSYgo/rUh6nrvkOTx8F7hysZBG+D03t3/vEpe1jjrUClbwvAD0PEKdiiDL22uVAX4gOAkyc/yN2w3IqU4/8ztFWmI9TUlOPjx2XGeq2nrpiPFWNRm/GRatyK1MfT0Z/9WYWmZnfHt5BxfyVtaamni0Hm/4ZMOYnd6ne6Bf+3VN84dwhOiZM4OPYu2Ur0etK9GKq8vaeSEZPh4ljrXXnhkfL7i9r+bTeFH3Qo7bIcemL7txIH6ObcY6KIS2g+5jMlA43KhA6ulhJ9PgufNQO+wPn/lViHb3vMSZlJHXSXGHRSqKM48xEKW3K6niUxLsVR/HLo5oWDXVdxR2d47GcPimjqD1Lw+40+izpWHG5GsirKFzvoqD9ReMhdptapzryPvIBnwXwGGBtID3W0P+XHE38iB32Ra4lHm3JaGtKSVvpqCdaJk9nRWS7fuJ+ROtERA3fUnpkhHhFqxB6pL+Xk5WX9vlhSEmE771rVEOkjRwINfMm2dfp7uf2JLq7aAk4z13NhktIYriAxIVzuhy+cocAAKWGKjSdmx9OoB8OH2G/qDCtApkPPxM/7EdvNAg37JRn2KEjoQL9sHlL7xIZCBvEC2sVHVZJFsq+1tHcCItEC/Nz0xFGzmPT/R1m63mYpslQ4kJ9+21hot6FsaOD1GKmiZj6yJ6vD+ez7oU6HoZqOOSHU7qja3UI4difUJx0vDJhe5+wSsrQA97/KXrWwnLngBSh9cxIexu7wzUTmo8FMuf0C40Rm5AMWaIjSNfxkAS3q7xQF+GGOCgP0X7r8MgCTm/T4Bs8cN/h7e1AFufOLBu7AjNvEmYaPOcwMRFd2X44WAwfp2cwn7K5PH79Zw83+w82AcEavstG/82myeCZc/N+5gXKd2ji0pJD+NxY+MhZvirYEnZEvdeSYKjo2Biycws+iku8lmgIVv7s4Iug94z9toM3P6D/gpfdITaSv/fg2a2m8wM+154OZKCSKe6RTvZiiInB4zyGqHU0z3GWBXXbWvDIG2x/FKeG/g5q9CqoUILrc4Ir9TLII/NPkPkUR12OMjgEBOeB0FiqD45UsfiaArcitzcQqC8IPmJNKasa40owMRWMlplDMkpjXwSO5ma142d4r7veXeDzT0HwaHSBRzbp3+F9fG9DRvcCPZKYX1SG45HVm4DZ6mLglnfD0cAJ2O7RgMLVbiYMtWPG3njYxsCSTHfhCFNre8lsCSgyZKNykGPlO0weL/9aUxXjlK5TYonbDowcYeTIdIe3eGMZv/5XMCf1qNh1OdA1D3ZF/itLff9NlZahqZSja9bGp/3rfwop6BJWxId1BvDH2DA7oFqJACszRLHZdsTjYEcScXQg5ZydoUYgP2sWjMI10Vz3uz2MGJXMmIcO88hT6bzwWra33jlO7aMTliw5CQ0LgOI9QCb1AIvcAwTNKYUAjQcIjtqZ6BL9UxliplojlC5HlpskGlWptjnkr6qE4BE6wjqHkK/EKUllVE5LjfxkU66IpAi+mUJ4bE0UWDLIpdP1iVEv9kDOOZQ9wEuHOciTkxmdimgCK9tpqbRpGSF8LUbuHE4mJBHGdSSJuekByqZjrpOkOurXjonS08GoekhHwr4zidWcqM6LrqmebHr1MfCRa9I8SzQP6HG107xy+KjVsTiTUPm2wOHimiuMegzmQ0fQ9dBxjF+gzWLVkt8sK0xdahNLkuVH3KwoNlrlMmtIHqBlQo+iTVbllRUbmHlUqnX1i3222pIsRK9OKonlzrmc1qvy435ocSfieZw7k19dzrLpqoSxa4pVdFptraZYMl2GLoELr8mrL2eJqckCQuapUo3HycfNdQneAu2aYEv7ObwD/LSl1wphi1E7mauYm2pMa9DWS2upBoyrSrnMJSwdVQfdD3VnYdaEfVYqNBrNbbUS5qObRFu6XZVjhdXf7bchn7BxsjZHy4NUH0urMBsQkl8RPcgLBTI277ME4bE/VWKfEoIi7Kc5imDRvzhuvt+ewRPQ+QECgB5OYMJN6SsEAQLQuAww2xIaQu0cMAizVDcoLrx/GcSjXPqTiJRXgL0BguoApQg9MJJTySoxXyPrgEx1XHAQq0H0+A0AvCpgWLZZePESzXvEzT8BTi2oFCzWMjdaJnC85JLzExEV4d1TUpwAZg8HWHX1KJKC3BwAAB62kEL47C4BJaJSCXLjSZLRODilYirYP7t8/MpQhXiz4E4tAir/wKLKy8m3zpm4a2vcylS4KKffusRLcolr++OMHxUhQVAYOIn+xaOqAroVMQuviRUy2p3miD0J79WRZbF3aCDZCA6Ai5Z7slxR+/cdCdr12y5pS2vza6MtedOSZV8PYgnIbTS/dz5tXu88h1mrzJye2frVLW151hL+mrQFZ9Y65dUp3Mmzk1ctvEjjIbb5qBsjK0Y6jPi2OaWZ37ym6fWmW01JjZ6NeIMPG2401NZ/qVfR+Ky+dPkO69erG6yT1pnXYc3bh3oOXmOTDJoeVDGoeJCkze/PFzvIdICg9tX3nnW1DjWzM2e2JmuqYcwJnSn9spWCMrOYLgb3LCtiCtOD5KG5Xf0pOyVNHbaaRgFW858lM6UNtbV1RdlyRegqtAvS0bY0l/rLQlqybWt5rZOME4G82nCjXvWcqsN6esJJaP5NtaTv0YTGhTKqJW42eaJuJyR10xWJwsLm7Fdf4RCv94T8tA9H+Ek/MinnTyVlF20cJiNOtqdOzcZUUkOt8h3yxpn2wxHNFhcyBM9/UO2vO5IJtP+C5ceGo3gIiqMJvb9GBTzLYfJQsis3CL+6+MxD0P+6rD9H29uHrkOQOpzCse5jrlYj2wOYmBUwG3KQkkueNVHPNZBXaN8u8QXat7QVYwt4bthE4H6b3s4+BOlXSAjVayQigNk2FNZBaV9DydetbcF+2C6HWyxX4CrtXPsgBu9xz4wIdcIj9fwc8s8jhvhOYSj/5f4TVAh9iRXF/hQe0LAnoer9USpQ/iIsI+THXYZgXRS3Lr/gg08PJghvM3+e8fBlLUGD/P70gn8DLLl/tPK485TEk31+/08CPIxzrH0ZT7vQY0OzNQEFIEREpAmZvCBWuXCBOuppoNFOoduRNF8UXy3FN+At3wv7EWGWKpyx175vP9fWxVChrhQVUscx4bStIB/k4BZWBMPC4g+p1Iu2qxqwgEGitnev+ftdE7fxOsU6e8EQb+uMjC0ZNmfN489qV8CttVnmB4xXozfLvEhAkAeoOc2l71Y9A/d1f+7bir8qnh42WKMItPbxB3A+nuvCxuQPIkacSSBSzz1ERob92ZBzgTrqaaDRzgS7iRfD+WZ5yStes/QhNK1HqAVI3U6SBq3rIcos/Sq9cKQNS19vCQNXOyX+r+GXNhFfZiWmgD/ZeHsnO0nQOuJnLmM0QfsR33KTPZPyOffyIVZ7W0JWswJmCzlIySUvjrdX1SQ7kuCoOFGQb8BbvluEKlCLOlXKmTFrSh0luEF4inDRXx6mBY9eBI4nEWMn/QzDma6pvPc2/s/j6SkB8jJjVuLGaKpAt9ObAD2Q3Mtf8SXNKFB1kRA5dAjz/n/W6fPJjGhIbnQE8Hc5Hm/TrDbIZEpj3EeDtvAm912PxyYDlBFSSwXse6jj1uSKj+GYtMCc+2J0pyjGxSGMLmlYlLy4iwY1zexgl0PF9837V3aMEV8OnrPv5RlU3FfwsfJlwoBtiupASN9Uv0wBrbQiJYMD44QqNw+LNrVmidaq9xt6zUTbqT798ii35GUjpJ8dIf34i5ht281fPSOOvET6NgLF50OEzlqNtnIV1TOX0Cvqz2w6CyGOEQuRM6OHIVQcikqtsgZ2nMjLxFOo2PXHMjO6sHUMXfKA7A+E4X20dxDlzezHi4qNYIUbGD5l01U4a1aNmyU+ZzCVA0hf/tMk1EZb+ZrKT/8/cnuk/GfEcJ9N2eY7kpTFZhIxUZhVC/n4+Aadq8/+dS3I9eLzZvuEqZdYBGqTmnfMfuhIZt8+Zl+ldKG6+TwMq2T9FuJLi5gCeZz58BDLzuaYuQNddKBzumxcwJnhHoxw2d+2i7cgNyS5KsmQyEdSPXdMVS5EuagssdKtH4O7d9Q9uoP7Ux7HnHgKZ55nEixRSIBBQMEiPXTXwCEgoWjYzGoL2nSkK5BbTR4FRURCRlEFTR0MTBxcPHwCIhKGTspiOqsRLj7CKEBvI+i4AsoKj8GlIQUV53Vc+5YrnduZ50lMswJmQw5ScsnrSo7BI9XETjNWxra8iKfFIxwYK5Jp442Wo6kJ0XuGET14RG6dwUWP1N4Wut4+r0nVUmM4yzibc5osMkxjxUq9eMo4QFPbuqzyUqjvwwoG3ahTqLRJuHIoBuWtloMRT6a0EE8ieLnfkLPWq+gt9YM/efBww9CsR8m+qb8tbntUxtF7pI16vVt9JIKAfitYDDTA4JIB4rCTi4GwDT7bPzNIQl/sMDiBlV3oGL1D2Bn5SQQCREZiQqHLCwBZhEneEBCRkFFUc6uBjoG5tALIGxudgnQFD5+AyASGjJ2qs4a6g1VZ1mbr2SG0VRQINooJMw7yOQdBMZwVa/ac56Q1TCLRPNMP8+6+omU7d9DYpgFpF+sGA13V1x4bH0iMF5j9AL34HYkYSJ32tsDmfe0xEx1rxAy8Mfm5tktMMxHV+DyERw2DrRThxsgEG1Q82EHrySv33YgmOjmtwVDXfBr8Xn7VUcQfoi5lwc02QGg0R2kziLxBpymr509PE+iSFS5k61wj6Dx+rhuE6YgPrYWPSXdFXbF25BEOQm9/mRboinGVdq41nJZVlNYN/lVZqI4RatY6C343serq44dPSzdY8QsYFYxlVxBehNaRReprekSuOdD+Qufip3JzeuVaELKvYB9MQty1lrncHX8o5rLc2EEY9EMtMZg2xMitqOwQNrVRExYrBtXI3de4MVw4tWmwth43FV5bNxX7NL+DfDcWqD6yGkJEdNLdCNpzYe25f2g/jeXtbBKQekfCyeS7P4WHV2I7jKP3LLgcuelsi6KG17Ej0EXVH5zVj1Xf0mrawds/69u0Ep/9+Hae2r7q5WpT9OHMkZXIkqJL8gVIyxa8pDBq30RL46JyiV9otq3t9ouodhVJsKkalXoaItcIpXDQaWdVc9hd96egCefIF2kk0cJGPdmcWjR0OqnmFTlJX/oXJeabyoXtPr15XCXPPhf6kIe1Na2XwBDRSfdM6ONwv1UZyeUZjSYzaygId0N3YUa9ekgzSjI8SX1WHnOZ4dETvqqNPtXQ8DX8CPhULgKW8K4u2Aa/XbNgFCbfH502mtN0TIYrlCu5iqt5+FMf0eSVsaIy3qZNuphqE6YDPpalCuB5y3dlM6mEVixKc4MX+iwPvnA1VeeSrqhgRUMGajdJQNMeVM7ROXN4KqZvhWz5IYeJiUfG73qXtn9TaV1NTah/SjviIyZGe9B72s7ML6krw7Oy5dsc4hNGxjdZIAcwMpOdta7ZiitRIvdY5raumFK6oV+hBHPCVtFUOFMeTcJD+yzIS4g9To8V2vv46+YxNZ9IZAbO5syDOdZGJ82w0HIJK6yXNvoSMWzFTWDnZqTHYq8DK8fz+foErHOMXzh0DG7+GJ4DxhDmjNYmPE7DMWM7kaBfsjl6rUzXN0zUz0AMttGGxOFwjJRmo20oxjzHNSaGWixfTkoYjSlckeZK102P9C9hp/QX4aVPRPmW4OrnhIi9Z0SyjETgKQ0V2DIhAwYBBTMNGbLmIE+BIiXKVKhaSxYHAhKKhs0m2oI2HWlkcsghrwiISMgooQ7GGjoGJpY2OLrg4RMQGWMXevRNWA76wNqGzlGJMW6kSU1O14mHpkujfWp8xud8EV+XZt+0WvzpzWKeUJIgb2PBB05HGAzr1rCbhhGegdpVF/qJUBG8TdflMLXERsI/W1dLrhSJRYlCp/PEXeCktizbbjM5CA88wqPShO7jKgKz/PviDQ1SZ53Je0ST7tgifFlah64xvZ/4PgrUybTyKIrD9UNdqNkGLM0Y7iL4GhV0s30RtHVltM5WbYX0U/gkRaLJAfT058bC6tvk1SZ0ykqVTCcTWTu/4R2r4Q13V/1J54aOlSJxddKwpjbMWWp0bN9UHhxuN62eb3HqoNPuPt4tLHmaoyOmBxOLMd25G1CZEN3KXlP1awy2w2Bu/S6XBz+phWdJAHYOonZ6L5JsZAU96GBAnVvHhAz1kp3AxMr/mLYeZoFlOiKn2ahmhKyVS1hR3dUc49uxFeug3gbMxWJvEzh+ZgsET+N8Pc/Mdz9Db8Fbk1WPbFfugWW32UQMdh1yhnbxUZe+hp/+mQxwdZb96acFqW6+YG83Tq8B2uE9W2dU3ZxrOmSPPrjRCCRHTrhphYhvbXZsk4luv5e2xQEDWyNkwCCgYKYhQ9Yc5ClQpESZqjXEgYCEoiHdFJg6SBEhQoQIEaJONKGm6BiYVZq10yxdwcMnIIp4mOvSo2/SOIc4KstJoU5zO+tEe6G5lbaYbZ7t2BHrB0IX3e5vtwecB5V+B47RB48P5L705cmYZIppn0Q560ScV3ca9ADg4UR6cEHxfo8KUb9z7DFQbcEHIE8uRgadL+INaMdsQPdSlBzsPfnA4e+0XnqCidqfBr+GSRCqRuTGtWWc/C/PUoQNweF4QMn+QlQnmxDwdYmGQLsjzzr3qA3cc5ZQ6XWqWzAH2rbM9A4Jq23DQUIuQOugq3BbizXPPRlGodA/Oz7bWRKuDtx+bMcXc8Z30YtF/ZtWHNiIBvLidnhNG7Ggi0soNo2Trn8Mz0vXouSFdfzlctRzVaQJFlouYYX13iZheMXWTWDnZqTHYq+DWzmej5MCp7mAfbwFe3fDXo8Xt5n87jr+bDk97z8h5Z2n2uOOUrGiGn7n9M46k8pLWPLF3Wy77oNos0/eVffY73Ngx0yyqpVTGOPboou9MzWZZ16cH8IHz6OcOmwiuza0Etk1INg4IQMGAQVbpgLcsnQLyJiFHHkKFClRpmotTRwISCga0o2TkWDbUa5l8qJgiEjIKKqtUQMdA7MOnpZmN1GnobqKh09AZIxd6NE3wSGOSnRStNMVnHWxO1E119psPTuELhYFgg0bYHSmJbPV8fP1p4f7rbPzzVYUxXDXlblP4OB5yUQTfaHWKMlUiPgsz2huIvaZ6XWXUc+jjP05gqNjZTNJRFWjIpCl24o9T52zzlqJ5hmTiBfkIBKxqzYWbDNs+VRUDOMXhQrFJILiwiosF74uD7DqrdSDNBDoOeSthVpJleNxGTKNcQ9F4+ozD3c9HiT7hfdB3X8DJHyMveYk1GJwFWqrJlvqIHY0AXA2Z8WZg4k4UA/VMTSb01j0Nhft9/z7riITM8fQBVym1OIGhcXpeKN7FcIn3a9PrDVthruIKhqlDcipwxYzGmvEkX8ycfX2JeAZrzX84hLdndvPYRuYsYuYq9DK09PUeAc+F+aj632K1AVDL8BI4xQMYLOzxxRebCyCY9NU2N00QvC3SV9aL6jC6YuPXMjgS8OAVMOkMz2aS6sRnXgx59irIC7RIe45eS2fAnO5UhW7hl+aBa4VFAH+h1BPoRJpwmpmZXVBOIiDOYRDOWx/Ls3VBZmUCxeoo54GGv29MkdWcBTHPMfNiSqdFKZ46CNxGh8Tqpu/wbCbaQyaCIZdZMsOs0flOo0VseRU99cQ5UZsTq9/0UP0OSMW5/m6YRhBDLa3p71jiLj1SfFqtDM/qi+y1KVNXBet6KIDndNR/5wzncuRXsOV625xKOqm5BPQC06jKyreupBKcXQ8CvnoaOTxBb+lPxA4T4B2vFP9F0EtU7BXrxzi4J/WTbuKQC/tcFilekuvvlilcqTdEqpxAGDRQgYMAgq2TOGG0lgDHAISioZ0HXKlywsCIhIyiqqogY6BubQCqMCpTxc8fAIik8oc4qQIp8nONtIdrGq1NlvPDmE7RYFgo5gwUw+K5k5a71wQFMPdR3E23qNHXzEYM72dHkODpEwTNmczNxiJ2GvGxbchFzXNFPBcFnbHHGyK0weLGfHppkHqXdmRe+fRapXsSNnpplKbYnw6j/YETE6VSBhYB3N3vPTMiBFFshnq42bACiVubruM2F7610m4fEOg98fgh48A2i2jsy/lw2IHJjejb+SHUnT5ZrLLj1wDysRgIHqvWjh4F1puHfH7tFa2YyfxHmdWqWxwchz7wPwM/lneywi08e7p+wHM3TE3ALaJzWOyEFIB3I1gGlOz/uGC8NzB7NRwihs5SE26zckCw+CYS4YcpWDJSPgQaB3wqrNE4LkSG+xXi117JxeP9Iy4r7Wg0/7dB17H13bfnZzq/SbuQKrrpd2XavunoAja+MBpjhpj0VNk9uGIYdjncyPYx0yuI1ywL08P6/LQ9QutYqD7aX0x6gnrgk1SUJjODfFiERP69jrf7dmjI7AHJidNsNByCSusd1oudEdVNwl2bkZ6LPY6gGM4fektnDl5MxevODdwUVxUwM6p7ChzCVkB9mVpdVGpO78afuf0vKNqZa18XrqcXdWgJXcowRFimsb+BXhHiZ24rTm2Z12TKvIict8pBdiXtcUm6mdm6TqHyiYHKbnkLY8DtpH8ujnhALOQI0+BIiXKVKM2dOIQkFA0gm5VjC45117hQUBEQr5Qenj5RYKaoGNg1lNCeNSW6Xi6ioe/CnY6BgBT++wKPfr7hPvfaJVKz/qncp2mOetWd6w1uj3QTHSSyJ4RE2bqOSBmlF67poJiuOvSPbuWa9C23jMhz9KcriOGLDyNAEEaNUCkBkkswgUon9Wx755iXiI5i+FjAYZcE3BconI2wtQb8EIvQP+gSypnIuQuLkqmu2RJfmIhhwYl9knsniQmsYnNe0SVSmLzxPQCE6Btmd3e8ijaodHbBJXYceQatQE6WgT/keWTrvMR4zMH+syBPkQ+Qn2Y8LHu2eZAIuJDs/TrdqCazit2Aw4l991mGJd5ZD7H5jUAB7DkC2QwhATtB4cJnhgfXZiDGdC2WAMmHVXX2iBrnAzrHWqdwbQmFGDw0JuBAXocfLc+J+WV5KNH5pZsjIGtXmrSW9qA3svJW7ZGZxzCCD+dj5rgunezq79hRjmiuQfsnqnkOPuS9TX8Ov8j7RAgcDveGb8O38Ft406AXfeEfQ48zOrxmvsTGwJPPfM8Fz/G+qUyvzrBaoQMGAQULFLNr5lsC9p0pOuDkwcBEQkZRRU10DEwsbTB0QUPn4DIpDKHOMbpkrMtZMcqa7X17AAhErlOm6ux2Yd9XDOBYjgr1u4TPLs51sHvDcbUzs6DxykNqFN3J/ae8Umjyz06o2q6ZZni0OxubWheNaTzk6rEyUnRBoeTvUpL7J6Y67FNdfdNW6EPQEWwnUaxqUIWVTM+NDStZpw5ifCg0oPacUMzTirQnq22o2QG8KvTQcLp/h4ZI1BB9XaMQSUdQyjj3N2fwlk4Sorda1h/I5QwIhAgRESkWUWYDTlIySXP/KhlCUomdkaUCT9RRjmVVHGWas5ZU6g/C3IuUGc9NNBIG51024cvjFle8orXLM34D7Bt2AJ6PE7c3iMVZzwD6Fob+21ITviAzOFQnLCcxzSIJfMhVXalSpUqu1KN6hA4hipVqlTZlSq7RnUv7gxsnR2bMun0jdnV7Mbpq7V30dOpX0wWA5UVqbrfi5QzqZOxTikrYuW5jioaPUJP33bySCwykNJ89+0oGbPV2zFKxLOpZWYbOUjJJc98OEGBJ6GQUxRxmuJlCUpSKnXPnAF3BhIkSJAgQaJNQnWcO+edKnpWzXh6gpkUEJGQQzkn/ZxAxwjznNF9/E/45OkKHj4BkXET7UKPvgkONsahi9GDSq3eGUiwkwlIkCBBuhNpEw6kOKAJzbsAj2sJzGIScKnJRdvFksZIohIV7c1N9VQ1jFmcxOUoKQqyNWA4kTUqZz5SHdEov11JPhbZFTfgl+EBANZBKSq0hWjc0MkBrF83KObWiTddnECA8dd5xNdSEGqJ478h68xGIjYamFneinP0F7pj+idbpcJVPBs7iG8s9Hn/LcHdgRnRJnAcPvoqfkt/mFmUAAyC4L8mVFLhwvCxIBHwjUsQVVdtFKydeZ47wTWFDBgEFEwaufXlBQERCRlFFTXQMTC1wji4ePgERpiU6BCn6kMFPgpPPPOC+5Y+hMV6wKkMZdAV7PDM35struyuY4E2Bf674tfbWTvX3UyTxHsmMKs36SPRJEkvhg7Kx32ZMqQfp1zQBW1O1cckVmLLtmARBX+QL4cxlcu+fCzBT/FT9aDjcM4FXeEm11oftkJv1popvp4UJ5sqDwqiukY5ZyywyJLLaa4414Ud9jj4zGOU/p1wJliKEMAgoGCmS7xZ6RVVfCyBGjVq1Kg79VSELaVNR7oCOHgERCRlUFDR0DEwsXBw8fAJiEyqdIiT4pwu+QCPPPmsvKA9SzP2dmS0Njfb6RFGGLc+ENoAdD+odUsaShQ36Fq1pVzKFf9JrMmXT7ZbmYsQWboP8CsQaI5ojVvEkXjfVhLHmskoH7hzAOCDmF2aBNDzg3bUImNPxth9ZpNI+3EXt1BbRH3xBB709vqwrasNYEPcQYZtthJmId6Q6Qv+DPg0LOArby11QOWqm0Sn2AbriRTt2MRrV77wz60NjlX6yVkvFGTMtZb23O1hGk577p1dh11xHssF1YMNmO574O4mjIkCoUA/6ychMjWz/emtdmV01pKttVXDG/4cGuEVBfAVe6m05Se4txK+e4fpM2jjzEIb4QW0QV7TmgrbeMXv4LJE2+YFPnfQ18TR7IvnHoQ2qn2ujQfsGqfnVZMWBSphYdGWPWJVoEj+3CtVUHMub9JLw853t5m/gg5W9uM8YmMrNva8/5zjJPxiLBn5gewxkcih4BDjeMr+tArH5bjZwG8mh5O1xITUkQYHYPoS/1vvkDMLCkRzNdE4C3MMistAMR255oWx0FQzTUvOmcE0cgmon7LkGKJy9wpj87msjPLo4SQoE8pMyhbBIrwVVR2UUvnGU1eJKLHH3mswyhX5oFWv/qNgmn+vFNjHwd4vLVky0IN/sh+Y9N9fu83qHVwM3mGraKs3Mt4dZpts/h25zkj8gly2XhHru/pbK+j2YNNsS+QZmAxO459C8arX+Q3WOrDFNv1biR+XqqpkDatKZ3HJ3J9CEpfLveYPfue3E/6jWqV/2zSHQnTKyQAePklALvmfIkzZIad5UyrHVOZcKhmtAIndXgUZQCWewVHGjHLGobMiZwSQ0+Rlr1iukrxISTZV/Dt/N0w8C3iHJWBrAHqzBtzzrX870VdAoWTRBo5cjQO4kwFQDTSA2dcCuDVKBLiR7Vw0VQD9K4m9gSJPVWIBpPbdShLz/yNspkS9AfSZM6yhBRjqLqkYoVL1VaN2GajUMn1mEJKO6a1x/8dX2QDrsNGopszzG7a6JIXaOiHkEGOdafCHWq2jnCJVL0jgy16iZK407uGlLtINQI0YAEgCDbDOwJlCScMiFGWoz959AdLcZW1kh1HAWxfzBs5znbLisGGlNqmdmYZAvkqkAz3dQMb4XlDjUO3FUd+1ymG7ATykaYDTVa8l9bPtdbiKMcb8L6wOaj9PvwUPWLSPTRagxKW7AuBfAFily+AB1xahHojHekBk01apuYBup0ekcsYtMqRgzgFlYJEgTTbhfxWrMVUmL98F4DuaeASe//kesKGAanRaXX0Aa0O1KPaG1X47JpGjOhU7nGOvA5NS/aQkyYj8DRZM9WmOYARPA5sr6oWqbqqB6RDUIrWrlxo4EVAMTiqynN+RAopmmTZx7PsBcKwGeVMZUIPdZ12DuD/W7PTht+uVYrFh0dvtfpPWJo2JweRvoA6CoqQWhcp3wB880AbZA9qyE5631P87fxZYB8lNwHb1zL8LAQ0DYHA0JAyBDlw9DvzFfy9OWgogb/yoYAHnQoAExJEFAn9dCGXuG90y5c0u8BmOW2BE9rZpP+D4LTeMTBIL/Of4f+C5SX5ThFV/wrxHiGJAU0X3rxP7QCyitZDIvFbVrIITbomLkC2j5ehKcNXhdKuA+5f5HYe6Jx41JsvjIz68BoZgkBAMjo4EJCXVDvgIqP0DjVxRM5Fy5WLDL/A/NRLLDq6nP8MRtXBYD+hNf4LZimNSHRZf/N6F5Wc4QnZfSEQOKNA2cpKfGz9W31oNkVFWEK4EfWveBCmDyEoN2S/tHjnRLdsEk5zuQkdKcYSqrZwbgtUYtJMCFVvWDAfNAkbIZekVzP/b/bp6bYMcEyFHv3J/OIiZJLbtMmuX2C7Jyd94+kZ5s4VeWeF3pgPg4RhpiUsA7WvNUDxgKcA6ITdjYvfb6U7e9QHBUWuSQ68VeqQ1DE1MjhhIeB3WbCWOpqqVYWB6qf9iT0gOPeY0+vDCr6tkMjKTGrumzEiDBFHBd3GKNLqpAqdMcdKOlbuXWIZAhr9VILcpwA1cNc2bb35YJMKpYu6Tv3Rje85uMZNG+hhAchBhcZ37XCLyL8SqUNPxqx1AB75UH2MeQ62hLQ7+GSVzgveML2u2QY6KbXYM3frLoP0WCllFebnxRmQ3OTzIa9mvQrWPEyjzmg82KXSAHBp5Q3YX7kCV0bCOZ4xMAS35PcIG+lGTllwqb8NerJnBhethzrRpWYg2b/IiruxpFeee8ZdnMPAKS/c7Hn063xGuFY5eUx/+DhD7azPhxsh8127gn8YsHWZXuYq2/pp7+Ftu5b8tCUTpMmB7g3/qcqMzYkia2Y39IYlvjbeJu3TEhlZjjfuG74E8uUbj+P+jB800SwTTPuGH7Ov9kqDwyQRn7N7NBJIE9wh9+9HgN5OYvB1012oVRWim7QfDHMSck6Y3ffvbJkQknSmuzXuc3DpbpQSZ/SIufDEu7ze5lR/P2Xu6YQVoJMT6+XeDXtzT147J0dEvbMw7f1rhRwjohTYAoB8ts6NW6PbvKmRX56kag9VIqnG66vK3/iRnmHc3A/6OhwpC2OP2nHDE3eflgD9mUTZoJkxn4KdLSOFuiMxhoz2exJc9ld8wSnMf/vrRBrGyNu3MhulLgNhzsGrwnPU9LkfVyM8uNGFoEvuPE1f/zc5p9P6vOr/egc4404FtlptjR/CzBJ2vMR16w7lB0++UHb25bTyc2ylXnObxnQ8nUxBpQOA93JzpXLDx1LZlYNn81KmN+e3LFI9zbQc8PjXCRbDGLgLQwY84yT48R6mNU8ZlqZ0WFPe1OHT0/+4eFuaPfrgPI4jdVMzq6KnqR+M0y+9bAosyyhbVmecgD/M3oNQmvJbjPj8vqrNSGJDOK+2BTJAq9oo9HtxPCXMB2FrZDiR2j/5JQTd6wWK9299PAGgXpvCJQC4GAB9bKmxaf5AjzdQbjY7Lr+wHeu8Fe0cEgL2OKu4TFMiamwgiQYMetPN+kWiB7bfn5j7RBt9yw9As8SBtxSdY5C07PpIlbMu26ohxsgUOOp/D03KRECFe8CJRIhw6cedSiDdCdmfWksmzsqwgy8iSMnEWnnEzduaQ0TKjTD/Txp/mqEy4q1MLuTIFMkhCTDhc2KAINGtKH7IuuLo7Qc/cTWaN1Ij8BMiwPA+bc2NsSp3YmMKdDZm6mXnRnXjQButIdWQonmTNQ8LWA7iEE3Fx87iYTdhqAOcr4Dz1OFcK54jibEGcxcGZbGzh8c5g5dAszcwDmUbHqVw4hcDJNN8k6hgoKYe3iTcmHJucstyp+cMss/0A1cjybJAh0smzkekx2DQ/Mo7BAD5+W9z4tipQKIgHkV+uKWJ3lAeVh5sQxpnDtsiacdO4eZyRBVmSvXJQzsplubvjt0Uxni8V/bhK62UbxihjAAAgABl+KJ2VTaGiyEZ+qabQVx5oGbOzaNkhi2Vm5Nb/BsRLvtTaVYz68FcvrurRLR0Asi5bnxWylqw5a8je+H/Z3/Y3qrdVt1Q3VR2qq6pLqnpVtSrg+bvPJc9Pe/Yt7lASLQ0hCr8/45bDvstzcicyjGwfDVGYpAcKxPUWhM5dIAasbEhsGG42yzdjnVWg4DNUqMI6y0VwvVwMu1GJCm+2XApvozIVieZyOayQK2IbaLKqEFxAeAcvzrt9QuFWIHgw6g9L5wt22SMTHlPAhUAbY7ESkeDDwCwGFoOxyJUY8HxpvtxzrCDgVmMzV5XBhc4tVhHULEFQOBYhEZaMl8iK224Dqg5udUzO3E0sIyiODjEWQBWDOyLBIJiWckwwFEujw4GCV8+gAhAgSIkBBylv0vsQ3NaTM6vmEk4rVROtvp+4JQUo6p8BwxszWkt2JsQaci6ZnXERuKlx0DHPWnuroT/uWlzCow6M5cApyNOlCuusMeE0dBwQZyt30NgBQ01otW5BMxYJ7bVzHInaobHMpaZio+2s9ijc/S69YqYeIRCYj/vP670SLplPNGlTXdkttQLvySoF7ZFrSlBVTQF/kFJVAy27Gjug1dpa1MDk0mddB0VYhkXwKDT/3BlKVWG4ZazJ38CgztVIicVmwWXJC3bnmsp0K1FN+2DeSyaENa8rEATGGwgV8hihApjv74h4F7RgM+CymE+ld7j3jCtxeJyTqZryXPMlygPCjisoaiD4gzmlScpolJUacWKovalvAyZiHJ9cIL26IdNEba3HKykna1kXO7twWcopXy5JVDAJKagZUGNaxbIzo10ntyJA3/6fwoqYV/Y2OBDr6FKwPXEnm4DAZPGL/wStu0Ujg8DxLHZo/bGvm8vFLHns7cMSY0rO7cA1vaQhBQ/k/2zrZEMdSSZrHGp9r4xGnsBXcCfOh6aO6KZgBLXjyUUD7DLCVKjWgpcFrvR3YiiRRbdU0chGSEuVF1Vee5abZkqjo2PKRdrFDtnVKk2lODxYN5b/42Y1KOV1uzi3SuoYkSmykcW7fYSbfhWhvkZ/Z6G3p3t1VUAXacZ/9bdJr85DFnd7TQ1+ntCvvnTw8lOrQMl5VwL4eKzwCtuve2rP3MHt2z/duy76ufHJtBXO31Ut3omD3xJt0SvaY78Iogo+FxJ2aJLZ0gFK7OVa3c7VDoRvzC9YmJjHdv0saLYCCuDpjqDS3OZWZ9c1Iqbrf2FzgTIKwHU1oF1THc9jza+tX+QGngNoTUPm3FjlF5q83EWu8rVrXqqdCmvK9x6OhcRNmiDkhBCKZPxNuhFUVs6812+P0m2zS7UV2UtspNOzi72I/NKstkmb9gtYmmasm1x2tJKLJ7s6f+mx2nbbLlc3q75618HLN61/Lew3+ZXL/DID7N977/BegV0M7Xsh7G30Ode25/oeN5xZ6vSJPnnik6ctUta9y1PtCb9AJDtoHjA71jNmaUar5agLeuvLWAN9MoxmEpiLAtMnhhlzTioop3U2ZBySuUA2F+b0JJTag0pbdC6xcHvEhMAexKTCi9Zbk9emALJ+AhvNzNtr/GPWGIguPKkJcCuyf5vqnfVcpxeSx5yM/dCKNkfcZEwsJbQOW99lC2gKsFc4Yi0hP4jtcWGbl6umrcO6/dq+7r5tm+O3dPW0AeY1b7hcYC+yY9e8CjWa4sn3kfEUS+tXyKb2OFJtGxYCNdvEBLaZybSj9XOyeZz+pdgmjyk38qi3TXrmfWlCtPZgGavHDSkopmzbprd+X7tbbLPhs2nrSe2Q17Ftbttpw4OXBmRje6CLdbNXuYOXsdWvWnjd5Fdu8+7uANjGPm/w1i42sfdlJ2//NZj/fpsL0XDyf8sLvKzX1BHhxSndkKopyZQlnnCgm8ByDF7cIkVN7EFzcptfD/2QlZBFbgDJ7JdNTb7+uvYN99S92t5+I9pJ3+htx5ULu5zj3EIjCuxUx4nhjo7w+efeBS2YbMylMBeJxfxsMGUZTHajzf0x++EhWL4vOULaOpR0WRzJC0to5fgVKG+s4kUce8VwXgQr/Aq1bbrsvNgOjh1N5cwmTFc973S0wR7k0d21p10WXD57GGl9NQZDhNIUlryzylDinfV9JEmWmqOQOWL05rT4AxqI3QhNC8rP2PXidQdCA9l7y3vz3OA3AS1/cL/HUyscmOn6XyybOhAhy7r5PBzh8Hw+PAvJ49JqxoSjDc/GN2ZcJr+fpVDXROv4BMaeen0tt2OdI33fuqOR3RIcodmh9rpGEo6rLs/WpWMRjYtMyGcbPimtLLi8ssRQfaFB7bI0a+kmaSCQJg4NQrNe7XZIwQ50i3FvU13HF4fqKtIFTDlKmZvJcs8OcBoOPrKC1/25LeJev+z4B0NMaGHbvcclBinogmfz0vEATThihY3VJfSVBll7I+rdLmlk88P4RLZieeGBz3G+E2T4SVga7C7sxWuVvzOcCf1JdQAfW1/ByE8ze8+/4FJspm7SeHs6dIyE4RKNe1Cyx5RkhbbJDx+lTt9v3PNRw9nXQeEy0BwzJ/LZD66+gOrzAQA285vPz9LMvqYyCynQmse7QncEHGrG1+/yasZc/ZHSyR2r2nI/vob+C51tYmubNxS2aYs3dZxLHZKXKt65Zgfat2D7FBQwkSCFUXTzDg+45yUi2dkpoR6e9A982KKHhjJ7SGuz9A/iXlVXplhUcZgR0Zu2WPNGp7lX1FBoz+2cSjN5rBu4Jpx2EfmIlEir3oLqcMycJF0HuvEjV01gJbuivQNdYbEj598Q//NeYc439a6YoUBP30pSWvL46g1Nb9ypofsmniL8CYZqUBK7f2Ixp0GThHBXn/zgnccX+XHsPzF12Vl7bKKLfID65Xw6ok292WnppPLX9ohFnyBK83TcUx8I1+f4k6XDFYAPnQ4+ywkHSJeQMVsdOZqtX5qCBuTvAHPC2ttPwMonYyDQC75W/A8E4INs8egKDp35VxUE66V1KoGf6qBIo9yF5k64CY5hmEU1YRoc+5cpYPIuitzAMeWNH05UjAReWrc/VvchqSypppZ3N0HkfETX+gO/T7J92+Lr6nt526Gu+RqpI7uBlfUdXeS85nn2x83LFVEVb7GneoFP7rlfj6LNUbW6g3u8Y+1FKsZ/KPU9rM+7YqPsqF30oit2lao1v/p62mQCg7j7YP+u264sHwYOFx0fGBgagbO3i/WBdcU2Rmw/BgK3TV8oRlcs0UHT7Z5fPHZoboruO4dDY87qn7ddrxDO8nkItC6evIdZ+IoXnUa96rC/ot0OTQpCeneXBAsYnE1ZCU76pGe9EG0vJnfoVE99688rB5DeNb3cf1lzrnpA8ibZz9s5aozC5kivwUsBXsNy0BJ0dVs6uzk52YRlHg7+njesy2+iAMmrO+Xul8JrcEZ3XPb0o0rdNuPqUi+bjt7+5zZQnQZ8c5ulFrkprYAyfWpNOniH3vWC2/3kjcXat/9nxxSmOkv9I72s4Top4Wx8soAZ+ORy9p9wpP/Z8rtN/t80oFRY8hip/9P60txD8pwwF0Mpz6BRGBl0emMp8+tWKvs8h81Wk8hkLelHYS648zLgG7YdPrlzl9oJvH5zKyIvvQRik/q/PSKQQcHnrApMbVRqombUEtL/1f1uscOlSjisqM+o0+kdRKLqLkV4HATHBZiYra31S+3s5HsftEi9O8fli9lFbEW2Tqews9m53aEWURiMomynbF7btV9h/5yWjhv5eg8/iGcsxG0uWfo2FzTMvP8aQwMNs4foo983HnBWtx7Qc4YCDaEpxjXjhT/Q2xuJRKXkR3prA5GYJkKc3E0pq/4PpQSs5jLKagC0eK6noHrAIqk2jp9bNBWxFSaVSmFZctwLg1oml9e68lfKen6sIuBcL3gsracfGvihdT/Ukg1rhdcP3V/9xW+p4cxTB3LrADKv5ix3zOdBws6zFNI1HypgLeY/KiUxIxMJUenxFMqRNBIpvtzPNyrCqTZfmIvB6RcEeLo6Ndyg9nc2Lk31l18Ch2s5Wf1s36pYmI+ez1AsbUkm/mDkh2cf1V2M6O3FPvuLosljWKN2tNaMVbVxbelt8uq/XwnIahF/flul2pcQoZCVRQiTb3QOm9KlTirsjGkx9X3kbsc+V2akxuN8A3IBeDZy8RxWOyR8SG1YCeq5dLCPa4ufczxg0zEI+vs3W7ct71VZ/60BDdXIbqQv/ZndGemcHxB2ZlexfqRXMaUn+67vZRd/R6EU57JB+lnfkCwoNL1OZlFoWiV2zJ5v80ylgnD5F2IXc90+Fma6Y3m3KhT6G1m+wHILjpaGDEc+5IrDonwZyce1yobv4d/lya+B/gs0A4jMzsw7a2eOg/5eUmxn7KeFM2VNdz44JZaFwSK1OxMDXGFdJpS1iQlYunI233sdVRJfxwn+iE2lvboHumnAN1xy51n6bJ876Roo1i5txh2ORuFs23RbNVf6W35NOREz3XkRT57jvTxDW23QPsc3vHAYk5NbCvr37bwA+KR32t21RR2CdxCMUMBPKj1VPmXmpEaLEHRA4dWVuYBveFUF6jopi8oXzA/W5Nr+J2h+YGYHwIsJnHrEwQD+d2l/7Nl+we8cGdsUR1zc7vcNv52aIW6GMzXFewGF9fe+cfAjpFFjUXx8sLK8vvllor8840d6+SnLzE8j4kIvgfA36bw8YOn9iPz6n6TX1xPJ8PLMfuVTDNW3NEaP4c/v7v135+Q2EMpc2P3sY2bqGYfTXpmYTNe7PDkqoT67tVXF+VZ0ums8+h3LNj2+3l+Z9+7MLLohi0Q5W67TOUnkyGkAKY27s5t0k010koHyjfUnf+1ERft7Rhu+Pq6XSk3LjwVY3MPHtfGiKnAk62EeZjjz0bCitjVoGsCNZSEZV2Ec6iojt+HKx3Gnop4+m0Y3FzKPrYLW/0t+tWaQzYWLrtIkSl6ZBkp3+jqiNOyl71RXRn1mLKbwlffsmtUV7grwT2/VoNbdvLz3X08/qj99wzV+QxoCtFanI+xpWfVKp/SlE6hdaqdbC/CdSu3eAfxYH21cnwZGVoD/eaUAFG8s/blL+i6wtBW7DroNAn7tWXLgb+NmMvjSqvuWmU3M+rs2Sk/eZ4MjqSKTjn7EuemdCgwV5PNNINGHY+j06Mwot/dz9bsTkmu1CdVbssDzTf+hxMcB8TXoCpQeu5dIWfpw4Lnm81PUJUq1twnqEFekt8amjq1KJrGrenWa3dKTlFSVDD75915p8mItRL3Hx0EGZjCK5LyRTM2T4siLNlZgbVa/LyG00uRDV7qhzRuIeih+geMmwA+4O5igWr0Xcv+kxtweUMeeGw13bDb5yL5JgOGzIldrg0knWlQX9SPiHEbXHUUKy8Dz44uN6+vN/s9g5t5cSbpJ2hUbpixHEGrsPrlMs2HSm2PZ7V5jaPoJpKt4oLcDpWvIN9H2rfvVSa5uU9Cud3lfOMBcj+vFum9mn0d5VCg5NangLNfYUcQR3RzwQ2AOc0HHfdu48g5mV5DIK2bffueBiJaKv0nqlx3Te77ndn7gjLVXdxez0sVF1m+Ndd+fWJPtpbRlzvAw6NOryYUg7T6DjC1m6GhUUOyRsx9+9zN25HKybncR0BH8epEthMToTgICxy8wa1q1Cu31Xn+k6xuGCb1uk5kndv8HzduqqZOKEXnzrszgfUDDxQXb9sajNffUh50/vt+Pme00sI0L+C7v1Fe3NbfFum9iOzY/Ikz5InywYU0+jBGjh169UB8rvuZ+31qb5341O09iPpC2TsXa25N8KBRyoIfQBPJ4v4Xj6bIWEav5b6ji8DhcQbBYSiTygZot8TtfZHaUXcH6xoIg1dac/5WqfS5OlWuvDir3N8KjtxmoDKgqQVWLLaj4M7keh4Xzw12U9X+LAMLaJhugWv/UuJjk08TfJObij1Vfde6/5Dam/8CfNbMu3G+fcC+WPoScnnED2TX7XZFcxJr+3cm8603Bgu5+iBUMBbCuid6D9N6256uUOWcc058/PUlYJn++HHb9530OrkQBYtMaT8ap/2oCuLDmvIi9UsvmAOIfcH6Z4yymcRsdtiZDcGVEKyXPlSFDoF7pDVEsHNsc0W7diIqJec6pJakPfdGpv/yatacAbt03CAS6bUAN8fb798k8owNjmTfFzmifcIP3QwG6eHSuzZNV4X+80Hj9LWXo/VeW3gAGpLYnQEVbLU4PHFSqba4pNLz0iMCjFucKUIcFLg/VWfi1EaihtggvF/B5oaH6mx6pOGlaib10caH6kxd0j71+ZYy9dhFCT5WdpVn3ipa/IC1W/21udDgtjCo5LXn6TuPScl25/7K1nVjN+yfDkd0w57Q2aBuALn44Vkoq8pXy6s8yYnFuqY/ddUB3eVm8e+t7tGYdarTkl+yC5WtybDw9b/nqfxxDdAvkFATvv455UTb6W12vFjhseqHLZXDp7phlJltmUhQaZMe1VanVy8mR99UJ5bIkzcP3ZSJvVd/lQdHF6FG0yJ93j6JHwYX/uMNGMnMw3NzXF51ygomx2dHV2UUVILYPzPxr1IJlHr0+7OlRTr/JcThFjQhuzqW0MDKCaoV6vvKh/bLz6aM3kk5TMhLn8+QnoRd912ZX6sjsxfn8c/BlbH2sr39uYgqIGDlqlGdlnWdkkm9tlf+fUpK1VbXJDFc8GcAxB0PDI2OPZFbkFGQnVx6JPRwSMtpaXnCpcPges2f3AXejd848AGsyNenlQoKq0tSgVwkK/eVcw47I67vHvW/s/l70jYfHfK4/BDq7kcF4NyzGFW9lIta2NWqAXljeyWS8ARMJ2SpPlglQdT3SERbqZmb0E4UqCdGVSvEtiorLKsg9TDlFPwtseQ/s6eUgLwCd/xr90D6NWuw3qfaKAupF6TPqosVT/1qZlJvGXGUNnurr+7aj5TtwGe2HikK6j4kBeF84rZkGwiz7jlQ03o5vaPxnYkPLLTK75ZcEpKeHtbWbBxLh5j4veLqD12JGO+XiHL4n6U75/f+ygoDxIBa5Lj/YMyrHN6mpsKxGrQZF1wA8zh1tBzM/oBeCsdeAAt4v8sxeammR/UeKM5qIkR9xJMKT+9KLsk4xbnQY4WE2WD9j8x9uATkBbuAyzAr2BevsY2EC5K2UIwMNpZvJIFrbSGr+Mvfz5ZU3qaYkjj/OlV8q/0zk3Bi3dvolj9aoUDIxSTG/+AzYuQHwO0vN3gxd6G3pXvn1ANkyLEBhuYAfC+wLg/WrktukP0zg733eyts0hz9xZYgaEZzvUakSCdCcwu4r207IGXtRV3l860SlpsNXqfRrHataIuRVKU9+GZITFhaaE+pHDMkODbcvMiI4WKIS0v+fqsmh++eyuyV2H316L/BZZweC0km5s3JmBUwuHM3+derjz6G/T8m59+Lf0gGmzwH4hvPfkH/zhzIaq7QwrCN3qZvDI5M5TF2SFpCdcymnMuP9k0JDEQf9F//8EgVPHKg4j2TGRGIDEoPiosg+AUIntzTOiXuNvY58RiLLy9bXoYRkrmbr8Q0Po4Qcn7f1VjenbUdvABmn8OQ32wSWfcvMlld/T0uzynmRJQsN1jBK8VqQJpCc/mo8fpoU7yXkOVCSFf18EwNiccx/6Mz0CNJg4xSeKe/4paGrVFjLE5xyAbQvJ6/NbI48X1Wpjq2oLBdjsno/+eJbWj7KVEzyzwI4bQO4o4ujA8oFboXCOjg6Yh1LYIewcEsU7rcZOLcfNYNc0HBxPiSLz230DKi2erRxHkGgeoUFBZHveZaJOfP7dOyEZnaMOy4L6yzAjlTxUgkHk23Py0cKWJcE+ghatbzcDaTVRNwbztLsfaT53Jv8u/WyL3RHGkv+hgOz1vfU3NXw16vmCeZCS7Z26k9RPyzOwZ9sly50qYAQZ383GdZ56WevqCg7J19PWzsfvKu4c3wGSC39l/oV2czSSDRKoDiPjmmiSz1rJTJyDkUW5xDDigsjDzEKk0NNUa5wuJmmM1z+koMD4fOHPIjKvq5mapgD0o8iLGE2Ja46ON/oWKylvq6XkZwrXtEAUxkNtpHmctfXCBdmxh3KS6P7t+gftMprStFEWZ/UMyjM8hC29bYEVTOWbMv+f/uSzM6j4IxeJ0CnRZyKAMi5J8by/GDHTNBkN39M2GoYxD+7ME760OyYKTrBze/Fh/b2dvLKZ/gI1dMb+LDqCxt89d8MoIqR6T0Ddwts5g6tfBaAHzNX5ENCTCdOZuL8EYB/CukmnYAwk5CxPwV81jw5qXan1EsQGN2tzAuyaeQ8vgmAkNv/kFX0soC3ffTXVIgSqmNnB4CUhon+2mCQaGfFiye+tm1HzoZPX+vr2v786wAvRnC/8juAdK8Z4gKHjGpD3bJKiQp4kvoNO+HTb//aS3R3WFZx5K9hh2WD662nrlSM5QwIzuiFug/BR1f+5r30ZUiZpOHUbtVZPSyeGz3jNR0J/1AO1HCoFPwVw/ZogFvIzbT9YdgTA1LXx+oAYajLq881QICfnXMpwCHa2+qAvw7yW6K5ldOxEAM/TAA7AGlqdghxq81PzdSLnQowh//A31nZ9FvD31shuauvIAikFHRIZUdvk23iernqt1hEC8LyGvzbH9eCoSb9DQLWRRtmlaN7BKDK64b/d69XLtFbTCXjCGHlQAV4uvf01uSsFvlwjNm2zgNezv3TDCww2+LdsaekuqSIBnKv9bfofb5M/GHqaK4tgsnurP7bP6u2SLZ0xzBakRPukkfq5qtHFQHUktCtL9d1Gwx7lJziRwNP3iKHuVLDwtwYJVMdh+RonrHyYMrT7Vua0bdtGZAk35fIM2Tm1Mr7ycygoBTlIAa+zbjDkmwivDQYhgTemD7VnR+PPfMntvdCrKe/wrtwmM75sQUr5krAbNYB2kAFbUgFpWTLU7NjgHcW3IEZDOEZ4vV1q7Fe4OOVatHZSY8Otr9889OFbIvu7FtLI0iw8JFPc7Rds/YtQCyym73x0pfNF/Tfnq48xTx2SjuG4Xf0tFT8+3A+pKoe+WgPEomCwy29srHmziFLsc0rloIxaLQhsbV4UUwXCut4Cpqo8ucK7hPdn0HoNrgugO1wNFwEACy4Xm5dep3OfBz06U8/VshLb0RJ7YHlI2M8aCfVC39l73HwILhUCYIvB18JvipPoKA2yR0IHy1hfLGp+ZcWY/SY9+hjzDgaRSFj8A4BAm6QPwo9d98tLFicaAtZ8LeshMC7ShD8PvhD8MfAS+sJPltIf9AfBniHAAE3yB9j9o33HIlcxmEMlJFmnDMuGhPQAsL56HbI7c0w5kaacQ4liDcrKmbvd5gH04Ln5ISYX0yeAch/HAbLjTTjnHFRTsAeF74yDxAzA0IAEwYjzTiHElD4m9FeSQkSVBhDhwmPOqwizyovyNcsyg+YAtHQIkoRCXZCiiCaFI+LIwWt0Ah3mOjOE1IJ9jT6iJAV5u/LEzoMPnlownxBswg5kYiVMiTVsB21iHtrcgj5d+CQyx6q3Q/YzYwNA6s0mVJjtaTPs5JPYMpiVVcHSCJfg9G+AbkGnTAJRprfZL/6IaxHalb8asoKsqoELXrtJOlcwivZU3Rb8WYouqZ4xyiQOvz1SYXtJMl0gxqSNZPcIpSPMswZhwQptTrF4Jzi36RstOuMb3kyesB/p7VSoLnE2xSL7WHflPw+MLKnskVKQohzTrz2XZ/NYHYe7wN77DdhQvmvGAD2yB6PBGy9Sg8Ar2O6adYwsLK5xIbkiK3jO/Zk5B62jgwMjKCSlQf8Ago1l3jWm4E9bB0ZKK8E74YnWltpSJWj2zSTHEkqyI8Wk7xnq/3fvV9TTvajP+C9T7GpwbBESfIGg0OuSRG3Le8jneR6m7JmlrWA73A93JRYuefZm1JNkWL5np2YVCg5bp/VGPfRvvD/xFMXZq4ZNJIj8f9vCN5zJiZ/4s8TgACAwARABx6SMfMrgP8VPAQ5uKDHanbpbqoV633Q98vBDY9LbzMaVDuaZJYZ+6VLv11a6HZaH+u95/qzA3bqI7dvvPP/4W9FN7a8Pep2PHIfG9YOX9nc6v5M4fSOA9u6u35UbPUZyiBtDe3LOuK6+Xr1+ucM2g0/G30wKTDZNj1tFm/+DTZkkWDxBe4DZ8E/WbpZMiyvWWchxpA/bG3sGuzrHFFOqk6DqGF0MJqFkcfsZw7hgly73XLwph6yHn89x7xDfAx8I32X/N75mxFcAxICxYKWQiihHWEbRLOIxsjsQ/TojzHwGHjsD5I56Wdc0GH3eE78H/L7hOSE14knEz8euZFESgpN6qSYUOIoHZS7KcQUbEp+qndqWepSmnYaKi0vbSbtSzo8PSm9JX2NiqOiqTnUi9S3tAAagzZB+5YBy0jOOJvJprfQ72YbZHtlV2bPZiPO93lf883zk/LP5D8p+KEgoIBZsHo08mgzvoMgzIAZmYzzxD8VNRE7SJLFnsVlpDKKcmlgaR2lmuZXeY9ZcGydRahWZ/IxjzN9melMFieXm85LqQ2vPc0b58fWPRREHndu0GOJse6wLkgQjQTJpBTPrpHtbZZrdmuuk9fI91tOLRktHGVMK1NZpeJpu9BWo5pP21Ff09RpX+xx7/l0oiMrpg/0rX6KeGrCWGz+8Ox768HBzMH1HLa9x1nv4vdd+Fv7XLUT8EMY+1GzzwIqdgkzoA3pvgt2dYkIKGhAD8jM4IHpxoeEyapnjAcMTDm47x0UC7727WuAAylwyQZ7szTgk7XQIutAklHwy3oIyAhEZIDRHT4uLtxG4sQQkaqSCC3yQ7AKAXja7MW/3MxY1JKbF9b/vx9swwU61mWiEISbZud0S4wUn2HB6j9tv4MPFGqQNEYHE7JIeUiSTtkkHZwihIshdP+fwp/bLzbSR9Dz7XcAsyTheV1DfCwpPQGhQcDYVTGIplZV4UoDiNA0xyE2mXSa2msaaa1SSUbHuANAKfSE0RgNroV2yWUG9fsCx9kI30VYmGY4IkXhICtOa7kmtNmJmnPRflsQfpZe72y7H1t0mE5f2vnXJz+PJIWm2kZZwaZzBu9sZdvRF9ljyiY53fRn0m4Wnud1862NqMuYm+EpBWHgB4dsAJ+sAUnWQkLWgXUcBbesB6eMQEwGg0QaAoxJ2wFTWqt182D1PK3WpUHy40WczhyT73zFMxCtcKj4aCgZRg9+f8wXofmUxXIXqUMYgDz3zxec/kf4jzN4SGiQhd9YAEynS1ZJXDhROKMUN6AEMMcwabDb+ucBO3ouHt/mQR+z29sMcMlsy7FB4YnFChxQDQLiDbGac5HSjDYyrX0Qh8GckOdYAO1Fmc6TNjT03zLyb/J1K5T/URVw3aqyR3anmpd+m0JTAt4wEACIAQQAkgBmgCBAAN6YAYD0dUjz8t7l4tvPlybqvxK9AuKKQs2c2uy/oMI8+RopSdCQP4f1/bOqabC3Q5OQcvTUJ6sek9Qzn65th++Ze5fIQ3oYabhkDfpgdvm0v6vJ082plA4+3MOrQLCCfOClVCJxf5SDxRZm9HhYfDWceKfnOweUnsyGBRPcpI/BeVZtsvnb5m/vfMPGdy6pC27wzWt32n3SaWf4J+Jnk0/gQvhpk5MG29MOOFDBWvLSyl7Dc8Xl32PM9IH0BvjuP54IiaNTj5vzYBKkRIO8QS/WopeUAwFVyF1/FVfNiwYBE9lfBRpUnUTWQj4JnDyVgOgmIT4RtMqjRyMKPDzXM4uPDmkoB+kA8gGcA0cApABIB1DPzqE0gA622YuUjwFyPVFak+yPy7IAEhULiDCwJ2pzSXg4SzARuc6AjIkmKinQBS4RYVGJicnJUUQyOTKSCGCAJa56LY5HJRnyp0nSdjG7npSaJgmCFBqSDuWv0eQAIzs15PUHAgxOGt8C8MWE4MKV6c1QbMBNERbyIex9SuxpHCKJ6J2lQAgjIu2eumtm2JDfmJ44JbFAW6/FYVKSQZkvJJM02FpU1rQ0rEn8QTHBciK67MSuwMgMSDBXZ+TnS5W6UDSW0C9X9Fd2MjBS59QTaq1kyqHdBQ4aDi7e49wp6qwiPbPpDuvzbfLeZjYsePGhz+f5MUkmi8nLybRLVOWlnj/v9fqYumQgxjc5pc5byNMarcoVCl7v1ehZfdys2cSYlRoBW5ucyL/TgWcICvbJdhBM8RwPyQ2xXtwG78LKFK+63SMh0FmhHiM5bvHRMkPmGRgIAuY8LxkN0ZRrxcUlAxgiolBuqlA67dmJAsQyL8bl0dXLzvsGtpY7fB6Pf4oouHm1lKavSrUlOgO2EqCei0PR6G0KtMpbRnwkNeY093tQL1p2EWumNutTozoUkfism4wSoPJuyWNNlUEw5sQVpURJkkvTI8dy6T5GsknticZiUV4rKYdaQSfulULeyml02Gm34zhFPaWPkictihEwGOTBbC1krJykCY8RYfYxFY2gzEju22aE8BjFRHriH5fr92/s3TeF4EkAkyF/c7cuyYz21lxLpFeV6aMIjhaWlkZKRTIHbL0sjQ+82F0+r9D8mgqDJDXx6pBfa0JgRHmocXoMyi9d1RFpXLoHXcxIBuoSU3WNDba5+RcSr2P5itfb2G8wPB+IgHNHv3z1RcmSpeXxyTlmp/5BTakPGpuYGCvwSkZodtIyEjfpIKrRUbvViuMJ8k19lDxhUyxRLyiu68hDM8O4kEqJhSOIxYPUmd5CptkzlBWks/s8foQLeaYtJDS0HrU/iQc20DTt9XaMNej2VrVTswjqFa8qzh9H+ZKsucVEfd5NCktXDApcOv5CKnWn+6YlWD9ff9gePvHowzrI8DZNC8K4dPvSuFgiOA1QbMj6krGS28wDYHQHBN8KXgSOZGWFweFsQy+0xwvrZG4QElZb2o7k6RPe2qAoiFV9fHwXwJk4iwBW5eIbR6EOvbAPoCZhXKuZB1DtE+2bICfsWQvi5Cy4hevBWAKuA7XSV735ocqC0J4qFZJhq/vs8KS0m9xoj+eoXP1ALbX0uSdaI5LdWjztThfaKOHlULWfKw+18TSJ3lBSGg1yGoXLporxQCqLelnO5FyHQuC84IELBoNDU0w6CzNo+kgrVHamlEPlKE7cTbouf8L12vpKGiwg/JG0a7iK5DHD+577e97aFBZ5rV2aUoMu1MMuA+7DWu20W4ieVCJR5Npux42FtIOm7IrbmMjzbSWFODQXnJ5wMIvVsy4iJtVjLcgZ0xVuHzZpdeRli81hG+rGt5YmaIEt1fNrnaywBuxDcCZoWiL6tkLvFimLb0QsECMmBMVt4Ctm+DlFaNWvhkLxcBaLAB2pPiCgtrUoTmLdQ16wzKhDNb6ljDke+cfn4t4zVEXKzx7H7YHsZvJFp0X0ktvtbBsXymAnpxhAxHwxN81ApR6OAx9c/rHKFIj3ndAIp06LLKnSiKULK7Mpd5scdFX95fWqVjxowJgQgncLYKYSziI4s+90vAqxn+I4zKmGoIYYJQrGgO58Wu54bLDBHsxI06va4rQoMgTFK5WU2uHo+izsslB8rb4tRLQ7BRMs2YeIOMMvZX42+t5seVtrJuKXjLGQD7tYSXF9VkbwlhXV62R1xjE9/DRDvIJvQdSD/dx8R3yfKLgc5Cc1F4bJ57sWz2NUHwm3tK8Uwr0fAJNCwclRzDnk3hq57bolhBt0tqlCir0FpeIqugUqcnTFU1gO71mbmD12DPdDYFz/bDIFXISAidY20UwG30P+UKUgRFjiz5E5TevnhgbAi++oB2LDLyCqCRAO65F7r+ctjwG4xEpWNkIKO49OW43PNL1L1/dSo0Kb9ExWlcvtzHc29WhN47reXmI7r4/EgAFXaFlxygo2rtCyQsuiIIOOIXEhZruAsXmwCnrPOHgD0a2DVb8rbScJ+G3hbafdClJVgEYbBKn6ErKBAd8Za+4MyRLf6nC8FtDF4zi+kYfrZrGlfq80L5IkgcbYh0GeDYpgrs0ADae1YToDOyVmIWQ6gR9++BEfEBBEseROeOx4zOJ4kZTKtIArH3O0rdbkjgQEFblk1f2pptqNWY1peRzfCXNs786J25O3JRDLpKKDmm23mbSJOV4N1LHftgRVXR9YQ4punbccZN1a13F4irLT/PHS+0QFS7BGLn4ufWmbquJCCzy8WNVYx4oPYQc23V5XsSoyisB6/KWI3DHPMZSpuFfKF8MDoTjyoK0SaNpMCZopJ0VKjbz0I5xM9zgZ5pGGwZJ9bPSsqGqld6vB9JOAUnj1tyO5WZG+IkZEys3lf1J/OPwMBxQgpiGIVU0E0n/WI1QtrRvB9Q2jIpHMI5N3ltaTum4nWcTc34GL4AoeQEA/6xV7Vy6wqTfCE+oZ7+NEDAO/6uvgadh03he7f6Ejd2nvmXiD87MHSTTNQ600x1TSMtx0Ob7e8ep2Dt7oBokoL7tYO1nG73Gxojs8+KSCnFMFBPz5l7Ua6hdzqgGgSZeAOANIp7A7RorBKNIRspFoCEh3S7XowoD4rUIHKrAJXXNUTfCyBUaiHThzJY/HV+q7Sbi2QbFEVcFNcO+Ms2aUjlbNvef/sJRnl49LlNM/1KOuAw4ovqAuB+AyL9QjGif7fYQfBoFgA4OiBTj8iMJ/Rao3OPkpRhJkF8dhLgdZsVp5GsVQmk/WioA4iR+H8qOv883/Pe8WwkuZzBpoUbs8d+MVrbXG3typXECeVf33Y7b33Y6Ot6nBzOSVF70nQLxiWabv+Ljn0sOv1u41q+muAWr1J/b9UeeZV0OiWw/ZOyDF7fd1W2GD/KfBaz95VvLbf2yroZ9UqUhQ4wBpAiaGYO1tZWG14Hxzy/WlZnYyuzpuApdi9cnZhzd9Lbn2syE1VbJQIk+tmGeG4100FjqbpxIjrVAP7+GgXbT4fkHbzugKVc5wRuBc4JnmK/uj6NxYaS81Dou2Lt3c8cKVAzuOLrzWXaHuFRVokMEpG4CUNUDKWnDIOqBlPVjHESBlQAUiEtFhUFEb/fOcQjg4zz55yHGtXRjdv1e75djQ+NNmBp89oN1+uGXB5WoHdCOoDsMLeQw4+t5//D4OVVF4XjMyP6XruR0fQCeSaGtYwkSbfb6R1ZNHfucR/vN//O0c8YODEwL8MA04WbAnVADCCDkljquAEf3cTekBvB3YkjZMJSnAszaHrM9dW7iViKq8CuQO7WvTOFK8yv62ebf10qV7Fku6NawCcf/rx7HxgiseNZb7wdeKdw+OdbR0wN7qW4ZzBoOzwhAQa4gYO0ORxpZnBIzKlJbI652rXceyRkPEqfnLaZ5dl1YdKGXetTJDA73+vivDEODHXVrJRrJLHgeRp+BtRZiGrXHDYegx2zRu9xUwAoMRRhhhhJGZpxiZ6VtFaWFc03MBmb0xIVQvnASIJ13nWNYxgGgt+pW//+MQWTqgMQiafKxe8/LrAHEgvaMm3IbOOoMTyD/X8P4sA4MGBx5RcBDBsxDpObI2vMqpyIq4AEsG0OX2iCGJ7+0wH236qYZetD84DtASJ90xuRqZTSf3fq67FMjTWi3AOIAky663zh+1t7c/RuFuG2eM0xDFAudoWUJNRSnqGGjcAkXa1BqWUFX4nQXbQsKzLXLrGro5Lsr0fjhl0TDX1gVoCau2OTJ5ZUGg/Mm++sVy6TWP58M2G2l7RN9eNV4AGzvHd/3jSUlWoZxPjP8LsQOmhgkmmGCGASaYGNEeql2+XYKQkuKHbm3cBOKLir0lZzKwQYZKkubd2NmFEUSH+zrFFx6lH4EDRkVvfLMfGuSAPIJl/TMIKzXm27HloYK1KGMNSqiigpvLg3rqZL3ZuF5aN5WFpjwrBokk0iaFfQpFkaNcLR+XNG4H8Z/DZ+FbxFY7sXFRZbXEzQpzWvhTc+3ML7bbxHvO1r06q6JoUyWKmBsAzhb10Vu8C7NfiW3zzpRzwDM6lTRmBcfoZLQRMsIixdnJIGMyP01iD9i/KWIvHPwvQIlozPHt+8qhG7h04G1Vj3hTy4Grd48+neucHJmQc2+59uar5MWZ8nfZRhBvmb5UPhpOYdrKpowh5gc3/uhpue7klefvXy5F4ZBoOPLMJgZZ7bUek/K2ET1Urmk7nCWaxu1FqpqGrYGpMZL82KUp1TSiuG1Sv5jRCY5Fe+jmRdzlZWoyXyOB1fekta6lBRuMnbsu87mZ39lDVNsH/3NvahUfDR9C7oxegDEdrYe5m+4aYJgECQvm7kQVgEXauM43AFnQHgtHXXPPPz6TZMWT+ffQVEUAUpgwEDWclBbfnZfC4SDStfwygsR7gmkqKGS2Cmb20lhtR05VZr+/ZLBY/z1cgeBzWqb36ZHpqpjnNrzSCaKeePtoNGwQQcIOEhRIuJPsboEdDouWNmtAQEkgX44B3vOpPIt345cG9PZwyRu8VgfTvzpQB99FLILwhBrg6I+dqZoUCRE7fsd/b+I/+pitzXh6AZWxXVrUM9ctlBcYqPwLxnGzl1cVD6HukboKlEj0S+7ZrSMF2JnOYR1rZOt0mJSANe1LdqBcf/KR++KkS8n2ymqOt3kwkkYr1qKEFSigFSXcnBwEwvpzMuapeCbkobUbqtCSZZ2BLQjCFMQrSkBYiWBchOGQUrK4IeEKZGkVja8p0HI3gnd2DMIIbtSeqsIxzSF6WEiiUEVRxDphJkndeXnuxRE2j28G9TUJny8xZArr7ZSn8idgga9k383VCyLfrBH2A8rJiU+uuMDfg0pwqPd3CPkmDmWh40Q7uyVXOzN/NmyG7MKzuXVsDP3jmNvtoi/c6lNenEY/1JIuXI+UKlFjTHMsLVwXusL5Gm81m4Z35ma2pvpOaK4q7ehILaoFsePiIzMpCnWHChuzEu9yFAWQLaoS6GiDLWUUhzqjPO+7sxDQxMOZAgTxwz8S1uNkeTD1B/E5vatRH+m3m4vUYN552/Ow4MMHCNEy++9iu1fPzo5Y4cp5BBbY3nT2nPGjpliiSWQcNbpc7Krksj2qEgjK6dMMxWG4QWmctGhqiQyUyCWIhEGS1qKUKO4l3xEGfUafUgGMoW5R5AdJCg6BeWqpQV3RRp8YGCgeK6mV7eV/mOSZvTuJAH73zslEQyUTTW1Xj/Id/II6XJsUG7X0HkVgoi9/IIHowqPYgY9jOXZgB/v2NMtI1xSiFI4j43w9csZyk6N0LpTI0OaGlaH9Nn0miEEAtIojgCSBHaJpKr0OdwMBwJ7yPFj/Dom1Aqv3r9LpE3tZ0zNhGmLrW9Q+10gj8FZWUgU11avk9ryVeT8M8QoyrDccxPWFHnZG6h36nnCH0uSjT1NsnIjNFaccr7pC41izeWCWkfgChmXLJNyyln2KzuP33Kbu0tVTd/ge0mPnLvb+e3EIm9oALbRoBsp0jAkruGnmpvCSy92BdhbFtpJ1BZ9TthVajYT/LfZX3xHhyXh8cYkKdf7d4+LxRWXLuf7IYXG5mKu6x8XOt2bZCUaqurmDwXFpxZswlUYQU3ZSr7hvMDgVarWmxfnxs6UE5S+aS61tYf+ouEi/iUGAkJw90i2qOKbjL6QLV+BJjiPClBswzUzS2XR+tj/NIon6QGp2dQihd4Qm9j3GumiWky6YFILHCQp2J44xDOU7rIJbvu9Z5JfTUXaSmkO+jepuOyqLji3UJsw+NTSkGm4ThWSUB1yNvdY6GlOMhkJiekg0YYdTbBfpzjmn5HMpFIU4FgyOFYZh8XudTs82NWR/OxOouZiuq1usUgbiVVrPkp0LQTUMNtc0cuWg1QyWSn4UxzjkeVigacquy1+HVYkyxhWlZGQYoAOpFbCbkuy7dPxrOrL/IP3c1ABnyWpdyuURglWHQIM3FHHwbh6Lj4AJ7qNe7jHIqrIfj6cH146FsYQxZvcJQzfgVscLnEZrdn5e26MTJH/Rz15fF/Z+hTI0xEBPq3LaxEP76vCCCy3wIwgOMmSWmTHZwdr2kZi9l595vqgflQKKUC9V3FDZJNLnZcb3bm7XzrGNf2QSO0MIUCAnYYs6dPqPJ8rv/7gGkvDqU/QTFDVf9Pt/81pXDVcDgWuAesOdJIMvJmqq2JI3d2nTEB7+PvP48+7/fniXieXN+rs/WZqhWtAa3BOi/mkm0Sm7FzuwqoDGnAdAlN907rcESheLu3KMHK8GBY96icWEw/Hm2MtojaidTqc3GNTxm+3+UKSGq0HBs3bjxudyLGxu4025LuTvWCEPeTstJ38iR+FfitnihOIN+5nfPEzTL2Q67QfGQwk3oRs70I4+9LIHY5QNAR/7LDhLgdH50pNjdI7XER64lnt21jftRjNBRIHkkyT1AgFAP5y3VbGBiBTy7cb0K7EoeCxLqh8saChu4WyrZTPJVW4al2na/A4pfo1teA2gz5TEo39zbNX1TlorojDs3yUnW4hIY9e1fIcpshTqwpmfGwNCWZedtLWbrrpJZDed/lZ7IZfEaFq6F9/Ypcr3r1ZdlwLdHgzScMzPLMT+uifX/vO1rcWoUDgqCsIvjVKJc7nB8MBhtYuRamnrZcgQLFtRnhMpGvY6rB2GpA5NgN+h35JiHh5SdUunJ6EZ9kFP2S4EXxVpC3zzVE0MRkepgy6AmfPEiGVLhprQ9KiJCd+VU3AjKIOKImeSprXJl7BLECz9B0QL+HoxDEXOgR3OF515d7gM4YM5q2qTGq7PGVrD+ZyEJC+rKa7rmdZOUf/C+Sn5DBEMQuxKpWxEwhUKoQfHwp5r+TUJfWnBNyQaNHcFZSmVkOKoGQJiXKGuFqOtXK0jn83lLDB3S+MKP9BqmvqRZ1xu5M7csl+r9yIc3sP5dLNwehlJRkbhIlWYKWikXq80uM2e7u/xonja23feX4l8ICJoUUJuXPnh80k9WDrQ18Nptu2GfDpFEHegH7eghGUYYB8rwz1kTJyMs+sjvbV92dnKlGmgJiIBRSDY9AOFhwbiDPF2OZUmPlx4GCyzWzr0euYNBiKUKpm4UZDySigLlHBb47v/lrbI+PoQ6m3Sobt4SoH0q+RuXnDyZMe4MsdmeKOG1OlYJWtoYHfW743odBs95Q82aX2JkE8IQqLrxwD2IWm38G/As4GF7rZZi8yvq/mhjvQJQmuIvE+H1F877YoBS71SEY5bVraUK/dLVfLhyvvOpQs2Rhbn4qViMfHh0z7M9maoKO2UnByb9L7x7ezkQM+niHWZeT3971Ib2kljltWMhlTMXS6lRLKU0orreZtxRpXICK16Tp5hunDM1T5AxxGMCQLewQDa40g1e3Lt4ZTM6Qk8nIrHr+HSZck1zfWlhYNsrD6UZM1DXxejZCBF8oSXVtK7UyRNz0/xC8uDvWvZFVmXYqSyrHO+X5Gs3eOsZmgXg68jJerUioSk5rp+m1DVh8WKeUARO/VVwVqQARq3uFLhcbbNRxG7G9C4vB08rczqi+nwZYRJP9JMRI104DR5tMPduoRiETdwCTP6nWoMw2lRcieN3+rs9cpbIpT5jljU9vaDQx0zu5Esf5nszW5qJ+3wfUL7MUSFkUErlKzw8gQxXgJVxQFIAXL0bzMw2qWWllm2FwKKgkWTO8Yo/BzPWV6U72CLSj20A+ANp9Ws1PkHFyvYrtBgWQUcLX1vzb9gnFChKcqyl8iTb0AtxiXpQOwqTiCuwEBd9kYgsFlKqAq+luxUBWo5SlF/UvMGVPCcQhqbuiZSvE/f4QKCOKEoUvVU6zYo28GXlVtQnqJsRbkN5RbYjwJQnkzcjJQLjwUC0TS5KLQhE8YUSRClMnxQEp4yg4b8jMMvmYPCCQJKihCVSgE262WjrwExXciQ5ZOV8Iy4RnIj1OzKvOY9BgP2yPlIH/dHKZTdjjHSZlwei+UWV5sieuiIwjP+xn3q3hZE3NMjVVVOYrZiuvts7cXxnwaErEdrJS2rb6mWSMnKzlqOMG/q7pREzrklJ8X6M2mK2uZXtOv46fZUWbtZPnEpWGoQT1gsq2wPUZc+2TbbuP4eSYYbpz5p0C80rrlVT/NA4+xXAWJlyHnueYoHHQtjLrX4ZpCPiXppi99vqJ+am0mudwf7XC69pTMXxdZw/r/toZvctBKCKKbI98WdHYuJObf/7OFYZUttnDksNteqqvGCTkgwxyqyGqTqaRyqg7k9JBUYLviEz0Tod42n6ygnf8QjLTxGRXVPHwNBn2yD/n+GvfySe6e51cN1WpXKmOF2mW8iEsPseBlYTKzDPZVYgrzEtg0T/kPAMhpxGeuU98tC2Mfl0LsY+BIVw61ICSAMmBghKoKon7ZJXnSRhDd6Ik5TotUnyvTG9De/4ZBaXRlJwuhZB4KkWt1JaR1o4yw0cGFauHKRV1uiEex4co1JgnxnIt34o9cYhOdN64PhXjLSmnOhSvXphKDD2G8nBcPC3EheFJdGvbJNyaQjKEmEvZlJEpVGJIfDY1ypyzH29WtbJcKJTbmVwzk1KzIzulIlqeHInEOLKSIiBpdvSQWgMzRNAIoIqKbhviDsxsQg/5rHtXR0//+0WcTBSWyz0DW3TE70M/PkFCOT4RR2eMvyJ0tYWns8sgwnsdL4+cZkJn3EpseH4oLNpjlyaa7Tok+JR9cQ4kVsyGWw6vIVvvOp2NG+jIGrT7aRP7e1a/hFMTQ16InXBRR53Iwh3DpQxRB7bJSNRIiIsyxeS5Hz1ORIIoyBGLZ2UU4VCnQATbZnvE4aiPbsChXXIGQturejkjf4TOlYGpnb2iw+1dooYaI8Gc8giPvog/E7WEyqNnGaS72PoXYyir7JNoiTg/c5N9M6dYcd50G1EIhj66P8ipSuj/RIKyv3z81vIzFcPLx9+D2r54VzTVqv2ZdgJqM9ji0y0FG0tKuX6xXO3b0NKQQVzFVYTwj9sX76OHLkg0qzdjxQXV2DDO5c61+zZrVgUs1Gukuvtwv7RJvU/nAvDFf5PLzlfd+WVRUPTk+XUnBQzDUVV3UiPVBC5aLC4hvC2hCpFMXYbA2t1Kj9opMwO/ZgQadZluIKqnGTn1ETAMUMQPM4E4wxIWwYwWOQarOlWxzblmW5biN5mECTjeyRDCH5ULQhpoW2GGmzqcWkG/DTA9RRJ4ldvmGun82GVk0fqZnEEkPGbpMb7eLkxoojRYvFkSYJF5vxcKtOSDoy5kXrZRuXBCt8NxEVF6jkWlneCHhlSoctsHiWsBpVtFdcmt9d8n2mUalRwyNZhQbmKEeKv4NYvSsgnTOGeWXUyokcU9Vm+JBAmATVK2li0uGw0zX3RMXsE/OlGJLE5bdNrWAopVzrDWyaGK6Puxri2RgPbiRRRBw5FFDsqxxH4kj/JqwF/VRoQ+LkvCGw+IBgpzBmkOm3F17UXfuwh9+adekm7dPL6VSqjqIaE6B8RaKd8/35FOkZUnoQQVrd0ZBQQItMzEyxMU8reUR78y/GqWbKOENGDAWDJxpyc9NfO/4zg1zhsHutjKkc5t5uSEp7QEISiJQ+Mkpr+0Op5qbL6IRljN+1qOsl2usi7IIlmRTxQcfFen04OfVbWE0KDoWesZrMJkR7Ceo/UB0hR8y+JJlSkRIMcjYs0aeoZYUgRPAr0dZ6Cep3gjYKjkbzFLHrOpbzG+HnHfPFnT0U266fuVyDpV1K60wHzJsK+0ZZfG+egZn7l8Vd2hdMsufpm8dnbnTzCl7kkEU/Qsj2ZwuAOShbOqly0PIYY1VOP3cDwQaJkJAhjsVCONxYuPtLJio7WRuD++T+jzryO37RuzR7q9jVxxqh59yGy529vQTE6d84s7XW/OBJ0rbP19n+EION1/c19FIHgCHb7QqHVAnZK/R0YeaR77ssRv2Stj+1OyGXIPCCxzyNTQuLt3WqBlhatex5ysITyIN5aboYyeGJKMYxVTrtJpLuNmTrWBocSo60ZJvtTU8cz5nMG3D+KkPy8RWimqeIOb1NOwcJ/FyMob7Lw9tB8JW3cnAf10byTTUqh9E4W9m/UsXu2VNntUoYhu3+Jfvgl3DNNrJeDc3icdxBDgAMFB4UBhQKAgIAWH+Q4v8iTbRCHWEJGKl0w+1i0SF9qOAp3fKnn/1fZbbOXVF/GZ0w9c++9n0WG1Jp2ynFk3JwrkX/SsEhvfDnm/bfPf3dQKil/OXpBdiXvQe1QUf2MAPoKAoJrJtj5qWSamqaEKMQZJ33+Tj0TPXPz7/1ksfWx7hzMjvAAmdMxkrsspv8p0dQCFdCHhQQZ+fcIyxpr5w4fBycdoklduD4U6fAZX8UwKK3l5x6qmSCPN/z4wM3qbhr4rJbHEzgbee2X6nH89y1y09OMJeSoEAlc332d31oY9yUWW4KLSqhbUmNWIVrbA/cUDtBPi38coPCBUMQQv9ac0E1c4z+OXczIOX/ftgU/jZzS7VYdelnaUIW2xyvwzDhOZxQkXIwgMJtzZnVJr+qvzha9U++b8/DsheP54C689qf5hKGwiEFw9iIW/GJXFZGy2ejhy0TBD4yAXDRnmmcXeAa86gRZ/nEmKlEKqJBzjJ3Sc4KDCFzjBhNZAFZj3fZxfElXOd5RizmCMGNEUUB3FMI4xEUrPK0kezlOPZKwcwHWvXiiHGmi6azPjrw/ka9xiw2YnUa6SWmNeG4X8MfvDJ//UhIYInMvOsWQ/26EAnNDkSICCFD4kgvmyFNGT1xJknhjDJB6xrdwXIzCwlKcE82ov2J1+qXcc11nvTchCrhgbMrLZbG7oE+D2NI/DZyM+GODg8aUxAklKXXuMBWI5Q58PJU2cbeCnaTGBDhFTjHqfeLCimvODtIsHA7x3Ekuz14hiCX64NQrwMKTbOOUv5m0cMiHQuve9JJh7R2ER+l9tdWtkd9vhDjmIqf8a6F5HkEZmlhuMagFAXGMD/qqwIiIEbbRzkD5se4K2gQNSCNIyFOv7GoyrnFGHY/ZRsTPeSZrETYURIVWGNpwjSouN4aAyuLL2SG0l29GmXLfNSb7WTjfjVynRGuOYr4sIrDO1KJhbmIVfPxpZReoM750im5xsiNzEdt/uAD+Z0F4ZuKMOrR1lKN8dYgD1+p8YXHqApmO8Meo9nu1AeDS5PY6CjJSipCWuSGG0XINDNRdj9vaOYPL0LpuJslWYTZwptRDgcO84A3sv6qhDfK/v+52gUw2uEi9X3HM9r1VakWXJ8iOdudLwU+RsE4TokfrPfkvbE4OUqde1SwBN+H0OAvLiJYi114EF9GFA/jF/h2klPc4ULYV+peIKQlQdm0rWfsOPqIXOnzRMpOaK0NTLfiv7QaC4ZisjNSXbmmsnv0kSqCxyTpwkxh85rOUOJZNoDF+bx4s+52u+jsvgbHgAwP11FtMTFhprdTJpFINVkWZ5FRqxB0xaKf2Zcp06CCdKDsTElrc79s0Wo1mTONeqOFJxDgZDyBEQffErka0Q7Y2kn3YWy3htJgvW8bszzkRV9dCN2CiOmXJxKFuj2XSBc7FDoZJGKXKEc7vV7ez5+7qIpTu7cyqOCafLhgxn4sUbkmX+129r+c2FDoSCzLU0G2eQGcNIkIekvkEtAW2N5DD+D8Fk1Mg6d921LmmQTy4tx28hDhOyPrjg/L67mITwRNO/i8q8lDk2zygpulu0a71JMXwVIJPmVMHtES8RdF8BVaYICSAYzcIUxGOlBPz4OfmEyyltujm+cCstRHrxInMA/iN1mw+TffbEGm+bOf0vL63lWSkVEgYsekfe57caPptcLYZv0qqKA3AtIagCa6s53/GII1gO5uxRDMDIPGaMrC7sK7HEeTrCB544mg1yTxnFWfB0Ol9vZSSFg6BVW3lzYGrQ7dasFcfs/fOnPHiSY5mCsFPYSoLykglzdBQN6UBfAnK3pTvJWvkgPdOC/hNNisnHf1ybx4JnM+4u7MQ6A+sl1eq5B3UFxjJDPfTlFfHPgTh52fbW1oBWVZ4g/U1tSOc9Nbqgq7QNaZICTWbkNdjQSbDmJKl7bT3JveJnJVjdasVKvsAOeu+4CKWcHt9MlKCiYP5/kFkO+MiZRIBExfoHZoLkr2jQIZOzzgRfH5woz8saWWirCvjYx4o5lSYVgEQwYR9T+cxK85kOXTSjkc9mhWFCMihU+XnK2PnlFL9dDGeLBvmWnRfK0ktSWH9aEZF2cqLd+8ZZStrHDBJAqorxFLXwcDIzsc2AreWyoFh5cSb+sdpXXnKJJGTaT03lepDvZuHssgDYSrHcwGmbn1HqWIKNqQQgVBpBE9wuD1B9V7uiRIbtkbCOe6hznTNVkrdKtIdy60FnkcaNDQ3BYaUOtXv0MjixYy+lk3rV4z/2CkadoiG0wBeOT+qFl7cnx+fnyyr2LIkeBppud4219vMjnKdC3d9QIxcLI38BpYtYJft0Gnpndq8hl+7Xyrciiye/BQE/JhiMKps5LLaQ4TFEwPeOAPM4bHAdNs9Yb9JacwUyiRZde44kvrbjOoiL0iNemIMSKWsV0tFkdoRXrSZCuYC4ChRvjBQ982dhiNJrsFkX2mtpl/z/Vfdng1ACfiihwgcpeLc7GqAbyh48MiRvxc9rwYi7tw4cIoue8pbkFNgbFLE4s9ZzAEBvwqjW2+SNOrDPYOkQsoViQgVz4nD7fnEEIXf3aqg+AQgbcDrhOKemOdTfHzv2Tj/GKtQrj0QDNEdyuGoMViHykB8hQR3Il+bEcYfejHXUkyGBWAHokLek93Xa5HNdTXUaxfOZL3WHZlsx1f0kPC80RTBYUAfpuAHBRXq3jcQvb7aSLV+OqAp7yy0P61sE97wdw3Ze3a4gHFaTfJxmkpo7jFuuVnfmne0QyR/fmGhvSBxZHbY4mGLAWMRvqlSjlKza/SEPivNaAr4tq5mWyvZoEAWX/f3yQ72rMXd1t2Eq15HFQ4LursF5ExspKyxpELxVLrV1yz0/nXNxslZ+cxCGjud8eBKsDizYzvb6VwnhWznnoheANX3tjn6f6VM96gNTcPEHFgDWAMxWFIUnHWokEYWf8XUpf39ZbLg0+FBlbq18ZV4AcABNHc2e/FOIuNbmtxQB3D2icMgGGGWDMLqeKVTJ8Uj4uSPgpjb7lqu8s4rsWju7azlUjOOUBVgEGiAo4m2o4j18elRlfCWm3qiDvMo78og0hlxDbMac8QgzeUyQzuT6SyM+LZ5cbdAxppErqMi9SmCQaWbgvNaBxx9WjbLofLt6pjFM0bnJ7AACfeZY5NRUV4DYvbV8+URnZYzCeAO7/0ZOtJU9WOGW9O6NPW9M51gzojxAlVTloIuLbBVzRe8nGJsst2t7ogd3HI/OpmIE40X1QgGhmeOe2UhE7cgE7sQAm9A53JlqA+MgQKAx7uqNZKAael26FAoqVSHZAthQA7iqsSxuIcVIpStnJH9JZzg2vrjWVIgsCsnn7vd5i3C92EhmInCCIGj6Jgq98mY8MD8/5j7dZix8x7NIBHJVhJLJzFM3wrunH/4UwjbXkklqzdojExg3TvHFb3+HoE4vU+qYQ4bj3X7YTY4Uhl3kNu3xYLIdpMqs0wh0GibN7Gl3onYOhgbfDySjEh61jUkfWXbmLQE+CPPR3RG+53cnQwf8D91kuXyIvjg7dMnYKNIvhEC1xSeIU8tDpsGrh9KYl7Sn64fwTmUs+P/RNrxnw7qkJZ3RXpkKKaDVDkEQO4Bcoo37APMf56EjWyC74Svfm6VREWY6VfZBWTJNMoO78SCeqt9CCktcnsxki0CeMXyNgDEfpcCWlQ667DIWAP+K19f/eTn1U/oHI5QY/yCwrVwWXR7i0WCjWFOwnSLlWObKDTheKmLqHxJkJRKVBPGRQ7iRWbOb7cGBu88hY4gBL5TozImqgjX+zOMlApKPt9yxwubMMXCBPgn33ilVrMw2UQb8xnPVvrAIynCqDzuVZ1fmP2e7+mgE1WpjTvC7z9WU+vNtkv/9v+u0BMbqR31WEZf6cpGX50II4aSMQRZ72+2QWEeZChjKqmrUfSWUZLpXFnVQPrgfe+cAMAOLVQIgSHwfy92Zx63qq8YZYCIqZCtiq/7uNEyO94sXn7pUpZmvPPGo0Q+MdydDWOQoMg/S+rtavmFi+BmsfFmuuuc7Gc83VPNF+em+EAMffLJ3KombotjzydpKI4ZPDT2yheC8DdA02cCmBHy+LsaUQT+zqvHekAp9sNGAHNl2PAKCx/DmgGiWJTb3GUMMM/uNsz68NMRvApcULfhIuVeeb31bhhqdq5dZyDRMYzf6OMCngYIpooFIuGCSj1EWF1zte1D9LMgWJJVFprwYk3KMcvlw6vpzzvBXlF4ij4l9Y8YQdxpZIfbGDRibWwLPkeRG0nDv3yE4V9Ic8Y++GAGw54QMMBB/MdG6b+xuS1list10B5F1d0/HpwW/nN2nmeNPLmq7K/cf4nur351EvHnqJ+4PyMeRRU/zQXi6uPi3DbDOV87Wbh1qd/WOsljjOrAx78jgAxoAkYNAhrAQHQmM+/jtp/qvOdHpGho49U/8qx29T7ieuJA8yGn6a9a268/GYsYLekm47nvQpz1ata33nert30bw0WTrBwAgMLlrluREVOBFeMfusu5oXd0Rtq4cnPbTWzyfObf7OPc2Z2xx6r+ujS+f2g8nnRh477R1DN731d2PH012vpu8Jv+QY4AihVCUL8LNXjbW9uEKWPlnPqV19KFe0hdjCe55n02dJNqKVU/ZG8F0y+K//83sQtV1X04lb0YhvSGEQP7nqUrxD4J4ZQttvRB7vnl5IhIVERUumE4rI5+nFuVGplX7eop67GcEqHS98vFBn89ncxsUwB/47echgBM1H24jqi3YNWe41rhljFNPJBoNRFBHejtVdDoRH766tGHmub219U18hF2SzMWPIavC8Qrbt8vlSqFQL6NSbkwr3OVHaZcxABgNAoCaO+bDayzfO+wbN1HIHhBlVl4ebKwtqN01N78Rv1MV4Xjft4K/cH3dN67tME//OGQrVMH0E2ieB1JQQuKGiW8y4P/OHKn5zNwKEHJfvga0uv0cTlc33Q748A6VDQfEAu+k6hA0ZjFCPAjsT4WB8wMYJ3AKQQjAVxlSM7xnK/2Cr6STzNaCL6rYRXT1yweXLo4faZcNO2WMuGH6UOekWQp7RJNxjcKr+0OMYf6/P/+M8va3MIAtNUDMwNcbCSjsdpOpncbtXyTtCGE0O27KKYjcadCP2EpNbEUaU/FcjnLfuvhWs9FiKUAXJY89i3P/ZU8q6sTeOx8dK9/J43OZTrAdkj7u/rs68OVKvDZLPijh0FKh+GcqsQypYjlzfH/8r+byPBoiaHPt/8iP3030fU/F3fncrMZpZUINhFej0g3rOOh3EieqcQgpTMHSbpL8+md8ICvfdYM9AgwpOf6rOnf9ZGvTzhiBPYpWACxI8+XnrwR2haY6lJg+U3ojr/EMj0qnXyTx4w1zlXFry0YUwFVZCiM15H/dhvF3z112NxduzcjtdXR1skH5HLsOjDnpZq8zdBY7la7QWjfLBf9QEZMCuW8WT9oGVcFYpAARvkVb+7Pg/gUJ2+VP7bztLDCQQ0DN5pkYv+LoOgYljKoch+QE9Tum4I9vvZWycGsb13ZMAjBTcq4BFFFNWkfFdoCToi5LKqpdfSaXsNzUNqZgFQ7WIzKxaLnPFYSNOu8WtZyh6lh1RFzSJlWI6YF/heklRHW2HMRtvbKOfU+G2GZ8+Pd9aPgOtvyyWgInotB4OJOv1mVY4s56Dqh6C9JCWYcxXitP0fq9IQ1rdmfmRsYyOgSU8MBRLTHBgwVUkBBggCqGsiyZTZW6lDd35Bw0K00qv6mursEbURNN+Un+RcLoh43N/iD7WJdZDJHzKE+jAk1ac15EypDWeioI6zqChCEFxbIMMDHWVW7eeVq085XPwQLGpiFD1VbNZp9VU1nf0LFz8a+gd/d2JDgs1vgVE+PPuMwVF0GNcCG04EISIKDiKcSCTbl1K9VATTQ9YQWrp6BOhSwYLxOBHRx00igV4BuUtjg7UjynZMLnFXsGY7GMzmrkp5s+oX/b+j76H/tsPxF9E+OGkF6/Y4jV5sVDHWozrlTfsD2kYnA5PM0Kgq1PF1sU2lqavW44uBFGWXRnmMeISCCg4q2K8SQtqxvuHQ7X7TObbvxJE6HOtm3QrBad6x3kZPRCMRkmRirlQrlGRbo0ZnooyyiooetdSqHy/QCHvLr8Ga0vDUSs2biqLU+liqbWS+p2kdINICAwRoEKCBgQBxL+P1/LCrLSDsAlbN5qe1G+JB0Y77Kn0vPXwesoGCPGxvX3zptV1e0ubISXhBWfs48h4bi8GWnqVJInf7wGLtUZRTm/eC8WPTvV680YObsVW5BXRiDfoGFc6XiYQxblu2PRotFsu1DoFK4vf3JBKRUNAn6V0ruKoi6TPOFrVMjUV3vD1WxWm3kNcqGLlc8ZlN3ZxVnPvzqaT0+gvM70PeQcHB9yZZD4CHX63Q4k0Kbmw5puDE8rWqXLx1cGMeXkNU+W+zQak0tBvlzAN7opitMreHvFIQ7pZlr1vqF4yvbxHj9K8KFFUrqLR6Iw5NVY/BhfGtJ5FvGzEuHowLb5vt+NtY616Wzf79f9WLNElSBGNa2LAfrD7x+EPRZIISBM4BZbONUOWHTQEv4WR58/tBXJPoinkO2Ylchkw5NW1tB3JgT3AvCk1MwCZ1idRZaa1OvdV37bZuI7coXFDjLUWRHNwWSDaAZWvSuDA3UN6pbOs+wtBgIBgO+T5MKerq6+oa5NJWWsTl2+PxWCQc9Afs90rq6bkiZy2vkLp3VZVT48lEIhlPqBUsHEQkZkUzqbct1tMVJgqcY7a3vsRj+oXpVK++lmKxRF8OY5PZSpZk4BUrclP8o2JefOyk6oVf5t6d462dZ6rcvz9fD+oPX01CxccWR8oLSBbJIUNzozQ8Vr9jnCEGDcPZUaLow2HgPN30d+6hk1Za6NQtpALApTSNlX/4S8Evu7/4N7h/9sXbs8y1/gzrf3KjkuCN0dFe+psOqfs37avxpDpDGuvQofSBJNJID67GeSIi4UxyIfe3txclliutrbkcwdK7iiLlMKSlIlgd1tDHtQp1CPMBD5MZPKleaDeZNzglVisbDJmIU46ZvfaN1DLomRnLpA5sb8CBQR/rpI1mPrv1b/s/kq62Do3J9FiZ+5C8VDrdMsz9WkHLk63mFG+ns9RLC82wLqI/a2W8n9uajv9N45Pjk3J2mWqp+f3gL0nTWCyRc00wHE6C54tn+QGTBTWBtiNjG0tX1E87D2mV4DItzNa+CLXEsi2vkRaBKUpuENCsMb1bkSa7TiOA51XJqJazx/Oth9diWBhn4t3Pal3txUStjMFhP62ZniwWCqvptObwQItS2WTscvQOS0Sv6FoYbEMlUwNYkjuZvt4CAZoCx+u3BoZU3vry4uEu3nfReaplaefz/kJtsWaaQMM/ncPtaq7XabW3hqkk7Ra4W0bKDzaONCYaDcamGpUGumKCZOEFxWWJnVaaxmc6mYhhBFWsQgvaUWXb8xYfcK8cR3xG5axqFwz7bGAJDra3O4cvI0Hfg1DPksoQgObpcyZonYkdPFU4WbdifpzcW7zmLEU7sahC6pkA8ODUMeKljuIvtc0dmlEdmvM7b7Dz3o/bvndk9FwAhKO/z0ZUbKoQuP8lplK9lSrikv0c+jsWci42163YRdab61cPwvsnms9NN1iBwL5GtseWHYvrHzBO+cO0JaUhDwyceZftDhx4gKIt4g9mgEUFYolmkebsK88uGpmW4rMXvNJsfJoS+kGKANFEhqZnEJMP4XFCYaWaEvC+vOJgUquxXRQ5hjGqPpjcZL7qRK5V2LjGxkw+BfYqsTfLvLVXfJX5WfPnrM+Jf21w74fASullBUlcgcYnY9jvpCvASYkC26uoNVIkBfOVyYE4drEJ748p3L0u0gh9jTyw+oijiHl9c3hgUTjCEyj9Ncc2mNUnxwpIc4Popa5iOEHTEsirCmT1sIYH+T4j30mtn9bFuPAafBbGX8NUIKIdMXRCQGIgkbRVDLNAx5DlqfCqnlUftezO1R/rPgWgrkAVggYRyWFIZxWeeuv3cOTnTuvWbD1lOYxx0kdvT1VE5YlFjdJ7VMruxjrA+k+NSAyJV+3/bwQW51ew89gm/sfnRdKaxpSoPN71MgAwt7AWtfgNAvZkgR9rn05e9wZVNY9UVlmfYlaH/yUrWkfWQ+A6k/Upb79z1KEC3+CwyQjeHJov1TBh2idY0Fg6Jf8NR4jJZ3IdzW6fvx2NnwSLUvwe6i7dbGh0vkPW6vZfjTASGSI6mjkm3aK6GWcZU3gSJVODS2IMrThOM2bXSXQJnHiT2nDHE2WQPYs2QvPEdY/TRxur+UoKzkrNDkWJyWS5LBMDGkB9Ih/WZhbN7ygQL6M8IxZLsGqStu2CwU5Lq8o6pFrIOZYOchUF3Iw+bEEr+tCNewY0eFvFksIB04lUdQXEJbT12+PDV4XE6e9XAjVZ7PvT8arJYbmnZl+tMNQVxJq0BjsMOxInLLkiDJsO/8NwWKuNS469nlBfcuFRa1a2Z9+xcwVIuyq+4pFOCA6aoP3BwbNvI3Pw0QdxHgO0/637oRCZ996jU7s+vva9ruva6M/89gEk1iqTdsWzis2iVQqypw6sa2oqdosiy9BYdLIMW620Z1v5zXhNrMzEU+ubrw5hr7KyalET76cWvO47yJzHrQM+vPJt9WLI6IYz1//q6OAC/isq6suVrj7QxVnSKsYcCV8cg5l7izTpn6isZmL7V1XGA8kn6xtn+6H05xxTb1VHMAamerie+7nhsEQ3qG4QTNQ/WwrvOAgZ+4r193qcGPbXU0MjIVuHIaY9hVDH+Kh6vu/IgJkUCQwjhxWQkEeerVZbA2RIbKzEXyoFwf46BXZ3Vo7WkmL9sfQSBZ57CimEKHTT7NfFjn2Ep67GVbxdwEGIha+5eq/8EtxQvYWqFT86vfAkGhtNL7SWwsTmBqsmV5MK/Ov/OzZ888otRUF2Gjuoacx1/m5/Pzz9BzMW10YEODXHWG+IWF/A1RjvA1REJ7T6iEn52bYtIpo61xqXgoHGK35ZkkVjeA78OKdnXe6JsyfHRHghWyflzI2rTIocsqCyPm+VJ5jZfDoOE9apZY3U2Ogj5eSWZD+TlRzhHdFyuRLFJl4XnwGDUvwBqKX2pdDg3tmwxx+aLwLyI42Ui7s1XmHK5z9z+Do1Xf5bIs5NuP0Hk8ANZILW32JYo8Wb+QPhqPCqkg0uSOazHMvQA6kPu0UzQyJIXkSuQ66HF6I3byuKfyTV++mIBke6LAnrwtixWKTGFFr9k6oHK3A71uGjELEZG/Fw0vh0iqMn2VFqCgaJWQzaajQm3d2L5629lDzxTjZGIc5wqeiw3IgQZZNhwLjVTrWjIg8kQwpZCiSAijtfrUE3OoUhlEnTB1m6WqoLEjHm373v+4frEHnsQnC8SW/VwgxF/GF/Imn2UD/ONcYCJdRR9oq0gZ+pr+SwYbt10EZ7Uz28eEOLGgsDHSo2hll+mKFqhqKa/8oUw+bTKhTznN7bRJROBq7e8+cPbloA7sEqEqg644Nt+ibg/pDPL2vqi9O3AeBniM2VLQwKd6g8RqdFsFX75N579v/IBNeQXc12cO94kF309G+pPOPaBaJWWhuOg590IhcQ1ly9Za84d/vSVK/6wP7fXbNYqIZhLX1yZostdVrniKOxJCfrKxUVtMYT/k0GsP7VFA9hBMbjiJr5JrzQX8URl8scZTXERnUnrZDYm1nHGkMzNmKr36ev1BcTCSt5ySTNOLiVh70NI6nO+wIoWRyNDUk9SDudeBNJ+rucIYkydBZmJF8QKQriyMsWJEyllGMCZniz0VoOi8l90TRPoRFLjuajgZUoFlBcqLoWRjjiR1m7LRqyKoK9m+cTSOzGBzIhyUl04lTzSZvjfBLm2/I7ZJtwvYKLxN8gcn9M7tO8UJnqXvY4sm32voWsYR3zs3NwdPlhpfIH4P86dS1NY65/1M8ni9jJ80PjA/v/+NEmQdIYmq46HJ752WP71zLQ2EKOvnuc+AFjWmSiuQ9avq7ki+OsMZAz83g1146LFfIVkQgKdlBwwAAKJBOOOsQuVkKdOGVDyVybgmd7lj4BwLTZo+ugojzoR9+6lwczoRfnNnz6nKZN/uJXqMZUG9FDAGfXP3hh8v2C1V5r3aP6mLU4sBI7CzTc68N8h4SdakwX8WntZvW2L9KQUEIIVVgQQRjVpNxMuG0EbUtEVZnVbS86LNC9lgS6mbWgAPEydvp3GNAcjfpvjOkY04lltBVHWq2HWdxMBkOLc3YVCbtpDwjXTipkEttFC6ur50JZqDJFWGNSjih6xPlpNT88vgehL2Odhe0MLOaMM1TAm48wlIIsHAFf64XvaQjWnuVkoVmJcjAfU1a+PJJSKJOKQcQa4mWZxahT7N1koqbOabaCQ9FvlYyaPKLWG5MPZMfipxDPMP5QvCy0x8IsGcrAcun4SQ2V3laCfScz6nDyShJCnvaObOLg6mRO+SxT7YOz2W6yWu8BGGMJ7rx03WNqev+RfuDBqkhVkkKCqBfqvLSEhBn3mCkUHuQQQA4OhOFB+rCwzbUx2TWRiAUCfr/LSfivNR8BVFLptZOEVcMaMV8rN2WX+V0kDDScjE9y1R0Aj1rgI5SpCkMoQImrDz3DDHf9Eu3x/PuaKVh4QVdjZ/HYiTc4yBRYOumk8vV0dum+ZZI1/AMuv2O7cnLKQcDC0xC9AsUgylMVORWpyCTd0Qs5f8GJoAFKVAGwjROkMhwPBmXN1Uh2wlX5u9V5PjqlNeq0GlVLkwPgXHMfhUQg/62ta2io0xplpeTUB1J2jqiwQow7tTBnH4k6kFRpay631GmoESYPY5jxwS/8eU0xk1laXqG4F71m7CNvGlRMjeIlxXnFmGIMK95SvHwyEAUDSGFGbzXeoB+3Yis+gV7sQD8+VjlOR1KplhRCvfvyqlzc5/MqkigI1BAM+n2y5HTaFFzXBizRcqpBqKSgslQv46w/DTuOgjOv8NfX1srl3HtNyiuGQIzPmzTUU9rVLcTEwIFfjNu0KqUuXbXVrAE4BxWh7BbI0ZFRuEBGI8/Hrz35cbWMYTilnCU/2caxrEypkD8IPv+hkE6lhHT6uRPUq6LTztppi//4xncRu9Vp1euvKhgzGKUYN9FMmMCaYgBKrY/t19psUfjzhlFSEODymWYhI3kX+VdyETZzLHKfB7jxwBDQbY17byttbu3s7h9Q5EUFgGu3QqR7i5YizSJVscrZStVZ1X4sVVFBmVoValVXt1VQnoZrURfmtERjmWy2UGsvZG7KDCfjqXg6k4mkkol4IpJIJ+eyIegLxfV4usIGgwZKPaNhjFkK+7U97LHgV7212eJ02R0ej/3kfhng8LEaNpvH4yfA6O4J+Px+tOsc3glQ+0Pn/fvsr1IwgKTkW7p5StK8NoCwhKf3XZzkuXZcjNIgyFkYkFpWL6KkRjqIiAQpXSGS7Mb4QuXDiaKCgqLS8tSYhyeB4E8IJWJ8QRJDZF9ms9Xnsw5GeX6KfHKbpaGuAK9CQ6ztFgY6gpAZYOcBZhjQb4iEnvOfVLBmRwVNUjKyMjNbDR0PTBJALoaP45rA7eqyt3UoCIYB+bfxxr2ovYA9xz0DsRyzFVU3CFwhZAgN0gQN0W2GMmapqjwRQoc0QoO0WHki0bAJOVhBGxbQhgm0+yhQCtu9VWyJ9074RWRYzPQPxjjotxoGu4HR/ge72iV5mQhq47g8FLI9IQ/QxKvecqoVSgorIkAhWlbIn0/7Zbtu+CLPEUVdkc4fjcR+xJAVSokpwp+BVVTIQZ1EaQeB/5HPvnhar87fdN8vqxUHv+boJSwWueNARLjg2Gk1i/UtYb8scEPmzv2RBMTjj2+OpK7BUhXyJoFwSQBCRQBrvPu7V7spo+K9Gn75RfcFz0L8WtcGgKO4QqpIicY42CEprJZoUiM28lLmYlyUNk2ytjfTboYLVsjPAlGLgShPkaswjd09eMAlD/RL+B/pfbVhMD7SRXbDGIPy7fLmvaqiMTAutp9B+2cWbz66QFrJwEAcebgHAn21CM5wuNMajYSCXo/kosAJnXoSsGopsxMpdclWWE0oM6y0Ca13Vqv1eoO+o9MCZYGFfDiiyDeJhULR1EZ3F+anp2Yfu54NEywR9J8hM7z9AdtbU6K/2+cLDehZpqKyjTXtVnFoeLXu8XsDC0mKvLx2AHyhghlXJCTG7U7qQ5iEsKA6RXQUFQ4yrL45s5zAL5lsCCkJUmaXRZE32bMR5GsjNeuCyDEsHYslXtbAXitYs7w237+82L+wyEK0jrj7qQC9skoKObXNtVhahxoreGB5curcMmvjrhEtSwj/GZKsu3odZOCbNHQyGVnZOENBvTLU67Vn1FY0yj1ZcQxrQrjEqBHb0QUHN0REwcEFfjziGsNQimJ0YfepllMnhKLZjg+z5C1vKh3RAD5jUEK8596EfFUr+Rne+SvucuAcb3EjjUs/u8V7Qrv4rKT3EwBK/qHCyGmQEAKaV7FsCdihFStOTLxTCocQ7nREHMxgLR1oScONBpDQsYU3Cx+XZilYcoz8vv92h6VYfHTgz++z8dFn8E0DsqwbWXoenXjhnQ6QyAIsdS2B18I1AuWz/mDyzBZzdHXg5BK79tLwya2RCwoM7ANGUEm8dgwfg4OR6EbmGv/omBmIN5e8GmBzl+8COM3u5vO/9abCuoaWsO7DX3hcEmEvdAY4VQG9AO89VPXpgQsVhH/rwvTN37rZNdDoRviw+fZZoMGcaQ/xptTZgSbvDL/XASPo5H5byPQCbv6bSTfwgZYLi2qA3d96yg7eCqkhIXc26TDKf9QGOoepvrLhOFCxG0OkWEAuWXWtYf5JbhpcZ6ce7GAGUNiTHInT8yfnb/HVEvFtJ3Fz7+fEG7UGAu/2xt7Ng3+txH/j0xM/Ut/7gVAA5f471sO+vj9986BfL4ePzWFENfPadzdrL9dNYyBcGLgwkX6kG0xplJmBQoBCgWKHQRMwGGQhhbDqVEuJtiAHbYqCx5/ejrp02P9RxzHAZ6/+6xLtL7CD0/MvH+dlRcFHz+jqEoRsMxRWIm4/Yo+iKDe/VQApAqjXCeOfVXT8F7EdUKXg1jNLt3yqxCqSPtEJcDZdQcJT3JgdylEQ2jIj1FEVC8pfA35KZDCDBjDQggV0gAEKGOgBAwQsAIyQaFozqsfQ3++B5lHQ0LKLeBw96wfXKhytQ7XiXyB9W1nN/4MdgJnorFcZCtrD2n5jVb15Lqqqa6TtgbQBDgpW4LAChxX090HmpEyoea/ugkvV4KvprWBWZTqsEaW7ad3m8peAoHDwpFep+nhj/l8hB7efTKia1THNwKxwKJYLmL+dOapQOT9w2KDWxqF5qDIXZTGhequOzg3WtQcVS+aPZ2+0mW3QiQexEU9gGDdgB3YlBfsSGYgRsSHOOVEqaqtZGrG9vcPvvb4XYnLtQQ7f3m5fCYwiXMSh+IDICQG7HfN9D0BK0xPqVo+URaVTaecDkMzGABIfPlXZ32l2mmQcCq1c4RwTNfDlWU5nSUUAtX/JBa/ybWwkCDEG+6JGtG30wPGmQTZbm6Mh5vVq4s7K6pjX4evCTN8AxAlUIivlq2118SU+TglJVT9kX6GF9QNt5aCVn+tZb9auHDNnruOBySlouI4h2J35cgNl3zMxHRyjRFxmY2MhLbdBhJ9vIKUaUdxmjlPhbi2lwB/bIgP7yYyjlz9slRzCyraazx+mSnP4MXTrv3GMAOkuG3F6TwhaKNJGOyfDIlZwN4VK7VxAEM75tXa13eORfd7FB2O7o3et9arYgsoNyiwtaSAGMwWjgKlJhniWdY6FnMn7mnodD4N4txZCF98NEdSMNR2jANJAa5xwOFKFFikQiMSPE4xIWhNyF9tP+dJosTztc7xuzzpZdi4atIMoZeChQer4guIiXFgFc15qdCyddseGtYN0Q5tVpnFN7HTa2gUCcWJcFFJr5R6hGWOaCrGNcIj5iUkk6uXLAZHjUD0u2izwHJg0EalRTu33GJTm7ZaBTHCeAcEJUwlKU0fSy7hjF6OJzVtVhG8kfimc6pypu2Vyng1cEnbBX3N6G4VuDIHgJliWByl7lc+9BqPIFfRtW1WJQSMQjN5EK0PmG8tJFFlqFc9nHLcPKqV+1VJMLs1OaZMTa7zoDcz3Y/yObrVehfPvuDWmZmC8JsBRxAbUcRda0Ide+6YQIUOIjGE6dojx1scDf8+K4KANB9zf3skMKx67mACaDvhkoCk7Q1sB5Ny5BpWqQVqFIMr9Ww6NblB/4+x+mkRLY41suzWGFi3AOe0Kd0ZJyBtMpquraURiYu91DPXPjHnhoyazydpYD7HH+K1hX8+edDkSkQ5C830+YVeK56tXLUdY38L8NB5aYVXk3kHM1defPFHqgHcronq5ahwCvPShR9FGhbK5pcmUlZwyUPMtEsq+k0KZ5bjMe6EkeooVJToLX6lYxeKqCKNxGFekjTQZC86QD/9Mo5hKl+Lk1nPbXcSa+XfPUAFCTBBy1kcBivpKykQOegZl0rU8rkEwCHMmAmDS874/EEXIZEPETcJlDga3daVY3d0xgPB+xLwKEhWFdTQR52mM9kVHY7Rc99nXhtP8xqXd2m80noDYs5Qy2QkToayIMyxFVpiqEuV0oYyeZph8Bj4rbOGdo7y99ZobU0tS7bRtsjvEdT2zlHiSAgR48SOaaKWNcaoYpEs0S63iFI000M5UPnRUQz2qucqli+v2ZwWo1URvwpS1U8gje2KoRLPMdGDX/WcXy3XTY2uOJuabpUhhJ6q4CQX0oofd7hMhIIx0+hkn15JUqMdyoU+wDBU6As2wdiMeA7MfBFmHQ5ACNACbpx8kJEYscke6hlPMgVyrmtIrwr7Zc5KpxPOJPOa0PCw3vODyOXE+kU/bdl/43Fxm6vwKv66xUdchtmVmnOOA8JFY0AHs9UTX/JnzNLN+oI+90ahc6BAPnBCJSJQzSzyvNmM6Bzuaa63jCF3gDw3vjz/j9EpWjvRKYGtgvqgPqutDdhgvl/Sxxje0Ne0v/URIekmjqdN1alk3Wt5JzaldMwGcAnPxRZOJUBoyV9FpLL2C1XQSShOb47igNxIwimDMCRFEKFbCfSU4S97BgI5jN8c1XKcj9tKEw7xslcY7oq3l8mxRcYV5EAYuheRDowXgIo7z/hl4Wcr55m1qc6RY9GA52XxZY7eO9/2URSyf4AxoSIKRZibXZx3CwKKI6oU5QspYapbgBQGBSW+lGdQtUCskIccIaWTXPMRRJRtSRoa0V+SzO9xgc5plggkjV9sxu6oVUkFG4Jm+Qj+dDaP3LJj5268QTdrtgZ2hQ2cvL39reVuBmTI75zaUqr5vRRHuGkWsQxt2Iot+9GLjo1OItaJljO4j5tetI43tYkHOp31gCXaMnnHFhXhaCWVF+QI0zdgpMagfq2ZaNRwnCVImiZE/sjtRp+3MHM1P4zXX1yhuF+U19S0qIXg+unxVw0QpA358qI4VT9y9mrlS0l4n0+vUwBYiEa4Fr1jqni5fSByptDnQQeDudKOpyni5i0/Ss89cOLsJTDqgyU1O2LGde288/ZZlp/Tmm4Ut8LlmewlxOyYVfsv5wkeV6mKBP0I9b6Kcww3HEAQbH9xDfVtWIbQdsnckqbYZctTOpYid33rmw7082vYem1/t5Xer0CpUWRgjzqYqroQqCo8rTTp7ZRClawpZRwhEA73n0tfYw3EePlRsq9Xfzb+0ko84bZ35mt1YG72M3NYqmuZtIFEhMooZGQQql3RllEelc7dfGtzBp2IXwg+i4Q+xR8czpsDpGNqkWtct5pWZ4I3NCzlIFcJ8A3yW6ibGFStxnEpVMY2rBJOIig4Hkb2SSdNMY4Q1Mqc+mu12yQJ5q7U0HGFj9LU4y16HuegSHVijaCaf79xk4HCbi97gFBJKMTO53R/NfSGxblWsDr53RvEay1uPH5lxNiMK1pDlGMG3wqp3d+fQha2oYCuq6EUX7k4uN1YfGSL5Pg+byUQEM2nIXZ+JmZyfbTsZ4kZxSdJhcQGEwBeeommOr8J7k5zZC14+5aSHeAzerqgnWSXNTmgv5NzK3qxUz7Yyiz6fRIjN70yMEdGIY7jkr5AWE+LUxem18YimZrN5DZ1ppUyt7xrBpXwzsZUzDp4+R5oSdvbGfnfxqJtjEtYmkI2R2bE+eF5tx3XU3n8uFtsqA378PLe7ukbQu66T1cmBdDcICrk4dtg0TzidC0uBvixvme8e2LoIftaQohGzex86t3UJD5ozO5ufjnZPD0m+aGqyWu3TOl2giuBqbtOMoxUlIQTN5bWqmt9maVAxMr1AhjsZah7uKcn6XV58ekGEePJZkckOJrERvbzoYy+6RCuo3IVy5UKimPOZ2REwtVKeQeBi3jg/wkuSLtQ+rL0TsYZb/ZjI5TSO1kZSuiXOHXRgAQflJGOlj80JNi3gD1AswwOoexHeCGyQl7h2DifrNFxPwsFkO/9FXZCFL7QXeT1ydZ8MonQBa6z5TdRj3lS1ms12k9SoCk4iyryKUXhO0QB2vfKtFNoYuLJMsKWc3nr1V00XyVpwyePZE1rqq5y2Hojr31XyECS4smzQqN4VjkYPht8RmQihA2kMgkcB6SOM5CI9xBTjErzIyRvGluOZeIzYB8ld3CZdLoTcNRIAyBz/OOq2ubGxub6hta0rs00wkzIxo+UgA64BV+X/VIf3iHCevzccXh4JWywSGltoSEq9Dz1JbXiJFwSWllMp0PFOWSFKqYIY4cLGfrWXJARj5mu/WH4K4J7PS0Of6lf8YWMkIEy1tmWD1nsWb/D8DUlLMFqFHlqPy0ZlGk2VZSg8cbpkwKCFwjINWgLwcI5EpDtbBdAMh4B4DCnOdzwInMhkhe5uTEYrTu16PEVq4bLVbenJwWBM4tEmzNBQ2835O7erSHnb1lNYYGNBZ5ikA253x7Nat6sD3rcqQGiHj1R7mtZizBMzkvQUwOgyEuf6neghppApZBiZRHYiLlzjcq7RSdhh8qK2oe10OqBeZ6qKoNyf/mQ1MBIHjArKdvH9iQ6NZDKuI4hBnThoiPEKxScRrL0/XBAewnp8BCuwEzvw6GElG1bOYDFk+ullpKYrxc/v1Yx3K+HY2kmDaGKqs/xxLuZOyfKYB41ohd/jy9AFdsF/af1yGe0YDz6Kd1EN6tvD1indq26QyyLXG1wuZa65vma7qKipb1ZKVE+vllo8jW6In5OiJKUySzj9/bnMeru5xd1njDPTXQrWD0cn7QgpiFGSd8kwgf9irXvcfhBwTPBKhZcvtXBvpmvVS1sJ1YgaAkwx9+uvsi8aZMRenZmM202s7K0PHeIzXXkGO699fuh0YUnl/FbkNWuV9L68el3Sm1bDCckc0vbjUDvWeA/5hUZz08561LagG+VlLVtR8CXqF2dUPnhekco/rWng3ecVkQMCZh0MF4wLxVX7VUh6otDUOxLagDScTvG8iuCbVuK1OBRQiO3HyIwMWBrHdTKMokaNeg2lkzm/wHGHv6VQVRU8nHHZ1oTqEIttbTkOTkhv7zGFRZRfcGxgDZZz9ucrbrkJL/svx3SqQPbopf4dfKb9pOuBhPchjjdUoSTVKMt0/Kw+r5MXaZ5paCCaboluyhv7R6hbqURYaELDegyjJ8QMAtaeEjXLlSb1B9PDx+klp0WoSat4j3cdJ+lEFTAQP6YHukE0KA+r5WKRAKu5kCiAC3atL72qyhrnPUcZhuhmxGWuJRJJbakIMBmOXite/syXQNPnmS9mwuQ636yrsSafPPOH4rWnDigYVw0AX9v/ypodUtguPqTDXxcNeWi59rEPqHfhaUW0/1bDG2KoIYpuuJFAFL3B6h3tp13BdJvZoDcpO+h5UOGSSqDM2FGTBqUTpcCcV9hj6qS85oZaBRNVnR1xMyxSIq8Z5mrL9wf3cF8gp4W6WXSupt3NXGYud5ts3c9slsZbzY56mH1xep4TSk73Z2NGg3IGrLRQWjH5lk5hoN1ZFtLH+KHZkyn8FDamzZKBzij/eLwB+NV9e1tH+g9Y5hm1EWClqmpnhOCsNnEBcIKizFn72wKuRBiWzNyZj94X5IaCtX6bn62G9X2lRRTdBoyiBAN4BjVtVQymmQ1JZjFX5wiMpaAT/TKWlhtz6pZyCqwfujaKcVs+rlCSNabXyVPo79LlAu04CHKVQEEmb0L1EGLBPJVuD+xQk4pVFDqmxMZwHiMvskK5jYg8jbloAni44YEXTohwspY0ZmHUfQPSB51lC58T8S5eunGQ2CrxllvkD5umJkYsbqopc0JBmVVLDobLLE625bBP/6K5qLvZd+S6IsMjtVoE33wuUODTcLanO1kGPichrAh/GlFU+9NgtF7BuhXMGui8QKJTBJoohC6D0UK6mILzW68ciDqOjkRNVd2QW2GZHX0KETKm6VO/k/XBY+bis24Q4Y6J8tTQchpT4XgqdRylXr65xhF4KZqcOfXdZTn6aRppgzAKKGM1wqihjY0ULT5oopEOWR6vWs4YX+lskk6eNuLxSu9lwkSCwHSrg7nITH9TfmerVOz8htyEWHuqQo9WsGdMxhQMYPte/Y0ulxNG+PNGk9HwOdn2u1DfgD/RgIOFeDObQV+e91Qqlap6c53mTY+o6mwdIDcRMibhvEQnQjcLKG3OkJP8gZCtQVQ4/IsZVPERtIBJyBJS6K1gocHMfjsrPGsAiIkLZHo/HClIlFSRc+2KTl6c0EEPSUcCjNDcEmqchG3yrWFGYD9zhsZKGSDz/hBoFfmQOPetfwP754nYw3kryOIlZyUjKravDc0nraQYW58fFGejnR6BaQhHCHOCBywKkKYnp1XFwRspeFqKp6s0iEfdzTGIkLv7Tm3vgtwMc4adZRPK/PVG9uzCdbeI0BqCkIxcNDoJdnpsCFrSas+Nn6y/ASRcJhAtjBfw1HcYJUDnAaPqHYk4nEjCmew63Ndxrvf3ImT720noNycsgYCoJLqDjk+raUfZpjG7u5yiuT3mr82QyA7NAFrJh/iGgiw69TZ0ZF/o2zjULwjzDlGq+lNrmDKYG+p4TMVAr9rKd+ZLJ/l4owt0U3BF5Ap0I7C4ps0wjSHNkIB6fzMo5hMjwDfwWk4REoqCRS9LJETYif4w8NUPbXHbxK9udjjqCmiW/oFF/kWR7vcFxpLtLlcTiLsN4mAbbLAihDT6Xxc+c3oTOE/eivkQ6NG44jGsRG82A0W5mjpc1HxFY/4QBhCMMWjNJABxx6pi2TgwYDeaQTECsKMr+svDrpAP1yRSpdCXVyeEVzoOIPhnuniS31a1OMd+CxBWxIBEVLjNIOgUfnvAVCXyIYoxfVo+nc+CxhkS3lVZBx5XhsBjSgawQhnmMRUVtTKYzG0dHR+3z35HXq1fXfGKErPGvTQe+MqLJruOneqv2aIKy7lc8tP1iaKzqjLbo+3/rL5MljRJovyGPldSZhuxupcOsrTh0HEyt1pv2gXwWFKsYH9PIJOpxILeqXRC7Q1IfNVIwZubM5dsvXdqKk+1BySht1Vq1aN+Pl7cnV/9iLV25rzMZT5dWCecs32huFDiVYysBWJqubdbRr4BzqRpFjLfCqUoBeNYLLaein3Y/UdwjA1h/UUKv0Adq/YIKIVr6W/koCFlYFYEu1iNwnjz2c5JxbmC7YIR1Ex5RZ1x4V5beMsY4leO+Hyo1A9kbNR2KrvOcSwbj9EJj9uNIK4EHUtn74VsP1Gz++4RypwESDPKw/c9EL0vSNZrpWwud57PVsvhHrFPOpINstJNxpMMFvP7fdugDuHmlm9g0t2yyGo7M1nXDSUj28PABZYVGNds23jqAwL7i8cXNuNW4/jiQs5ghzna/NBcplOiWxhVY6mCO1aCaP9bjnWuVofItzfBOKkUyAyS0oYPtqYzMqBdgX1SOzBALTkJ4tDkIszFHUwDgdt0UXeDdeymydItwvaal7mbg1kZObMdlqijg1aa5PrDf60yaH59lB67iTZ+y34TtxnR5NCeQfdtl3ThoeOkNbnzsdj/3hwzXKMLCfRDOjflyfQhq/fNtExRPzuBebRkZ8HQalbnWG0tXXRBO5oMHuzfG/AOvGE7RcAoo5NIcn5yszRZDDs8TxCOqULZd/qcZJ1tinlL4RnMW8ev70/hDXzsDUtwiakU8Supt918IS263lebr5Umr0qHQqjUllwWW3zy0RmAcO3AEo/1/wMhNSAUkoqQl6tvrYVNLmfdlOD3eWtug9ltotmgTAOaoYbVizyrIunKcocPwNzzlKExKBOwWlEsMM4k81h1Nm566++IDfD6lrgthQHyPKvfiVTgMtP01e2O1t9OgeZzBmuOHsyFEhqhaOe4lm56BwUsRxIbEUcNVbZ21kZCr/qxowBxrsKm6ppsp88OlqDS63qwhsRjKkRm6YD+t49hbOX99VVQIsncjQc+M7ZbbK2Tczonr2tVgXDKjctXOnjwhYU5jRrb66aTZngyne1bWrk8x5UqpdUUSR/VUtiGnX+d37OejuGda4fLUh7TIXQpvGZ5cVNtcXhoT2+eW7m8XuwyLOzDpCSZhR8sx4VrPgwCEha92IWkKxrL1awbMvDQkG5KP/Y9IadOKbOipBDIvIY3F3O3KqFbCkOE5kqxAfT1Jh5nw7uBIAYN/Bq2c5zODfviNlxO2atWoiM7AHcYO8s0iMMVhNwwk9Npmc+VF/Kf4e/y+z1/fjcPpajYrstHrKvLLVrcduEN3CAhXKYQoblQbVixizaRLMFR7NH2dEXYEpY/7xMS6oQlPrxafMKytF9LyvTwY2pzrFjHgWcmVdFr0zEMwR9rwsow8xWw8lOcqy8R/ub0petXSKjp3WHLQDq5G5TM9vrpu+MBKK3tyIAj5vaPpWbFw6MbW/75z6L7G5tVnIt7ytQa73hLp/vRlVn6yTjzN3P3z1vDS0v1OmvWiJxWDNoKBxZLGwXSj8qrFPeNrO/Zr/f7kQWRIY5Cn/Nzl6yClBvAuVgtHCPldSp162vMjhgnt58jy4+rfHgeeP+qFlWxmnB7s25keMRENIrKn/uDq0aKF68dOtXDrnuoNuf/PKWw0/SLHouXfbyPN8VxgN7EIKIiaDudxFlXtS+IecgC4lQWr9DRSBhmhPFd0L9ai3SWOD/M5LSGoIGxPHv8QNuOFDE7j2HfQgVjCygRId4sh2f32ZTsI2zp+XPZiJrIokpUFzPfUj/EmjcLJbsJdGu0eUijoq84RrF+JrY3niNINbP00kkbKS9HMldLbdHpLRHnqDPRu9FW8RrO1y1KWtMH2C1e/TON8I3Hm0Ye1bmLyBU2oR03Io1B9GPzEbJ7iZKZUuu6hXF2vaARUBQz4DvsoMFi1I8zRLFOVhjcCjJObIZT5puGxs7Mvk+21cs4eb0Srzf8+x3D/tqEsS07GddC0tkR6wKAuglZlUJXUreq9q5xp6aHX+3LFSZ/HG76qWnmZs/p2NNXXbVpzuf1rmD7iz88dnvDVSvh/Gm/fyJGjtSfy2crsjaaVocIa2dENsQqh+dcebFp788vZEls98uII4cCckrSN6RndZdqYa1iw6SGkaXKeJ87X6lWp7NXTQ8zAX9CbJ8r/8K8TJ5lQzKZ56uontFxO4c1H6BKOGPHUFbMUtVlO802m8azBsI/mcHxjRhjWp1pY5R2S81obmsgoOq6MgkrEclMJHtSdaacq9L5vHm86oy3uSTW9GQ9sedBUkA2Vs0UCrWHGJIpMI/wkLHRZQaTPSTM8XYivhZrM+CzfY1Wuj/XURFpWbMEzbdnEOl+EBPFK0+0euGgAyziiGAgKZzBOFYBA1Ht6Ph+KhQN4gFEdxnKFKP2GwcAsic/rW43NjQ2N8TZ1hZVEwioe2IqSSGReKsvsM0lcRs3TZHQMpXPM8MYtrMrs5vQummVNakMhb7EvD2x8TM21P26OHHm3KVoMDi7uCKCziagWFk4DD5TAfULGkO+MKA/hdL8WDJp9M+GNKhTZ2dG/GfK1yuAFQTfDgmeD/xBLBtnnNM0WYp4Ec82uGpVNiW1nn0bGy15jPOGTueEJc6HHEXFYzGCQIR0fZMJnlBD2PYE7xRv+9pZ1n43vMfoKTHIZciN5E+b3yTXyVVyHCnDRXrpoXOL3bVeHwsmNtfHJvL0MM6ybBlBqItveOJ3cHy6VpdfGMDdGMH9WIFN2IiHkm6clS9ZngcBt1himJm5NryaiMA7KqiqauFw/v4YMw0Jsctdbc1F8fL8QFJZXkVFQ0Favj4nkxMWd13LBaAXzsnnbzBO2x98ca51FkNl3n5HZsRm/0DtSH8E9PhUczqZLNkFtQC1D7rC8zvxg5IldL5NpVTrsjNYkaPk8TS8GpOMv9o90u7e9XAED1q9yOw+FoL4HTbpMSLKZ16gg82eYfY2ScfPUxMfaiVu8vTFGZgwbcvSoBstEgRITncSu9vw1JthWG33+8ixtLKkzisQDeSZqvHONQV6NjIgk0y5z+kTdGMcHd7sM64m9VyG7p9BTRX99W0GD02HJApD6R61GD8QTsV8ukXH91b3bTgc4YwvgQ9PrZidtR3lW6W2szEViDAWL4ekteqRJIoCS1G+KAZMyWQsZirSyXJOrZVMMi6dcv9xoOjHIZZvNUMtwgxHMzjiIkuU0dBaZ2GCZljZjn2xeLpMN+VXKtFHbUvz0SiIUViA1ONicmOYi+m4L79MaqscCIREu8SyXQ6GQ5bujENqEawlHJkhqVFClfqij8JsIWcRxZsxLM4XqxSZ1Vw3IJoFaB5GWhN5w6weiBNFMXAqj4aBpECZm3HaEcTSeweMkNOR+Gu9IGtSNBHhJVTH5cemfCrpznESCtGDZ5YVrf9H/cQ2CkkfXZk+5OBTgGSl2vDDHU1EB4nd3u7jzPWF5Qmpp6olO0GeZFXyuP0hsjneLk1YvwhBfGFZQt7qmGUvzFIcD9ZUoQP4k3HKMc6C4HElaaREqX+juLzbYgYElU7nGUKcRUzRiiQ6YUYWGaw+3E2POT224liJtx+IyXDU7STS835NMYDHGu2DJAEUtO9vJlqTXsP9uqYmrcluahc7ugrAcZx27tSCeftnkwqcBk9Y7Ou5KpfRD3dyJQqkV9+LTMrTkHQzii6Kc4e4VjbNtaBVBnv7VA8hsQcAqpdzMyhbt2nb0ko8XiiLwFPQsOp+y6AHH4iEsnn6b6wNhIX/OWfAkys01lXelFweCEoDgGgE73ov4J/rSIBz6FrRKsPEUJ/VncphzgETzkE/p9/kyrZ731zKPYzo+22RkIpk5CSieM8bDScKQ6kyiDFOMW9H0G2ySQoJRWhI+aW8Q2CTtpqwAQZId9hzGuvS4bCnOghnpCG3JuvVNwsRWliB1doDqTDU62zV4snG7Jx6LdWim6Fkf5pcgZhH+l/KVMHrYuZdUWvMR8TQNhCHD2nE0ZUkl7A+aKnmdE0ZUdWOKNba2gadJT8Og+s7QOu6ELDT1tEAgDVHLe3qbFIwYnbrPzDPVsrqGltUNba1mq5TGgYZU7m6tjTZTCbTwtLkbhCVgufjxUxyp5cf0l9yXY8l0HDy8JBRo5Kq17jmZzPLuTLDfpaXs7QX8Hsn8fH19zpp7yoOpkKeafFfiBzW1WyaQSym5rj8mc3hnrmcMRWCSGhoCRjnr2PTGCzmxhojeBdAikEwM9eARy61ZGrtdeufforTLQbKoJ5sKiCy3EXIN7BnbPeZzpe6/e1NjleI1wfTmUgklSq7cQ7LgZTKcyGLMntar0kRQczMn0LYGUJqbWmrtFU7yCutqfb6am9FhIRTXzSt4919T56+WTFrrlCcK9692nnN5xYLOSWx6QYvVXgRhgsFOOGFC5XDM5HCkv1TyUQkGPTJbgr6xT7F+ihxLKehx5MNqH5J2V01YDAszWUziUQvEIqi5VftIKrVtbfrNKoq1dOd+XTtdQ2h2Bc0jm7DMyfID+JN3+dnpTLkoCcZYnBg8J7dkxPdaTSGjuhVXIBShMtbYJWj+JiOLXth5MmiYjkFZUP/Whgz0RKkIuTbgjrHr7nk+Bv8wFmK4Xghyd/HIyPxx9f8od/X0+P2Br41uVrkOSO9fDKeytIR1wyUO0EeP1NthL0zdxJI7x8iqchu2EA6Ezs3rzxFKkXv8uZdBesmrngjqhhmuaOdm6Gm8NeTKnbEIcg+S298MjDmrQFucRtWQUUnVmAZPpW8Xax+TRcttVZeLqmtve7PlteSiWA4HPX7ZVMwIMmyT+BJeCQXmExP9SvjniSpWp8+AWuiSvftLZpWBScdgQxaa4oiR1hNlz61sU1zIJUclGfeLlt7V5f536Ib4GzNvbWSHMy53dFaJR/XmIZULpfS47qk9GiYJp2rV/Fh3XhNaEC4FJmxxhsbkI00TbaSxCN6MRAF6wtT2HScXLZRjvqwXKU/miRmSWp9LPbyrmXIPX+YJT5FXDbvba+uLNZeJjhEwGrEFOQVlaXVyszQaLz/PpePJSYGDip5BqPXcoEpVdgkCyT1IVWMFaHFFlpx1UcsV7Zbrut7uy13Le9ktRVXFaWLLahIkUTgObY9xOt5SYgHAu5w0Oy7ni8koHYaJCXggc04dFw2c62z5zn1mV7X62SIfvnGIfOq3Yn4fbFzHvHQM4dMNpNpZUV/7a7RoF+YT/b26xVXZCQqcuFaJp/Prhar2Qb2ey3xaDTe0Wn3242xPONRQ9ttHxYrrYfyPRYPe62G4t0jo3enNygm2YLfV37IGhekYr0wCzccJweP0vPFeLpf9RiZ9yPB738XjdxjZdEPeLf7Hbm6u0Tu3U4SYB5egAiU6GOEKRjTv6kO3BONpJBRpIQMIXlkMtj7VpmQm2Bh8qcYYdoVgl3nmZ8Haiuch8doGCw7j4tzRTkd0wAtXByEj369nE9qiDbYQ0tVPG09FQeLpWmeRDxHKaQv6ac0nCJAndMLDwKowo8U/IjCj9xh+Sd3q5qIdJrddmTI1dI1GOagSyXUU6ZOkwp7Xi+VnO+VGYJwikeStv742U4JkZPcDWoCwNmtFHrgK+xFK+ijprI2nZoOL+WLbBH0k9eDxffek3SjrpXvhiOXsWaF9IwinCLQ7+bkTaaZ41+OEmCQvYRXrqcNe+kIE7TTx73oVWUlrCVa0X1JdJ5Ws+w0qiNxvCaom8qBOMsvEE9uB0ZRyG0Ut9rA2AgIpHfb2CPaOxOn1hvtYUI7ISMyNnQDHNeVUNQTrCyz5zg1k+8uasRMWL3lZMXLLvZTUbFuw5gVUjAlXDXAiwr5lk8ioQdB+HaMIr9Dw9a7zDWuyXSRd5AKjEtX9eZKVQmvjV/9siM8v5QNGNkqcETI0jUmmawrpdVaPAFGXZ07KKALNaxHFVVUsTO5eOnDBidI8YHIgDMWCYRCYb+PAlEkWSJwLOiz8hYJw3D4CwG9WO0iEfWyVg4Pmz6s50Zu9gbDkWhPT/ziiM6HRvBEEuCLASgmH4inKUpK8cwouEvX+EmeP6jXLy/BAsINMnD0iXwjCXEsSdK+T5VON2pFFre0D5DGW0rJ7z0RonB9vZIe9UlwCeHj/8nXYDzOEbNWijscSt1M8CBce8+WC3hkJFRSckNDxnt8y2PxpWwBMFMmYGKGjgiYXBbjaEivZl4mWUdcAvJroRj/y+tEXYZ7QcLkoNtcZFlL5DBgGJQfciDck5BQfL6olNo0qGWc0xhF9pBfkb74fdr/BnG9rJFZj1fnR3YVl9N4OILqlmvOfBq3GZh5FQctzoTQekTk6gb2Oe0PnU7rwMoGVtGkXx+N9PZx97L90MrC3fyDYZonSDZB88nO8WT+kglJrcEr66xAiKNDVYlFxnVNalBSRrmZPE8izL7s/OQqlB7qL0kG9YFerFyszKwsslgDc1y2ksaRle8SANepKhEU4806mgXBbBsTv6IhOzVPmOWypiSv7AYLM1Wz0Da2tHRqU6KAkVXU22hyGx4LEgJIOEGCA8mcZ/jNqo/e78QB6Pp3mbIYsFuhd8jmr9lvfirfxK+NJ0/QvcseTTknAGr+gxuV138QO6Fde1TS8QfAHzfyAvIHb07olK2+UesljD90uybZ/4HKoTnJz3h3afwo6NZAstKUbY8b0+CHyq9qp0p2bvojgHI2m/YWLKhqbVuAPQ1O1WXyEnKt5pq2ljoh+VTk+OIHtobZ5xgzutCFLgwjgG50YmfdOM+bLdf1pp7rWt7t1dJ3lDY9xoRJFHcBUz5BebanGAINcz/L88BGui7Qi+Il04X/tFndIX93t6/b7w+5rdSOF7XQyLbx+fTkT4CcYoirCwuyQiIgioN9naxqp6CivsFuEiy94uLJwleBy1stdqfL7XLZLa0Orhkq1ozc2GBznun3UKAvhrihEzYoBgYLgosT2tsVW7GsmHz6t2yryf06TYUuAS7sw7ZSLrOUyZVOBbC57gpdnf+ZsrXtGaQPfLO7J/uQ5Db9+7aevFcEdB1UA6D8WgKgv3a0FCqVF4xWj+GzX3IrMURzHIFRCA+uDM74BEDEWQ6NMSEEjwE0U9gYv/RBTpgOY6abdM773wyRvYlC1WOwJtqKycg74JH9+y7Nkli/KMH1AaxHXy8h+BOMp6LRnX5ZCLRptCpSvj6XzjWnzaH7uZpVueK7nOVMKh5PZcptK78A4/RLApR0AY6AicsgEXMcZftaTfoPUnEvKca7dv9Rj/Gy2wSD3OcpDFjcag3W2ax7Nhv5cicd8s4+aqwcCNGml0PUzzBik13YoTcsDYfpAp5rq0r69BtUHflHzzZevbf3DRv7cMbIG2tEBCNMwBTDuIKNH2bOO2Byi5hHfOeHKyfZz2EWDrNfiBDVv3s1HRgtbPoYINPHiX6Ycgr9tvMhFrW0VdxS/ioY36/RpRarB1zownZp5qqbxn0vylCEN9an9WuRYUrAaSngqFljSRWKXg9wJ7vWPeUyBfAyKNvzdKHqwsxwJOiz233BSChxqJdwxMA++ZRgaYATwe+LLXy1LhoV51k278pdCu/HhpH5YDfw5NIC9+ATx2y3wxju195rd7iT0y5Xo6UBd6SeAMk1TgF9sYXeVtM6JJxlc2i5W+F92tmLxEKA6ZdWOh2klOUiRHjBCcqlMX1RhDRY8mo7ovuR/dH/7ln1+tkk6/eu6pYeKbtXFX79hGfVaHypUkxW76wB6lZIQWMUTAS49uBfTlQfgndB8BgE74wBetpxmbVPlN+edCERvUJSMWs8biVoCm83WDe3u1wSZ2clF9w9DeRKg6sDgsfvPxwlE5ixAYU7n1VtvgmynnTF92e5B8dH6xJ5TyAUCnh4Vv8raSPfkb3utSvRdq/M9kdDqCqklxXjKlOLjDeZ34Jwa+HmQXEvdwA9RXhjhJqfXB+0BXSpvWyeCW95O+XmuYxtLbFWNDmJfV/LdUmMFHK1QfdkkQ2P3lv6mDGYPI75/zTHfzevSu7trFQKrYzTDbDgKv3NlzkDO64yK+aFGzwRBA/YIqgvMgrSHe9nExlNdgciBYCiHpvUZJUUUSS1KYlxtn54ByRAgcY6pU8/dIjyIuK5aDpErm2l5oX59OlwEhFKleYRmZk0FODXpKVFEAh+lVor8jKVclxSlNc9hp0v3YGYihynBdvNTifZJ+DGaRwWOQkjGDB9lmSM88jsT31bzv39qPAft8O4TJx+lGSglm3H6zIemyihH8yctnB7855vnhPuXpnfvGkKLoupiTsUlpSQzoUrNPltWu2hJwXNNHGLCsooTsackbA7BthGqouKbn7L9O47f32BO/+4dbo/BW4P29lLSECujkzZGtIKfR2MNIdcXT7EieLNySsqXgZWgGFdZO/oBDk6ONBvd3B6sZocpJjdsDBCfHHlLjvFykLG2iSCvMWUdc8ji9Fs7KMVClaAWNovu1K6VfxatkuvW/udQBWVp/93JXKNBNdVvZGCNWQDrdzR7qFbdT6X1lqXZay9QtcNap5ftXz5J//854U6rHRFyEV2QrvOjtbBWrYrqLtUrjLTegK7/ZvEEu3V3ZKe9QiPprXb659u75hOqwiD+BqGQkQKAbjvPMRYH3Vlf+EDQX/vB+QLX+BroVYjyVGDELBQst75FnD8X/O9WlLdOFZu8GhYe9CupoFv1GNdncDzM0ajbxKfzwP+Lbj3KeFrNVLH0SxxRtvMm4XSsBSL5Fmsi7CbdIVcCT/JfoY82saepGv66ti1fcZCs/i2KdNsAqQTZ1gujKEpm520ViCkuEasJaoUfMVBn0arEXv/jsP8wqW69e7q/fvfP/LbbwhV9h6dfXBZrcvFpxThUhAcT768sdzzSudaZ5QiAy6tRthI3IrteBjbMYLt+OThYxO8f0j642fsrsZ+pBJv3Z3rEkZ94Et1cEs4LInhXA1RlIbvYuMhrzuYSPB64WWs0Cz37dFYJhYFcD+w2ysLzi6jviWgU1l7IrXMlxF+5jtF61E9+NUWU7CmprHxCSfoHfSrGXyRA5ykhx5Yi3ayN58n59Wydsg5bXuxiE6nJ59SUwV6sNcmLao4dv3R9X9rUL6+x3k+oymwDIcAniuv9AxTbzoRpMeasQ761Rx4kcEJx27oKnbHvq44jfvza3x1zS5rF3ZYw/aDAY3SB8deeiX4vW2oTPD2GTlrcKp7GL8AySzyfBZ/E701xyDXRs24sdwrNkVVgPEWHRLyZOqZ8Q8ttsL+P73LUbK5kp6gymsqlbsomMGXjIOFz+CYRyCCyxOMhIMt55GcMKVZaihGgsYC51BpyxPTuKsHXomRbkDoMVCiFkFTb0D0EKLvfo+j38v4uSafuqWNBkp7EvEDlJSNJyT8atxG3AeTprPJZCLBsgw76FefYVjQWOLJkVujjvA/W7zX5Zrx+csNM/aHb17BbfeYMnIHZZ/BMVMo2ChyTOkchXXL3Ybon+HGL3gF8GmZMUev+kLN5tXcggzcSqyZc9f9Cam4bTo7YuCThsF8PXg6l3Q5NSHdXmFdRZ5sJHoa4M+2IVbO27JynpN0dCDAf1yrfBrg+uC9awFGzjRad591rjJbXVFcFFjhyJlxzSnOfgYAjL7oKuuQYsOFja+UCQrb9n12w6YiHHRtYU4f7A7eT1GZIcdSbsmSjyAkBuRKMBXAWqEvVAHxT5m4m17g0IZl6MNa9KEPvbgtaSgXT8FXuiS3FcI4IbuGmZF7st8VLlU6o1EdnmWgp756HEGIe0Hge64X+pyRJQEON/LYYEnfbrd6PR2edPJitOh15PXM1kQStcuB+Chx4zvYY7tfUKJf7cuArYe5GyqwNmUdWcIieGGOPwdPgXxoJYS6zIHiqMvr/RvR1ovuVLJbaVxQa6XOIQZ+Wcz9R5Ta7Fw4Y69oZCY+DB/uuNYArvyX3qbiAjUNnlyx8utCI+woQrxm13CpfBSNNCD0CJckUNg7VZf90nUHDxdH4NX/M2hPaQ5rbCO03X0YFa3DzE9BpBwM+1ZvDWSGpiejcY8nop560mMOw7XOE72KFhJdAWxR/PtVUbC1debeq1LrHE6nI5Tg6dIRPBsV3r0TnYXY/fOOIe3UkM+dmMFSPH9N2n5nOJNSlRPn+/W9UWAK3v8qQPP903Zgtee7rm8TTzL7lC8qwE56LRrbe11vFxYwkgMR+WwyWVSoaBarrBt5JMwwkjSKLz6D9/vzJRcPxl+wdxNlZb4GDp+ti1B7CicgCGmgYdjjW8vLi8vBfuM6hdeiSlSyI+VPpaZWSVpM5P3ZLf5w5lUhFfEYOrIXcgMZ/drYXTYAuXzHUFbuavjjr7OCWFuza7M4k8eTQ5QGqaDGW4ZTPi4o5L9skFfWEpwbS52rDoYV2IDV2IIRjGCE7ZrmHfbz9QPY2d41pJJ1PCPrdlfZ9lI8S5nBcE3dmsSzRpy+ejDrsOS0e9rKHbYWPKtnCMvi+wudUwDbYzELNi8iKaJg92OVYeSZtxV9SZF87BsmNqcfGXsU/plK/+rPtF52oN4vrZ8T5Z1igeza/Y+QRXvyJ9tduBn3rfxqp3XnZ9G+Nf941eMF83a3JYxps/ivdLtT+QhIhRI3ZkkOn9ziPjkxDgz4jeHNQ9c2RsvlcybT1hPkVlbkHQjLq5zpbzrTUPbejodG7mAguQBj2b5+yMeD6Q4QsMfmrckec7gO12vtVOGwN3yD8Ujeyx1JBKy2YAIf8RWiADuvRptEyI0kRHCZrhAnon71EiXiwpdVtvADmnh5T7XfVBJRisCzfrA2FhDFCLJMyySbIpbE/D1g54YmF75EjxHRiGbj7qO32jg4NMf9tDMiidNm6BhTSdu96sVuw8zWk6xk4QO/EpBYXWAlEKP4jytGRBaYOk95TXpU0l6qB9TNWfmGyLtCUcZumDdrHPp5xyxd2ifJzKrrcq93ml7bqV7mVh03LrLKyYc82RXMLtRO64IsCBTzuK0u0sH4GuLAzCbiQUq5S9462B49geRQr2uPbjI3HY1TNDWfvgy7/hrBviEOuqb8UQ6y9beKUEV4aswN++To8nK2wzHEWjV37xoS78O8wnAEbbut/PvfdZeUhUIPGQn3LzxXfd4TIcvS6jRt1ncuexMeaG8zjTuHlm6fvLHqrfQzw3Wk0lC0og1D6EEnerAt6cBchAsasZy4xRlEf9F/xxelov11CGJyVx3ulNmdNMDjhO2kp+QvbvFoEZE2lSgbeeiZPMiKHaB3Th+I/9jqvSMjBwrlkk75W9juX5SHMB4j+Lv+N8b/TBs9SZJohnzr+a4FabK/bOGDamqAPQrdMkC6afh6uZqpQShTyqzmIrAb0UNMGdIJZOyB09wJ+LKZRhsSSMFU8ULnu1QQocvqLq8QdVYT399tX623ufef3W2j8WiLvLGu0+ix2OfQs7b4XftdoqOnPMmk7rwaQ0bDrbsyeWnxpjwBdeHz2kOVpenuCXv3eM/RX9dg7twqtVqlpjBaS18+cxnnny8OBxZEQFWclr81bDE7BlIA6hlryXW0OvODp0fQQvXm8y8g10biGa0u2z8FOJzbYQJFXUiQZEOTVZfS7rBn9bjZ7HqlqiBBBWCHMcmktEeKx2POng6Q9pXDhtmd/eifH1PYjMQTSYrl8AoOYAatHe775NarwrG3yeRgeJJfvDHbkVHEgssQyxq540lXiZTgHLFShg+3og/ze805gWF5V+vp/g+VmrmFIPr9uGj5E1ZYgYOGFVZYGJWFkocSEhSmP4vrAfrOFAv7SXyeynpAP+58MgM2bFZuFRK7EXn7ciAQfgHhz/h+NLxJkPHkQvjbq69/Awfc2SKBgE4Yzp/tuOZx/hHk73P9fNz63xWRwi48hT34J76LX2EP+22V1wMajmZtxqoHj/MqlhYbxtLItygnuLehtLxbMd1YEWBHTT1T2SGAQNvzUXnwMQFCwhyqN15rvOuqU7KIG1ZTVM4RvK3VPq9XmFW4NZvyt2bjkoPEpJ8BY8nt9UeyADdwxndPJCgusiz18twxnC1XJkQTmT3MXdxEeoRIJ2tukJt6AsMG6ek0ft5TXethRBFyCCb9tDLDNpZxmm5jfXVdmkOSLAbQjLw0EA4JWD9NGItsWWFZc69ndD5iLFYNLXbTHcGifJ8nk1HxrlM8BT2Lb5yU5a1Me/0tSVJydlHT846Dtzn3+TbR+EAo4otXDKurq/pDJ02YRi6sLocOovBNNCthlyJYSGEoD6lHo8FabRhojK3msnkfjy6FNxoXsmqSseO8cbf4xZdcj64ruuS1rerj1W1dYRWX6eIpgXYoQyMVNLIY1ZILbEv6NaihGtZFset/8NiW8tAnhPwrRdeI9tnFGNGdik9r/hVbNoX54+V7DYNbPbCmGqnFoonBoCzQwq6H6WT9ObZe21cu+GfPXyhlQue92cdsTLc1emV6R63KtlS4CSuyejU3vX01RYnHn2zfbKveGU7vi2PodoTxrlxCvPL44XdqOYCOpyqxfIGDH1kNyog1BrmcpuIPlCqdtU4pZBLIT7lwYnfV2b5LUFtru1HmdWq83p4en9NaL3UDxSr69kjzObDnsvtlgbTRt4PQCjq5elO+1QkLRVE4CQKsgVLnC+PYGGfYIMK2lVhTSuzAKMvfyNmNcoWGuJwV7qUJWf3Q+COSCCI8fuC785O2j7cGLNo1NHj2UKrhkJ96Vtbnpvat6D/Zj5QlXrhcigFhdBqnv08b3zSwh6QK8ykWoKC7z+MMkL9Z7OvSLRSr7li8tS09lhkGrSfxvsHMmIylsKdvzGZn9nfPyUNOvLNFiDccui4cTpzXY0kQlQpF3Sre3eeSRYtFPmzQ3gQp1hOAlmjEfr3CTweH0zpKXVnb5U+PBSaTVW+CWrCg5ynlYuhuVn3TqF0qFUakF11bSN/UE9cWAr240q3trnMknk7L0t6tNIOazS0JLjuPW/o9GD8z47jDWtvrY5zMBToXdWvXVLE4qnzj5Gc/9GJvgmjz4SuscuiUVVocEfUUrtRd+6pB1xj6IgyAHSL0H/rRzxs8fx7p8ihVKrV9hd1TW8Q6YM+GW4l2z4rUfCh279xcKQt2f+pXb8ezJM/kosGrW/x4PD0w3xIeuGkwC1hbbiuHngmE24HSrJFn05dcm+oMT1xx/dBgxwlhJNGGLJLwInfYQSOF+1qRnKG1xkReTRmFdXi6S5nuUaSmMNAxRkSM2X846Fz5DLnduvhTKkGyzv2j9NioM2uxls6QU4jBmHtimewdLLJFBzGG81lrfcPCSGrewZhMIFlR3SuNayNpXLqlFr3g4OpzbRzuQ56GNMg4ypL68g3wfyit+OKTcaMjNNEATOxDMIkxiGsUgjpATUKGCXmQEBjrQNjjOmIFYkyYRLRJr2GgtmvXtnCcX7ODi1kRr4XPelu2Hg7HO0zxNWLSo9O5ZEs9G3EbxyKmJ1OGqbOSZJqZhIh314dnkk2RLNrv1LNCc2H5mjR+C7c76l9epp1i40oi6ouLtJWvXe5YtIWLgpjLGXVZ0hM6sDClHatnSKur9VDBjMwXpiV3bDRTNhGsQYDbcStuw+dxL+7GbfhG0p7jWwVk1hzBUTgav1RAi5o4DcbYvhNLTYZC16Y4Nv6Xj8j7rBewklU56nLk30tQ1Hi4egr/ZXjqdBwT6QUi2+hU9C5xcplsRLORTH3SC7CzpQVvz+nK55uYaPT7YgFkORqY0o7TjCjyAHfjOeD8jcEdZU5rNEhQXWHVwNtyHw50hXfpuIw5azmZUcewBBpZZIPxsydFNdM/oPYkDq2Ljeoeu0Cjxe7WtdF3crZvuZLZI7Gp9JQrAvalpA3Aod0dWMwYTQiMzn1H3uBk3rvyJq5j2et69VajPDrqmC8A2so2EFuZVTPyERtOI2RXdPmuBKlq6elza2RpzLOXl5K27EjoYm7B5fN2apqKASW0UxBSyBrhsiqkzLQP3BeUssBV5qpDEOqMeXlceUv4iDAxf4sP47jUzA36vglefQlMMZPDtXPMD552HqBiRGi8vNewfI7NkNi0LR5ILB7ny+7mYtOqUCKrqHMBmkHpEl0MRefzG6EAZWTvlUgyBj/jPigd4MUNtjHkvZrOYJhf36vZWKCclQ6QTUMV0lCy5TUwXt5epPXLblyq2prKzuRkYYrIFtZi8fjzJYe+flaSvFsq/V/HNPv7JevRndUBjHq4Lh4R59heYphLXq9tkdumkSL+Ignm95EA4pMTNE25hjEgjUOWoC+rXRqhuhohreEg40RutupfFZ5wNcHifLwlQJ+4t8N3R8RyyjUhifmz9kO+JQ5t11UaWUmzuaJxWkZAPy7SQ/PVk7JCzCM2rCGknr7oXgk+G0H7PTnPPENegzq6YR6GNbZa6Gr/qIAaDi5NzoFsPwOlwRxsTpm+PIhzu2f2EHSkZK7my4DhFup/ylDADsne7+/7ZZlF4WMn/ji0217cYq3ccPparC+hqyC7ZbqR8Ok3vtDe7mwd4kdKtAQSYYCa9mQ1E0JwjzkppL6CHCraMYj12IHNuAEb2aNzNKWVc+ODgh3VYwfTA1ewO+/ejXfnCiRGEvOCzjRNQb5K88fzXqRIE4GTxqRiJjeAVxCZYfLcyH6bRZlCjw3TqPCvjC4EhAktyDTfrXj0ZHP6KTz7zFIEYRounmbak4wFMIOjIlnh8jG29wVWmDrCxng4DNdO0jrEeTlHS4mwStitePpiBOcoMUWIZ586TIvhWRjbqrBiS9LGAoXFRwTj2HOiRGOqjf07caQ7OiQJR37roD4cLo6XJJOt/dsP6m6PDVruSbNuhfbjoTFHFCrfT8VLodDQMP08iHqXHjkj6uKkLF9kz4YV2mZpq9Op4vhfKT3oMEAX188N1wd83aGoStWvvUFYampv1zsXTu+Ipw3aSm+e4gViIuQhkTIG8phD9gTVgOcVdtFO1UMBQO+6Gic2i2gvujB8mGOBDUQkwciN4WQgcGuxJ5lsvnltubg65zfykqCvhx7t3HGAVvTQjaIKMyraUiBSqKhifNHhzDQpE2+lsmRT67RTKTGO9lMXXNwwEkWjOVDsqCx0yY4qHMp3SzD8cGZqxTuUF0XNnpQkcHLBZlGRlobOhkl3mk7aYOwMnk1Xrhz3CSB1kC1mW5VbzDNW9FIn0j9SSWaiT27UQ//AawlZY57ZiXNNerOQ9jYnC7bhfTCUaWOC2I9fmHMGuUX3o2Sci+VD0eomCkYVie3IRhLnY7kVIl6LpFNBsq5AqEOBhgUWULDAwKiYjsFwNg1G5Hy8LFIEhSPExjVVon7EbjXDzNLQ15TjLyyN+onI/+TfH8CRtidb7mrN2iR6Cj4vpIpmrq8PVIcmBPo5YmhhgcMG7MAN+CzuxB3Yyj47xTJNAyOeEL8d6DsM50QE+GHItau3fQACJQgwZWCgIeHTROEWBTVWJymGY9bbHi8+DGdupatK6UbWIigAQFn5IR7US1DJoHQokhQogaairYJNOseBp3MdES42lGHpJ3hq2ygVcXD6CGeGdwulrIDNmMZcjmfRJT30tApIRX6IPFJx1j9aPBjOJpuFzVcIhPTMiyYQcVs5U3A5B8rIDx7YilPoHNUZVi1ZyjxjUkfFbm7ptD61IxcjRAVieVWKcsnCfeJccT+z5N7mcS0fKybEBARWLdtke6GwJTeTXaXoPb58vJ9RMrMl+ZfUNu2LXpdtdvgKKrM2iHIA7QXM3PMQL0kjMOR1aA11LIRMo0zpWS9BRCKBCOdRTSHdYDku3/1ysMxeAM5iscmkRIQtqoP7FGVBOSG3erFF2gWzz2VkpA0caj12BB+em8B4SRYRQK/wbIHXb5xHnXPLBV8xyCNhT5KTR7XG9MQ+VzyR8FhKBBili0qiVnr6AbGDULIxEg0hrxkjAZJVNHQ8lNaYXAhDoHuohwGx4ofIY7hS0tfi908nXq+cs1YJOcVAAOxzOqbrLjMwtf/MGJPiEgvR2q5Z1LTh1HUqWTxu+ic5fG0rJMmwipAv9sPz3bA94L8OmpNmNvxuEvvSvQwk1mAUjiUNV+3wkH1qdYS8juxBCEvQZJt+/rroGzb+60Vcer9Edu8sl82zZLJjI0Ku7b8rdAHUK53r/51Jwn7Q4ertn7kkyggBBN7Yzc+OE7UXYdavdkuCQIEDAw4MGIwMq0IAqt7K21Zfv3dSftafLebGFf+GN3Vqr97S3s8XH3sKsYFvnLmseC8IaGmyJxLqNAXkyI8pQxQivEijhAKSrHjC7CIzdsxwV5jdSUFc8pJDcw/nZuqQn45v3gTtF5j5Xm9xamyvjZWd7bfPOG7ft3OzvfFBUnEW3++C0Mk1x+Txip9pzpbH4haQIhErY1F41ywi7jcKsXDKUY6TuCcqSDd6/n4NzJ0mEouhAQkKQOmH232x3glJlsZ9ps5Oe2zQrnn9VLqTxoInW0kfWjKZD0PeTr1Jgw5qlKAQKTYb63C6JTgdrM3hGBTOYXGdCAkll6WJiXCFaMDTAeU5YIVaWBH6Y2FTguUIyD1vK5xd/AFybtmp8+UB2++Y/olL2lmQ8oJR6oqulfTjq8bX2v3m5oxkxerWduCV6IObSuTL8UN03nZrA/knWdX0eVi5RnHJsE5QJrv0UTesDzBAGuQY9odvlGlQO/3zXFEohEtT4XtPSFDQL206uH98SB89gorAj5TZ73mfeIonhQ+GT9HJEe6B7OYqh+GlPH7U6I99529/Hoc66nU78a7oW/xB5+0ks7UmmKRQtuBdt2ca7vih33hgRd0xsuM7SkTGmg1ohXQd2lFEEUWUUewfHLPbuyuBlhPdpu91tVoO5Nc1uffqyQI03BsAAP0qwP6RL4+Zucjcw0kF/Ou/fenEkLpYOl4DexDP86b3LZTrl7y6FOSyUYltKcrTRYgtzBbvrbRlGhkpyMzhf8/OJNp8inhBGIJ9VoKLMwcSLQ48DlklKV9Tb35hfiYoQmw5Mero9ZtisWgUafSE10e3Ns/ZVdJhJED8Rq1nkjLHWeeUfSl+IP1R0l8kELH1RnhZ63qkriW7aRJYCqfrpHRVfApeWE1YlQo5vu47KQqrIAyTrZXIh0RL8T2wGx29Z2lpWRAHaYZjUt1ykkKs09cHBgl7uyI4WYk6FQRbzZKm8jnLSfa+wJbxV9pM/7ppRuZmkWVBELucsZoiPrD1GjikKIE7fj+7d74QhhooKrNdLRaHrf7I/wIAZ8psq4TALoJVFEP8xDcT0XPiF6e4nXHacznfcWBXroCgWXwrPr5Y/uJtvW6++Yx9rnpFcLk4Lj1SoogcdmAE67FhYDO71WhkvooxixETV5YxHg3UkWKwUR+Sgzwphxg38dDSyCx4fC2frsd8PqMWALfN1q1XU3WiTt8gNocuPfnL/b6afEA7tXfFjHppftqxeMimb5TeO2gCcKb+kJNnSNCiWNpvNYnijhMB07fV/TZqvofOybZFiMOBgA2uHxJpl5acbsaDO+FdJKzE96LmiRRJlNMuBYeXkcGMifRjoJRmsNqmtMZRLyGTdeRDjKZN6VWRqL61tCIZ1aHi4Gkm3LjWL7KhGU7Won+RJI9WXZ+7PC/1apkx2TZEYxoT/bJKyigultlhyijRdIw4TxLSphKQJfV8IewwyvvWUOPwqjcEmBwUTURFn5x3NpI3L9VADoOtWFGuC0hqKcKcnYCwCO0jXM5za7EQRpWuC1OSt8US47yTFBTm0JPM2cQ45HR2eWJbop3SxrHMxy2ym+NKK1bKKisF3W5Pej0k6bXabFBHUE9G4wYJZUnECoOSxAdLBM5TSuCKjFPJyYgyt0fF4UMRCYTvEgV0lYxLzsOdEAx2NWq7Ufv5q9F2byQaBpbHHACnEJOFBgfydtavbH0JUYXr5jgaNzK+TFENLS22yql1CSOkL195twIqtzgwm5pWsfSjJelCA/pvN7YDEyHUSZ8gZGO+Hqobzg8OAGOrJ5NoBNFmZi1ngJTM4pljsZXPqTefsdRPul3FVk/5paJRtTADcgAfwIH3kbRUtXtez2pPfvCV7Usq9c1LsB7UtxtHHrX10T0AnaQvnYJfUj+89hHCN3fJpIBrNylfOzdKAX3STTbSuKUSA/sixlxh3JVxzemGs/1oOiLIoR1RdCCNHJJYKSu5Hf5gsNpWn48nWm51KRFn1BkKxWC72KdkUZ4r1w/Dsz8VoG1WrkOaCag2OvqmSpdWHD7t0pgv7+Q+R28+bXU48soKxjygbl0yT+hRMMKi124PhQKv1Ml0TEqZ6x2avIXF9cdIthcUUSiLpVS+3PN7dtslBBZBkSZFPKJXOZdA781U1DkKZMF0GPR6MCsJEfDNqamyk6Br8uJ/N3HADwMIOPp04R7gzyiC3mY1PO9EEUI8o2tyXglepYoDAx6XP7f8YX2N5rL5DpuRPHMXnR7QczQx/NcqsVtl7OwH/O9q3VyV/sJJRTnJwX53eb0LyMlKnRtNkdrb9U4P5DkpsKDO2KpkeZkkPlGL7HRe8d/VFTnt6lTzSp2eCBKtHe7skR3hcNAbxeklm8cD2h0nC/imNFOHWVVrywyvMH+KupfXkl3IVmQKEXCWTnJoqajjZ/oWMh51bGoEuRz5HfLnQbLLmxeVuEgfz7KR7Vp+NKSUx+fQsx1vYKA0Dix8cIGHD05wzL9jVIAWbSLxy/2OHdvT2kfB2g61KQODKZdJ01orON9B96kWO5M/KJw6WKKQvJM4aPitoh4XXjgUmRx9XlJw+4fnC98F2E5JTMPbus2/UYDXV9LBKrZAjmgWaHckn0ai8XjUeVgIBOaOEFTxvJxiyhDJ2w7Zn/rsNZfpL9ytBkxVTKsSx7fJiWQ3fT0f3hlnkIuDIfXJZ7VvnI3zM5lLa6Knywo/u7eZgu4UgMFPOHtFACfcEJm7YJD4pHr7DVhzPG8QCa+bFKWU8dqdi8e/SVV7ZyYEFuyEpb6YBwn/wdw1x/vNGUvHKuvCPfhdG578JDQvJ76aGVIfqiCLfiSzuZlhFPaF7a+5aT1AcKvcb10/jyzb2NWPMGUj5VaRoFm0LiWgQYDGuQfrdo9x3OFIDRtoqFYTLhgBCL43s1Zo7EVmbVyeQ7vt4IpJRFQaOyasmSdE+CEhAC8CCLBo+rnTuq2oVo9rEB7RSlUP0Kif4svw/pX8UPFpBMfOGSus2W6TCx7r94uWlFZJSoQgXpLi88rmfdeirlkRmBDxXX6QxuD0BfYkos/jdEF8IxAaGX6SvM2jusZLqSwpjJmPCCWQewW1iwM2y+325KymO2TNS1vM0KzauLT9tB4JILK8RJhbObp5sacG8MltbWjHSfO8y0WaBnnWgYjek+3Wi9c0EIg8FR0ZHTEtok7aaKQmWS+f9EsYiFbX0HKIMHW3Gq5fYmf8WFB169EgW6zviWP+oL9OstU3DiScoGADCxp226UxsZC27koTZWXnUg+AErBEoPC1LRKMSNv5OJltGZ6cyhoA1rPR6IebLct5iV1SYeCrgZpD0Z3+P9+F9DoAgdJAv27DwspKyFn3vDdEeBoRGmEVr3dk3v8AVklVOMR6AvoXtyRcrtnZN2QsgTFiCYikfuFtbct1YRq7/chwhxYmbIGvYgIGccRRRQY1xNl6MkhpdYfcEv/yINUXXaHg/AqgIIi5L07oXstOoRlQh3FJmJwScBMvypcVUYcymjwJaFQa5Q5H41bZu0gaxCVwKbhSqW1OUs08rIjXOjOMfOvTU4dl7lWPR2lBFqvsDz1CcGCj3ajsp4lKNk2ci4yeVgCdreq7+c2vvrilUR1aY9tL5tndLVK5LfYkZSbTVFoto6CxRfNqQsE38dgufC0QRDHUUMN2QbBkBZNtO2UbVmWX05mxbA43TV9DDo4qxFbjXKrz4mAWHmz1hrq5wUviqw26SBXQHKXhNjmj7rXMaqXAziKuG46XDzfx/Lvh1wJBnfc6dyN0WdNSvo/Dwnz0LX3lJPqWnTw3dywax2NXaC/evBuywreSUI4t+QC8r/JQCvxvhphOyn/C/Oni8uNRXGc4FgRwGKEHCRxGYIdRwfVmiYg1unC1X3y6WTAEy17Jc3x3Gezs1kWcmK6EHXUQY2rTisvAvSH8zx9jhT7FnS3z8J1PvPj/k7BgZ/TcC5EYwIDBCOJOzUNvlci9p/ZBXIqOqPIu3PAI7oMnNUgatwUJuFyGsHAa1g8hQfEhWHPwx07ILRaw+lXZm99L/zE/2QgL8LuAxQIRc+PGgRJR1gwHPHT0Gzo8HhffGrEE19jY3qWZsfhmKMi/sMapGq5VPstMpuWY682+Cio9Y6kEhrEed+FjKGMjtrJPvLr0QX2OsKMRy/QDyw4KRhsmb8t9JBbj9/QL4LutMni+mygqhEQopATUYsHCtwdP3unx9IwhOdfcYNilgmHngMq+UAoC+nhKFMRrJuv7Z0KskB20LpB26OHdUAaABZLr8Z8rcmS4vR1i05o3yQfHScvthpXAO+VEuYDBgqSjfnBp2JiLO72LnvlUTnMoyt7ato2LizfiOWObUPSzBSMbBygZAhxtEE54H2Wf1Unb7RxKHaIRZAW7fZun8o2yBAfBBAEJ9BxnyMT70Nzwezik8kNTVAmErr7nmIY9vOSv0dD7+K6/ve1OnPlpeCalD/V37gQwLCTy3cTlCUNMyuvVTA0suRUisxFyRaP29Fk2fsIHZkvGOVHfPx/c/yIuzqbxhHMAUv8zv5Ypb0VqWru8eObJdBpd9N8TBVLRfrabJNwfDb+STnk8oN+ULY6utKa701KJf+8Jueajr5H53f4EUSCirD61QFeTilFy5+8JCAxFZhaWCBUcZmwYm0pucHVRujE0x5w5UnIcSWFRycI9NrZNLO+QJPQ91CxJgavUf/4cFKVRsUwuXgjlqprVy9c3mEx0XUxWIEADS/NrUx0Eb5Jvd0g+X/nD/0symULVENvHvAMLAQmFgZbROb0p0t3e/7G48OsZlLLCpxq9tPVGViTC8oj0bfhxL2NZMjz1tCUCPfpk7KxXb9hwvy8TkvpkugUURqAwKug4jEBhvJn9wZgGscFkNwnC4Zg9NzbDPkMG4HV1NDN7Zn3sbVc0FTEEhGxE6KBMLQgCzPwyddoLBjYOA0zQwNRnONJ4RYuBbpMq08rM4C7GQ7DIoBU46hdL3rEflESWGIyAcboi+JH5w18pqpL63dm1v6P8LGnMnR3/+58cdsw4PzLIIf8YUSJhc2aXMEhvNoRN4toO0txC3m+oco20jVB0/I0QWc3R6dqIixfmBb+ePy4/o0bZrTUDmlxWhvejam0AEOa90qlV5tMP9n7hyxLFi4bk3xXJIdr8uc48x6i98Ctx7v6qN7br5FOc1vA7z75WnGVvP6vW4+fPI59cGal4C0ek90of8IewjyZch1Pjwk83xa8/o1eatEpTgtbgYKrw/fzWcXr5tbmesf71f6nMzhC9t1cj+/vVvxZ+buSioFz6C20K89O/ehOSpPcmDVeH9kbashseOBvrJ3/BT6WgIpLR/8bw8X7leUQLd5S3kij3jn0ZbjQBDDAMGN5LE+RlsOzdZx8ro7LAYD88O0TjL8Qn/ghY8qdDn62G4nRSFwWPmSQAVeVYyQhgsgEwCS+cWinXlcnJkbDrvHxnLXjODN6dO3MREDgOdKlnvYUQwM57NxDoSOhsJOInDPszjeOKcVwxjo9ES2eoesarekC5C/DxHj7wSbY1guqRPxl2HmYkJV82ilNr6bBB6qdUBH7J37qE+2MG/A3BZlvBbn89o5Y9df6G3bob6CuMQXgym+Qsr3iusL7BlmXNMsHgvuB+AizSaV8o+ylI/wMDovRtPwTjRwD1U2CHiWD7bUkZ6AEFPehBA3rQ14Y2xs7uE1Kq6oYk1PjSXS7voqln0dduVpKXkjhBu2TGlihoz6LaiW5Xo7WAFhXCQfNIZlYcvuwoQPikSsUzkBXORcnokqIztg37lc55VyKtuG/LyCatfxRNHxwJP9eghqGO2dwEGMaKMGgu0D8vA7ZoWvBrGvDDSKT+HYQyUsarOAAYhQFFAoUBxNwSgH35w6X+u3dNiQYPH0DFJv/JCLFNVGXYa4XXfmLtqV1rDHzhYV7/awWf1lDdX3wFfjJ/7cMe8OpMJH/2sRYVvzXkNnv9OQpXW1mL0fsOyOOX3mj1x7yhz6BE2SB1Z7PIBoEabUrbnMzcoAa333GlD/ejGoX+n+pwfXDjJ66PA/v+YuJP/uWzXw+y/CXX4zeKAnChLeofyUBQz4CJx2DuKnqZ2XxIWJtgF1H8ek8n503wZlfc7qNLvu3LpV+OGbIglQRs0IkL7KIeVoa5Vg+q5uXD7RoNDi0RlsM4MIRf8rc/UZsxmDnR0Pk00u8zEnI8UAZOMb440kgIaU9AhZVnG8FQJAnc6DpBoViCFtSRRSdakEIS3aJ60jPZ/uVMyeZj04sBUthmvKKJTVeRVUQNWtawM/Ob2JpXoO9vfN0ciLvC3DGN25XCoyaDm4/ClLbpHZIggE9tbORljcw8Gu9pVRHc139l/YfcxrQ0M7qYZPkvDsAL0ZOlNOvYUUPP9k395n01VR/JQb1JU7uDyqwxb0I78gauaD/p/JYVwm2B6FXreMUxaKzxggE1XP86JLPPa38hYG+Dzd13uyeHXRfcxMAkHH1WVEV2UvC+1eDhXac96By9jqNW8Q+Dbrva6QoGt9MDzmViMQn+rWV5uVhC+7zV4FjCQu1l8yCiniGia5YfovZPENH+3jNHGrpI4CMmysRM+wPUoGeFxflEdqj2svvTlB1HsCQPR4YIEZ73iN3e6bk6A/HWkOgNUN4rzk7EDpb9m1Ej/a/DfH/1gR8FhIvwCO7At3E7VNyHXyZdG8D6giGX1sBoe5L5e2NhuUZXhp2JCtz1sSoaEJ6us585zmgHGaVLv0Ki9zQYjPFUqrffMddvTVZDTPuULFtHG9KryiG8mOtkhv+IPbr7lc/tRzLFusGBtO5Ay3abAE22K6TTZniDCtvHxUYrXYWy4XCGYvEBE9nh2jm2l6wq5zUxiCdEFMkx1Makh1SvQf8Oc0+oDk3DxF1lCdvd7ICR5bqM7UpAsqAWagrQVKafdXg0DMYYmFm0+O4LLjYk+6DWjpvROvwPwLaBXxykPcgvkW+Ici/shwSKv0bMskM7B3ZB5rBqCgfBbz6Zg7YAi36W2Q7SCXD3wJBuAv7YfJNCPR1Lm7Qf3kkSy6O26VCLKKltNWBwe8XvG5t4jMXj1cUlv/xqqURKRExO5uf7SyDdUk8tYc6pcSoM+KuZkRamSgKU19Ltocsj+ZWknR3P1/hBy9F8zzF3BAehlWJY00vlSk7vFrhpO6Pd47aiAA1DbWCLj7NbPfGCkF17DyEnDF3LPcBzeCO1ZKpw+fWDhv4jRMXdJlZsAE72MNum13xDA+YtsoN6Nw86PlvfoJXAhKzZC9TF3KMaDvXHzeciW+Oc3OGJtuhWEYVVqs3UZHdCisYzfsQTv5G78mL8Pbz6t/GpiDMNkYiNpqm362U6gy3UqYPB+BgWkqcmFI6c3hL6cQqJVmUpj8Gi86Ct2vEx+3g0lJ9oHTDy3JWUIkvVgIIszGoDjx5bww7RNcnrY2E0Ubkxx+H/jLaRSyL0cMfIMpJCKog/sgKncHMe2M1TbUGOpl3KtLpQvUx4E/kWRubSG6WInBp5VHFKcVpxVfxXEgK7WlXZE2QgBJp65cnKJULHyJBBn4ihbG497In09End1BuKka3a0OT00kG+UE8Z27Sfj4nWK264TuWZEEYOLEtnJo0gLKJiAWMAUgIAqBjIa48uITifyfk3shTAlhzVsmAlfIcuOT7ovCJN8pFte5BAo8A6zw2NWq2I4VdZO0DPZNHw7q8xHyteTAW9DxsnQMENzKc+87FPnl/EzwOTBiL/q/rtxRY8jx/ib/gVvoQ/4d2kgtFERoGhvfRkL8kpRtnUD5EWcZLpeH001XvKwCfByI2zKyUGsktIDksD/kH0qjp+2SQymAAj6CxXlGWZs4lBjxR0engbQIQmxUChUiP9GYkG8bKTIEzvNhZk3OSQ8dNKVVqlqVQjSaI3N3pvx6Wy1VzJbah0SHPORFrlBMUumysAPBbUMzhUUj9NmQO80I6r1v5nrBYqFOjVubvVelLatOV0fA+qFbMzdhhcDjCD60vO+7K1U91dLFm++mN//1ydspLGJjkeM4Vib2MlVBEcSDU6t8ut0y3sLITwUTAeUlK8fZ+bWWkt9jHqTo568g8vqSnoe6HGNZ/YQnAxbK6UhEya50ZlY+T+YFp8V21H9kR68C6Ob/cCHjPNwvZRhGgzvEuxdnj74yIh8K04Q88i2+sJllZw+3IBjPYee0W8O/5RDl+Dsdmx+NSq9Shi9Wl/ZdocdkxBnOM6JRQtzz2J4DvzYxZv9xgZFvfSMuJjeerceboCA9960d5+QfhY/qicx9Vi2q31qcAQjVXv247XImiUZomtOdg5VCDjVIoGtTTOAGWznDBXWiaBR6eBRebbCN27JWFaXkc29cOOvc2w06eHSRqtbtyWTcqKNygVEkRJMeJOG5aYmPQWO34sxH37zucIC4/RLvUh2GambgqqUAcpFE5iyI80Nbz7+4EldrzbNwwLA3ea/ReIRDUdFDZXDTvduHl+XtrV3PZwKHQgZJZwUqaXZAlc2CT2jLssNP1Kqh9hGQdM+836+g3ETklu8rZZDI1d5hAOh7dq53lF8oW1d2vr1z054jLxLJmyxpxaW47F+FAPjbi1tnYVIrqeesFf7iIxKE4lyb7oAxSKGOtTQGZUbI5782HlD7ASZDE5CaLJql9bfZ97umdTxH0Z1klOG9K5mYJ9v8Ngfq3UNE2qoitX54Z0G1BhwAth6QSxtP5iWIWimE3aHRzNCQ9gwSVxKQN4rl5cdZ30eFbXE+dgJYHw6XeE5xTLeNQdm7wz6+M0amB+6W7gZOJvKdx2lAZPMwtaT4j047RWo5tlZZGf84I4OEc+PkH3QGyEXz2vwnl8sjUwSA/VmBvnxiDY6/tqrnaeJra1o4v0jZph3qKTTewISv+lKNmjEDXgyLNPnzcaoXUht0hCpi5VmYmmyZchMqz/DoxSuE3VZzR1+EQ/GP5eF+pPgrXwseeGn4VOGORh+FEYU2lwhTWn0sZkHYAhLwhrSTAIX6BjWjNo0wbiZy0AmKYFbF4E+DVzZA2/ytp8MipjBsOfsZSVUl5Ves6BcOZTn/rUJzkHRbhF+DBo1v044HDeI/hLgAX6egj+AHB+DCb8BExBMeiHf6e2JxVoRRDBf1c0lhX+8sjYkmEE4iAsEHEQAgT9KL3t2AKlcRAs7wEBD+7EBtyB5ViNW/Hwo3ZbTRoFeilIWtg9E5nb799VBgwpB5dLHXWQfg/Yc5Y7IbPFowtY1BRvtfZevfbwCM0y3YUqCVj0YLIjE0Ii/vB1wMk5vUQnhO+VpEMT0A9DHeqHXAZDbddkuiYPTWjY00u1lGoWrPfKTaMQifub34TmJpPGvKet1lrdI9PpNQ2rnGmUkMloYa4ZChoZ+85UiaxgY6UGgtU7xnwOJOH87HYPY4GpEKpIIAF7lD+mAv24JGR634iRLyOQjnzce60HDQT2F3UL1r+NizCl+ZxWfjx5VAiXUsSvV/KvP6yBnkndLfdvtIZ5GD44jReZcV6JhtWO+hR64Sse6B3WQ3m0W5W1HVG0L4hhmz6nhMZyeuE76vWRIywQiomqr7a8Y6IZoFe7rhxnBGAxnllHXcjmLJ7GgYzNLFoNW67K1uIKtzsen3HKrBIfXl1vDQ+Ldrberoan685ePdfGx5fuFQl4dA1PD6D5wZNdA+gYm9ajLhKydmdMBXQkyCES/lystC8hHt7IwKPgPH3NXkwyjrLEgSKHkLWKkS4BZNw2XtH0B3AIdQOHG5q6gaQ+x0LFlXGoKWgbk/PowhmoPniTiDTjIix7WRcLhUZadlBwR+9plo9uF6EwBruTr1/AKOXhQhvUaTddPT1BQ7hT2OKgM593XbAwA08/d7m9fcfDoc5RZtxcomgdMBKOHdcOwUwNoIi8tiQQOVFMLwhZepuGhhNaJueDnEDUHYkTtEtm1OJhEL5GPs0DDeRNCeuVNRKYFiWI6WwnIzQK2lAX0rQUWANfolNaB1iFQsRGTzQjUPNoMO6g0GaBdNM1aR9RyXy2YgzZIuBgOfza2FIwXgs70OZvI2pK+6psKexjC+YxkB9yn5Oh6iwQhON6B16IcO8BqpDkHqAqwjVfFeJkAjqArD1ty63b7ARVJHz5pHRzjlOxRKrmAObANKmugpydF/1DPNq5EdMp+aW7hYM75o4cBFtaWhwwtjefIglwLWcV0DTTlTJDot6qe36nKf10rxFyRrnFFZPR6L4gXANXy1AwIvT+bx1Dy8H+V4Te8zU3L3hqWrx/1D9dP//yH/4yjIOMV5DVteVgEikwUTD67UwBPxAEkjTA9TtIGLJTRCRNayhpGYgItKwWyyp0iGypiIsi+zCOsKDLsNql1AwUDlG8G2NjJuH+IHrF5EWff7SlZdy/42hn4ObT/Lf7vn5Ua3my1C6dv3tVcCTZeOcaEgfwpbNTJoG4AMFV5xrYgQKUExrv5IVcQB5vR74F8DsNm/p2md5rnvA/IDK1OUIjEwaWaddg9CgE8VM06HQO5Ou9jPqSv4aixLTOnYdGws2ZT33m0ySquLkiUCieYJTRJTf6tdDX0Y4CP7IdVUdgFVM3OTmQONIK4O2W66BLpd2rzhmFJgxQhxHohbugDfqgG242uOkEWmuNN1g76/2yFk/6E+NWD8pEH0b7XDndxABL41T76J9tq28+PRsVTU2B1qTVYThVnqnbWT9ZrgGhFccR4XA9ePHpZru/u51ibFT9/k6TcG+HeyAa1V1bPIxKtJzVO9KgtNEpVdmlBbC2ftm93OwM40YV66lkvhp2ULzGEKcv51IYNGTrwmjsfkFRjRGja59tVMLtbY85Q4ypbYx35QO7Nv1/PiZU1GyCgaVOpUHuAkx6njdZVqf2OvbaBPzWgNO57b8Lg6Q4kNYFqAtBMxi3wsrQj4221z2GVJwdquzz53A1ylgb3njhdje3hfDAcQZaO2Pp0iXBEuV1cLfnsVV0C5dCBZ5/hKTDCdAtpcZzsLKHPoaZHo+jMgPuY97yam5R6xYLl9ON0OCmnU/NCZTzR+AI0AT99AAJkyUxGGR9bQZkuZMI9c2dtMF8cwd5oW/mjCvfjndwL9ll+7haeBgwKigAtg0UEuYYaEpPVqWShnrRqP4PVaKxrJuD8+roEUErkNWNGg6sbYIb7qiyxeUdIcIorE1bO/PT4PALPQy7IV8dIWQk5dPkYLFZoK9Vq/UDUh3ZC+sdADqwCh/FKuzEGvZkS8D9blVExlPrj5TSVYt6gh1U5vLvNmfnLmerW1s2bB8clPiIH4c67qqBDUtlOHQR9RtJAERssxHExin6QJPO1Ogk3Y88VWlEOE8f1Q2+aDT7ct1p/qMtvfscNreFWria3xk/9dKoQVwu9lYUBQD+BIVFL0WJQE9XxWIyGfroXfyW/8Bhrr4jLaJ42a271AC0EonTwHU2o4hAnp96NO5Q5I0xVRdxRO/IkLhb+KPFqeG7EOHXW14LdtwcPfeCprIpkhV4Mc2tvRxIjq0xhlbpkAfG27sptcnle+ksTWA3IJLZwwiuVjIuevq8lKfHKk9Imq6R2g89u/hmjZMW+6ggJoUokRrQ9JRa1Fsg86k+97v5V9Q6ffRu8pidiLu7W8iJ+KpY0W+Efs0A1XaPllUpFaFM8bmXQOAKVLgLa3Bltw0fXlARfiK/Sz7z4z6WYhpB0drtuOH9oyApoDj7d/faHDE5rptf7JsgTA93A71EQbYpN0dHdSOUPNz3bNoR7FdnVF2evfDV2G+LFn+4w2Y/Wly1UGSXd98/wf/B4tdTf1LT6+PUXxge1vlQXxuylBz19liNcKemN42u2YxMKNkhdZp7YoREEVMnZ4ZH+fNSYfgsBGp2fEf6cI0RU4KEwzebKqYlBaSnRtcNHgftRmS5OyxVFb/5zPV2CYbzZrwb1O8Mx1L0qov+c9ayJR9doPhuy2v5HdrN2siJZ2/T2MDf/74LqwWUQEBBhYlHFcHwWfwBn8I38EM8jp/hz8lBecYSVCKl3rjjEefUw8/rsCscqmbquxUc3qWgxrQTEVwCDJUhzc2lMLPpAlfm0WJ0yLZYSgl97OkZfjZXx9iL0Qpl5Wk6MaI3nbM1WMzqKiuafNJpLA32Fqv4WFarDtUNY5FJ+QbgIBvfl6d+v/tHE3L0Yamw09jJYuOsDMY2o3gpkhJWfGZlenjMZd7bkQpZY0Lz882Wzy9Vn2dgqXKwvP4Soxdk+YfIF69woeMyto6PdlH5plSLzd+Jv0FQ/Duurc2aV9kZ1/hwYNqikcGr6IP8m4Gv6rN82Wf3TSRyILpbY+u4nHZmfyaD81Iq0mfpRaJ7Owkm/T6nvjKwCr93NFTNO1yVIfx0no+DuTzI+8wiBK7HLbdi44epf3yAQDFSj/IQCRH8Jf2X/mr3kCQFLKMJ4Gh8/Ojs0hDp/ZKx6kMktq+dNt1Jz+dxnKDeSeBjBgTNB4MO8LKB7u8fFOQXZUgbuqIR6jdZy6aURmns3dIbFfvrYuiy7ZxoDCAEXhntord4q/4fGmQpy5CmxRAd8yiAd0K5JMCywyY/aFeCh8NDKX5qVNC3aot0SoMAJkV/MPQMQ/BiKuDaofgE7IdCC3BOcHmrfMCJsVSpxRyLooB5iut47YO4P0x65rb2JHz1xPBoZkeLXfbqU1PZebPg6eIk7WfOjrqun4lubZ7EX8zx+LxHWrFTrlYrFxKxFvVdR0wAo3JbcghEBg+4/QdTLxkHWT1XdoZGV/YIlXG+TZkWcDqkMD9UJ+8QQoD7BhTTsh39axws2b7PUsx6cQRMFRhmD0lXUXdGt0OsCNdfoZhiVgxSQsZ4TzBGPdl4Jb8Rllb9MlKC77E3LOHQhAZfx3jAdUzJAV6uOI69uM/z4ptNv29gN6uajd+feyKXOL2gEthEYihRq5VBvYnrd0k2V/savXjLrgTVldpfSKOei/rGuOz9IwLEJG1b6ZQjEDrkBuQXyJWkDCazKpm9DvAB9rHOF/BvbEjkZbYKprkBMWa1q24XEidhmv6/nnrh6vfOBuhKPg54xvIkNm3g189bCi6tbOI+WP+2v8TonLdNH4GHHyEEEUKiPz5WIGB8F1WDvFUe82umvGsv8ILVpJq7dHeBloDoGSJWNd8f3m2cK3q/lb0J/sxaRP+shdwfWm9MdfQ05uB7VG1YcTludY3q5khlZSjsUxH7OtPUroSgXbaH+P1OEKncsk9aEhv5psrbm4HlxezMM95fpgNWyBuMprt1WV0esBU/gaVRhrEOGLOsIenguf2Oech2gnwHhmc8MG2XGBPNsDRv8IQaCcEdDcSHWzWoHz3GVr3FT1XVabcBPES1ZpUd6A77qK6Vk52sh1eBeBVcs8HvXwy7MfEkcwUXGk8qntrmmZg7nWX5ksduMlkXzbGAAg8LSJAgQYINk7K7nAHVmKpPX3RUh98bqzo04z/X6hdhOWCH9Vn1oLemtw2GLsr0jzCAc4961NG3OOz/o0ort6vYmKvRficPdEFxx+yZOuQfEOHsXuWxg02qa8fYCwrhnMIQhg5f/A13/1qvFD7kD6xO54QsY0z3ABIMeJCgwYGGN2l4OpSZUwwmiAyr2EWpBpGdd9d4cEOXVgEmhDhIoNn1vVXujCDLweAQ8rKgZm3OWYGClhP7OP5cIZ0/FxTWhSISCt5Wjt13JiTJE0cFIiNCETnrMcjEeItsQRQcCRnjgemmHj/NceYFRHx5cBXsXx4I9DYu3A7IKZOY61678ZTBJZfudoMA3Pmh1nweomRK0/DtRlZK2XOGMQuUkIMXOcSQ68uPo2ZsZ2Q1XQ/mwcFwxDEUVvyicCWyJ4o2yQ4iNRf5iQ4IIYXN3pdUg2RYZbCtO91WbWblqUuFZEvgUQ8XW6XlBcti3VrKvo6RBj1ICIszaYJ5SFExRFCrP1/AllyNxbxLch4cKZ3vhbl73HfGYPjCGgpVukUknyBzoDIgpUye9dYBT1dzFOZvQ8IpzkRkwGIy8OKBpEmjnX5j0hPdvm9ZA57ebMtx+tTxm1zyPB3k86S3psHkcukTuqJVZe2OjCUzujHaiiTqQKrsQqsbct03zYZwkfCQ12T6EZNniATMRSJg8dGU3QTXr0hbBnlRjT53O8nt9QXJ5zPM0bCPFB6g4AeCNfCjhBKKKPS1zgNC1iqwsktZ4mcJ2fIPO9+vY5csKkjJSqKTo0wCL8ZjNjMaidF8VdtRztmi/rU4a6iQkrkq9ZkNwqFpAHjcBEcKcFCwPcUawOgnNTp9iVJqjmOHyqpAyHEn0FucT4cFWPJa7IVIeREJsumCkf5IMD0Qoo50xEtZZCdet0MjTWO/k8HAjh1b9b7VFPRwbXvXkv/Sw1vBECOkKwqFBSmZDgdEu82Ag6RPI/JQJIHLiMgjwvrAPC6l4wVLR9SwPcURbDb5JpcKeNxWZ2OARwgqy4XJnCOvyyLOtabxVirXF3g2C+aZlTIBIAtBZ0Nwa4S2Gtvq9RL5YprVFhsxg62+xuGLLhaHWCG7eg1iECmf7e1ODJhDBNdGt3TKozGJw+td2mm8X8PdBf+NLsKLRhNp+BHVmmiclpYS0Yn2PDYINKABPWhAD3rQg95IvEaWhS3KoYQz9zDlg4fRvhvczyZrQAMa0NSqKbz3lw0e/wbqmgHSY5Z5w0rIQwFSUIACKqY12ENlDL05HWMFg5QQSzjX12rLo7Mer08B7tW7w0ZdZLZIds7ncNjtboeqjfaZo1b4V9+PVkP6rBPCDxMMCbgY6E9jLUqZMDHirKLXgCMucH7SskQxadmbJulXYgqhrSyKtLpNzxpaXUqcYbb5I82JfnbB6y5NA7dfZZrzk+k3B5GgkKqsefWEOAgORaG6HWV+VvCKu11TGW1mhRVfKObWalcZryzCGDaMLVYdliDHtWxmjEFcqpB3IGWIB5m0D3IDJauUjU7JisYqCZzdxAZEIblyw1Cr23k5ZCNucV+AIDAiOTEtKUoMnOM833pJspqf0ZhLRZEXntyLF8Va6g+CwUZbQzIXIsXaanCeOCKtreAfHbGPyMgMRLLFJXkikU5pYb2jPIo34iWYV4lUxYOj+al28XFyfho8e3XFmh3fFRKuuzDy03LQW5+79vK+Fk1W/AtB91ZWhqYk08/g/Fcy952XEwmx/MShvRYZS4icfmODZZ6f8GT63Pa0tvJW8AoDl6+G1so7V0paVUS8RmZ1fVRaEibPQhvpDmjdcjMTRtNIsICEEUYQsMDIyDG70qf9Ca4vofN4rQE0BvT6SZAcy15tl9NwbHpx5qeHKkdAw6olRbNZPUoeV7EDwpo9T093ysBSlPp4hRzlc1SjVx+ru3tWBJJJi+BItnPozVc7/zRffke+8MnfTZLC4kCm/TgMb9/p6ALK9PW/gveFQNDjAx+ot2UAAwYLMGBJ2Ikvl1b8MFUsb0Z2nASmUwv7gvDKqdGTit/++b3exZP2KwxL2Nz0L/zsyR3LQwgffM6bf4440R88cAiDhRNO5r2yUB2EZZMws4p0rXMO4tB1jIgbdJwLa6rU3g55xcTE6XCcXfEOJmQsiW5LnApT3XRYPxqQmsgowJU9ZL8M34MchN/lfFsB6vWOUqKs5gO52WGD4c1vBYAf3cCOwKxZRdow3wft6kYVEf1fpyuXHYJ9CX+VCJp3v+hy1aJbze+dR68TcLTFBux2wCHcQfV4SR1ShVIBp5P/yLRopv1mdo4XqvCXqBprNTeXf76z1TZlCBoC7AjCDgE83BGrnSu4Ep9XpMUShpYzmFRt5jlV0ZIkBoTEPCDqG1MBf5998FTz1R5rfeLVbiAAFemBYZsfQXsTxssEbZaj4OuRsWWrM96tIspmB4K0FqpxTkIT8f3QcsmpX0pfJXm+ELsvQvv/7yHCfrbDiHkIQp8Zi0QufrKXoH2ToSxZnHWurBw2Zcl7Dw4ift/8foibc20SlFuFGS0sFD5asWSZjSx+vmfcCUfgk3nwyXwNSGVAhjKpr1cv5o4i371QcGBi8FSzYl++EgekyT6KzngNlm0gPU34GMB42/nzS1pFyQ8a29tBWiz5p0/t3KCo4vNX7DodaB7PHguGQ9pVdt4eBqbBMJnR54amSUWwUPnU/mAAgk2EnKOADIaQQAktwPLqqjJ+DJ35LgoYEhNz98X2voFY7v2EDmeRIZ8WsxyaFBbrH/fUqZWoAIqQ6qAoa2+hfabgLLSeAYzo7Y2aHyoOKUZIDBw/tejNTE8qqV9NEts2irI5OVmKE0BSepmrv1VgFCRmf7VaYWOdCpvJuNtieaHksiwCuqhoSEwEHsRXELT1TQYCQFa3kLIgPSMn2c/AfPO3iJDlX9Cw/DNy0Y7YhRUKHFKyeLlbQi7+fA/JXVLi3qKYhKJ+CSUJslg1g2VpUtbLdCbn57QhB3/E9qtN8KszQ0G4n90l5HnnhEpJHfsblBIE8IVAUT8uAsv+ojSQf9ZM2tdQXrNQbnRHYjqJO7IQNYoQRc7s25IkmReZiDmjTD55ZFNq7qRsJIX21+olVumYFbUjXwHAT4+GwxcWrcVyHMzpXQmbGK82p1YDNhuQ9bMSehxKnRRt5TkObGK7IJSvzU2MOETBfDJ6/LESSSy6u1A8+0jpr0dW7zrzY3+/4bYV2s9dPnI8o/yrpBvP+LAD4MCBBg8L+H4ugIKxKte2p3nNM7oUmBwXwJ/5lwlB1nVTZD789+8+NaaONuIP09D+CfA9cYfhwLk+i8Vny889N1L3lm7RPNL6KKwXU3jlRu/28P9bc+ss5qVO0JKQRC3SUyKmwwK3E+RM7olHwuHY2noINIAk4O08+MhvDAcvkN+q7T374JyLbTACBz6Awwj8SNgWqqkahYRSyUDWWb56S1RMgjtY5nSiSFAmX4965/M1HsjQ+QbuYJ2VOHMbYDimsaM2WGABDhpWkLCC/WZa7fQ+EaoKu6ctTfuoZFpBj32UENnNMw6gj6m8YZQ7C6nlL4eDHRjU4Rfx5qNbj6naM/eVcRAVMT7RKahCB0cegT2i88TCOR8Lv3F+7gwQxqzW7WEYaJGJ3a7hj1Lc02+zRGhNeyGABQM3XODguicYtcUbtygE1dqqdSW4py1BSJlwCcH7pn4NbVYJcZ+siO8LHFRlqM8OeYe/ZJiTBZ5cqYlT5AykZ6KP2xKXJrgZmj8oAkZ80nHqM+t6oelToM1ynI5ZH9efH27xionBZIAxk2fN6AXi2p8fkm2IwKuhTucsfyhqjTk4MCBAgQMDGs4ay/u53fEHApc+GbFnzy+2X94+qz1e5VVfGXHm1Wg11s07cJyBek7wzYTtzqjA1LCc9EuzT0aGz5fBCcpLBEh3pypvWh+OpadXABzIEaqQHF6aoSmW3eWiDYxKTzrN9BSLU1junQkagikHvA5vPhA1bCZqG+rEPHXMB+YigEkrQeefexdr8s4gDqBhhW2ABd8nvMtU7tFDCzmk75wzGhp8DI2UqTOe/NVueYrHrcGktt1O+P3kC62qQmTrhL4vO94vhjj+m3Nxb1tdk/9s0GqbzTbwFPLLnXQ1+SSyI6wBAQyiBmbftMyiSxhMjRinB/06abytCKwCgxMY66BMXyuU6WiCjzn0ZOnkzE/fzn8Yj2VOqsAHrLBGZDl0VVarSG7VeHOnfxHzuMZcaSD2uqv3k7hY25/o/G7eSm11m15j2VhmmGgYrc0svoCDn+U15blVyD9s/899kRpZs/OxXxxHS/TZLHX+W7te/sMNB5yIwwkPi6UXWWdp73qDYRqKTHms/o8CCDLmLY8HNOEGqpfHh4bntg0Dyf/8n8NfhU7RYKCYfo0AAXKKcasDJGb85eo4VHh915sVLHwK7LlWdMuRoVfFvpfMfYAr0ZrsJb6uAPeUdsjwGH3rgbeaitnCBx7FqKcPiwRmHN9a5v9IzZNgGSCoJJPhEV2KCRQKAZi2YEjVu72KB58i8sTljl7dMGuamU0nVsGvtUeHHNW5PRLz/iEZVUXkCx0auEs+T7M//YURGER2DH4yXtpklrpMURxe5JBBCm1oQ9sRynUYB7SMJG18zVQNrehpq3U5Mx5TCSSgQZIMo7ArI90nSI0bNi5So5dGrOF5tguxNneo0ULXRczkha77F0Vy3YuCpbdTauzDQHe2AyFk/MihUOgk1dSwrFGVhnqqeGpJ+Se7DkobqkBPbRYem5g3WcOxWRLPbzxNjZ1/tsg/e4pyfsrsAxz6OMkKrkU7u85QvRHUVAM5eIL24toaKN0f/XSMxjJNtLTD4uJVgJ5z4GQap4R7vFBVOKhsvALwzwUFvbiuAsu3Sok16ZPt7VwulSlGAqqWFh8X9wmFII4WyT8S6l5dH+c2olb6hJi7GDYAw2+a2xqbNBRdlR9vpBX5vU/XOmVIlnUSeeG+U3MRJJnxa913WT7wi18sC5N+8szFudSb56lm5gnmZ27FXiV6dODiohKXPg2pX+2EakrfF10fMwBGRVJOy0QhZUAto47LHE0DKqFEX0X0KncKGgx8uYkeIBdGkN1H99XpiQ8DoTumITsKf2zH/iLQ9svdeVITAkhfoKnDik/9X7IXpmwyDxAZAiD7i9GVIR3c05FUpTL0y8xe+4j2azzmJLVd5UzZaWGfjob2CwaVB0+K6+e29wM4iHNSCFdr/JOrNShQOCjaEa3V6HQ4YBdBZmlM+/Rg0FXe/Fz10bFBmUFRMCze9F4yYItfCSKMRroO7AKDV6Sf07kDHzc5U0NHhhJUGcqIl/88m1ZYlXAZd/SmjngDcIMOYt15sMUZa8cXZGzBbfIm1gF/2E0oh+HZnJb0gaRLze7818lcGJjKoflcxW+niW/z/WMZFL9xft0YQ5/ihEMyZeBlGmgQgc7huVdWMcxGa0LhF/NmAKwuTdqPiuJrZyAcZhhPHQrASliqEVFzS58MepNsm9umxqxvacZzjgl3tkgR0lK9YBcaEM/05KWwr9qJIQZBzDFv664rrCBUA3XfATkT8Tx2vNoU82xWIhtXKMqLi0ELxB59WtqPila+QzpJOXnrneZ2qHKADvexJDLqvqi/tMWlwu8N+6VlFMmlX9eB09488AhezJUwi33ywpRbORbZstYkb05sRrvbVoTxhiJ5kMLaUyCPQEJAFpO5t8+YDF/cynu+6UTXn41VH6skPhkye1bwKFsV98ruB9lfZbUNjxE2+oCYiS175APOUjwgb7mFm7u+Ask+3UlIfk1YedyJbBn4sIHWCrhYzQEMhgP6lErw8s78FtCPcz5w4DA/FmWXps+aQK+zEYvt3Lha82fOb1Z97GwTVJY2+eBJH78Cz6nYV0dODP6dgIFjdRC82rTZ5iT2MXkeJ3HQ5iMYPmEsttN96TVZ4P4r0FPTkY98T/c5/7pBfxJEA/iRrH0k0aBuqEd1veK13PvMaiAehKsU8X7xxdImkHIeekqq2v49Uy+Qb6fKUkvrceB/BRlsMzXizWmaZMHTUkgzWD4JkdpBsPAK0++f/Pp3NUtWIECfQ5fq3AS2LA99eNX6QxCrTYMJQHZ3lBs2fxbq324et7itFgjU+UPuN1sTp6FenW72HMMgEPmpH8Thf51WbKnY/FnttC9wICXmZ6Wq1fJ76r4ycbfQcOnUPIpcjfkaqHMKerGonH2stvA+X9Dj6wj+tWlGavk7997KD/m5yVR9yuNWMJdrRRIllFBCEa0osfpaawAIJ2S4ZLqn4KK0ZtDPsjbM6rG8fsTZRaerdUkRRW8uGSm3hAOOdMRmlvMhx/3eQGwcIVr10WS8bZtqvMnZ55fwGRo61aYH8+PQnSGXw5mEf+lhlSXjcdqNUrQBPmsKRRNSpWr5WYd3mbzyYt7FlYoFfpP71nAEaje2m6x5eniXYBg2wQo5Kp2Sc0mYvtR50uUYn7yU68LBNYzhK7feklmEFlLpFYvR82veAJVMVxSoCu5UPhlzO2gDGyQ90gUlDzBhlEmwA/tCUlGIwtKHnkN+D0daBCZxjwv5AiGKFctMum7Gq+YHVBFBKSkQ3+xzQo66SZa2Mu8X+/ytJW8810jZBMxLSb12H2nYyIZEBHVAowEkUmfAfuhQhXnaHZ68oCRXcg0CDrMwN3nSI3yOX1XZWqEgndZvhYQRpD/w6C969JbfeLU3KHKYujr4Rms34xQJhILnXLREjzxE5JFGHnnUD7uiBFrOqO9grRaLxPPTJkuC0WMBsG9OSuMhuyXx1sHkSzxifLBL2uRogIfRXaN9FLeq5Y9qPjuXa4dxbuLqYp93u2EVtK8LgOSv16X3q3IlsZxbrpu0Zba33yEtvz/9NIz65qdpu1A7+CijF9RIpigi8j3qojBFTWdxvOx1LhslWeIoSiSRNvl1QE89nQ8EJBz4vp91SAG8PkdH4tJciuloFhV/N5UI+VGJs7SCKX3LKqfHlezMwhPMg2G0tWo5pEZfkmVa8pvvP2ribBoCVYI/qhf3Ndt7ZbGeujktbepDvQ/78RycK7Y3cNSmedUkS0/eQqwVjlB9V+UmCVWRPMu4VFqOFNeSRVI6HGQLSToaklkRn2ldnKUPzlEVa5BDDjl4H8td3SnLNheshuv31sBLuflwxON3MyQbbQmze1rA7QtcFWTlED3MXobEmjgD51IqSrnJkbaTr0iyGMmCQGvWNyVkraxwIWHHKuLpKGlvV7zKE9KtBMTnaZ16aTRniQgf+DOg2E0DC1w92IV7MPtQLsh8lATeswSzqyBz0OFKiMF89rhqyVt4ukzJGDpn8vVxS91PzUXAW+eHUpEXvGyDriaiBG23TxxHbDrL+qaOu9nemmIfu4cmbCZCRXtTCH7r2IbUQoY0vSA0mbWC7tguQvUdISf5fY6AxAOBwuZmCsjrSSIP3v2+Q0sIfP1L2jIgaOUqTA2kkTXQ1EfO5YtSshdXj55jLf4D2YH3y29HiQUGMSeDBcp03n2FmqSaCKJq+POoFxeyGQeVK8pd4p0Mo1/qqbgSh66x1jFdK7ml1WFZnklEORXRQVZOicteaeb+XjZCYegXWxyszXiW2BOSbLpuMY3o702OBsQTC0tjpZ4ki6dd2iSAcpPEw5o9LNhxDWwz83Li8+tx2TnKPOMXyx3XD8mzJOYIVkO07ZuueLlk1y/0VDUD7AZHbKxTDgZkNDY+oCwtyN8mAQmEu7WKuCIfL2i54iL+E22vehwPLrm9+YFAgdPssjfIE9+oPslQwdN/73VzgqK44FfX+ZLGeIfIjw0mkytGF55uzDnrf4hu4HxS2l+9/yt0xvSvMtCHv0Lgx6DZP/cGaTVv9Jy6Hwn29lxu/MJY7DnEnK7uj9v/Ox5eWkFfT8jr87vYW+TqfLqThF873eT18RkXDP2WuHvyfwbD4bP/3zx66VMKyeROYv8CUiKvkeOuWP/FP02v1uCun3q+opHumUgwvBDgQRxeBM9NmuJr/ivCpQuVMXVcscKb0HIM80xDj0qmAYvbP2tXT6ZAwEzvEWF9fS9Hz+y7celMY2y035oYw/2tsHhZbuMJEhTHgE/p2qpeF7196d4tco37B9a4yjA3WDNFKpbPrL+MKP2+7N4aXxcMHfQe1HWM/PR4bazfsl+Zc04ZepV31TlHykivqeT6wfS/LRLN/1LR++B6RqLgUm1IvzYEdR7YwQLoXn5agkfm5RaIlacwgey+BLk/RI7ct+SshCIEYUuB7Pa1n1ha2BnBSfECetwOneTxmN63Dgh6EJ1GEGS3/vhv6iqvFUGvhGwJMTjurtFRRS+TdyqRh2ted6XnOk09zEx1lZrUysCwBqUESEh/g3sghVmTPya1OdDjHA36z6DrCGMOaz5jqL2mLzUWE7+UxeZPinGI0aaxCKkN0B/FgPQohqag35am1DZBjylSUwjxAUIJy1HDZnRiJZbhjqSf7RbAb0vTF6v4g9HYnvmDs83tZc8gnii7+5Ibayd7c1L3qFdmNfNkaXGjEkynrvhl7PtDpvYPk8ZfqectD7oCa/7FHrsJiT89HcNuj/SORVc7wWtnV6Aj9nHxQAz0LsROeR2cU9vmzL5sfnZeTmdpNch9kqFNR6u1XhlqtSybzmiZJTnzVGGUOtB0cN/JV8Qj/UxiLL8wJkmwc7hGzx/S7zWkhqIDmTfyO7mNHPlcdlU04GJh67GNufSoDnyrNLCn6Emrk2RKdENKRcZHPq+gpSuqCYlnM/kvAHwcuXFb9v6dDyYal7x3OsPO0XRnLBLDgu3egDu8lGxfTT0hkqLuCgPUUDyhCbq4URy1A+IugD+VivtuZPFE68Z83Mp3gI71uDCrfw7J2PL82iNdfFl+4UE0mLWpDFPkLBMCgpV0+S7sdjF0QC0jNxY8d0zDbLSw7/tXw2cmjQksepc6nSFHP513HHFtYTod9trTK4ICgV+XKCRs1pf4hHFEfnKSxFy6bpgNR1byPCQi0IDhRgMzOaTHbGJH/drinXndFLS+8SquZbsEAasXJso5tCGmAyy0pUdReGpH8L6mjn5+5djI94tWZZQj9b/ZQxEhnBK/9/df3k8nu1HAh9SsULHvrVxyatLY7dav1J5cmh22PzxoQzLd5ejuHpi7On14tQLk1X1J4dIn/3LHgk9p7mZctkV+duH39sdWRtxFTCmZlAO80juBrPRNJqiej6OdrcsTIY5miWFPRt4CVUe1Ne0nwjDj8fk8VPopYnnACAtAtWdXfYmGFEXuWlaH7yUx36Wv8/Wu9Diw0PDY/5PH4TM7XgkfV23P/viZfC/PZ37c6t9RJ1eCXnI/PJ16ODVWslnr8fmwkzmPp/pGV7sABJv0YLL1RtyJpG/KIJwpHYuHr5+yV77+ZjoLrPClscN70nDdzedtl1Wb8z9/kfsdv+r883vPhZ2C0IqukaI+zTqba5dG3vpxbMd94WfNWFkc/wyJXG2qJAvgG0sAp8S0lkS8njmTaqj68cHzTT6uXRicvbyqgrGdYeY7jUC6U3xtspYcb3sQWSRRVPDEMbspLJ6q3w7SKo6pUNEQz1GVoLhuUEXoI7am5AgHT3iP44ZhYT7qRDCZTYakkpE4bLakCaQtQW4HpF/xgZ/eF/z3Oir1sn9+DXexi8bDbFs4TsHUcMIEK8ywQgMTrEe0NukZW4r41hQjXiTu6E93zn/7zAD/WQAH+0h9sqm+T72bppkeh+G5xIJZpxp7m8TXZeOPNcDho1C2DkxXVwdYiwo2Yxg1tGHTX3FDtFamRA7rg5qoojlK7f6e6MlFq5JZ62wjiAuJyZE8GmiBBk1n3wC8Y846PbPhOuQOqqVPAoNdeOwcVL8sHKEJSpQ5+HJ5LXb3CyCbyBcEVbZMIvCbNr5x7velu97+l7PVw/q1FEUTfyla6Oy73nm6V2yUQEYVOfJhyr1Z9/DRjRSEXFNNQcwpI/V6/eFoXM8oj1vz6+9o3KbZv/50JQ0PTf/1LjXarS4X9ab1Zp3KnWMb+rcJ/wSdllGrt9MgrntuorL45ZVXw4hqV21iZ2yIDzgnFpdHb8HlYUKg0BNWSbaAILgS4UJXUL+NGnTBXRrvahqQfntMG7vo8GKtaIPb8f4gu34Pstbkr4+CUE4UCAFeRNimrhztV1BZEcEoolWRZRDwByGzS4mmoQODbM/7OYRqyRfe/tqJ6sntB5/qBFHYLxJYSFfVAAUn7AM0xGdh29+Zar/fZoT/umMtqCf+X6ftt4XUBdt9XrxfO1pa5MnrJQrkyc5ezBDsoKzp37OfRnFw+jpT5vHelMXh0EYWGyPfzr43FApgr6J4CEHHripvpaas0AkAx9uwY6dQwHjawirB8mAyuQB2Jq2w2zlrGXqbE5WqcViNlehEKzYHhj1q0JdM1Ia889mD7D1CnKbQr2GW2Db4arF33jG5TE3UvmQ+cxNfhHalygT7I81JnR5Xkil65J+fAogHOqyIXDeV7lc8Xezcee8KBPZW0I6jYgpymakOVhJ7Qy3tkT/kf5yNX7qQyHdT+fRYOq1fA6eplfDJHgoZ+SN6Pl2+/rBhRQlLriq5QKRSBk9HhswYD5g6K4HJrmN9XY7DTUlJSkaldGqNOCbKq9mpywO//erIyXIl1C0bYK9V9dbuEKGFCGq8lgpbVXceHbjV7NS3EWreuyaGTnaG9RoGSXc+YO5URf2KVRDpOkIxTUyUC5FZu4IBK35nZPfzFIe5mJCo00dcVudDELaOUbKoMcHyMvxHnsCHWITWp/S/XpnhtPCPy0I2E6cfDfwegDG5U+0n53cmLvM1wN3YhN3YibuxDZ+p4CnynPVubfu0DJhgK8W9oITsuVyd3UdzR11eV2+/tHAMCOSwIoYv3D6op+/yNPHxhKCALATgi3OZUR8lFEKIPU9ZlCmrMdMTgFxPGK4YSrvVkJgd9uOF5rDpPAJmHoFlQPF0GToLsO1kvRSZabn5Fhd1+pIhcAhFXEm+XyXN1/cBH9Bk+grvj77Tpv08av7wgdjgVU2loD8H3n3viyY0YJEuTxOfBFiq3lwx30+n1/Yo7RBQNkKB6qYVJ2y7usV1eeihw8tdCQQ2GpalNAgITzzGemagwxhfOLyromhYFMgS2yRdjVKKWWp0fmbL6qXx23gmm83nyBvbcLO3l16+UwTxi96E0Mf0+Fc/YqgK/MEfmxvYZ81j8AkNRpvONGcs4GrjXMtojC57vfaWs70Mq1mEbY6gXQro9Suh3DwGn4TNRNWz4kcsFv8GEvTLDaamLHGD6KIbesxtg7ildtU2g3hY3bZQGVZmUNTCvTDOY4F0gSZJIq/Nz5qVibLmdZedEOeqT+6VPRiX8Qcq7vfhyhpGX+3/YI2/Ntn5krHYPVFzNzIQLnrLjkgPv/2q3cFBZ6CnDzfYCQ6B2pjpvMwO0gjCCy9LPwzEAyf8oWGu7wSCUxwD0+aMpcRuQaf/f5tmiFQD3uBQ5Klk8gSZ3fUMK7YO0q9GZ5+Y+G42+TuKpgmE/lAd2shpr6Mi0BQxDf0wpzFlnK82yLDdrfCSSYVncL0A3z/9Diq10C/W/LUAMbdfJ28bjG9f8Ur/8T/Av2d8a1Dwdqv8gT8Y/KtjL6M1Ylgi8ltktyvp0GTZ3WiYd1Dwqs3Q/FBfUHB92u9i0xDHyFeP0IiHQW4zCaZpVPjplAVrUMcd6MM6dPfdsXSB015aZ8a1OjPGPJoul/vkgvvP8sudiUzEm3i3vdM+RNXvNXVXmliYEOTN/csWimo4sxTYEtgTGCcHzNurUMi8YnR3q7Q6Nlxpm/249eOb1VBHO7YrEmHgSCohyhc+9smPblcFBTlWbJfeX9hMmEtK/4NNEiBvo8amkXvktH7To2yDfHl4H1zQaWmOxOcjFoiAuKoCXR9PbCHUXiB1rf4vTvk/SonT9kifqJfWrpyOglcVkueDr86L1uPAxbuKF0WFyQQvOtOS5WW+7ar5aLAVy1c5KhtTl4D5WRcY6qVPXGabGyX5KGCkVdJSNKI1PM5JWOrN8VW3dU84L2IW1vTSYBxB4CrYHNukwwplG51WpLvb1YDmMOFGu0SWoLBofJsfJLQ0mGmhrF/HVUhjS6fSaRwW7noDe5Ybufs33KC8fD6N8E0UYpFPQHsVdZabnAuOuWV2WMp04ubK4Okui8F476MBTMtKrVC///sh/RXDLRjAPdiENRjCA61ogf+4nMuAK7LlWrgi3m0zmWqYymFJS0MxE5KGGKTuchus292I2l99JgA4J4YkTbyf8i6lqfnIlkKY0XilcyFfHVPCvOK50mr09lAwcEXHgxccOL51eCawpPts7nNnrtmhbrMBotXMVQ7enqOwlYialDHmXR4KK9tPOgxhxezOtTLa5BAfCdfF94i/fAzwha5JY16cSFo5cv96jsuhvocMci4clwX7KepXs8mOdNlGac5xDTpzYgOHcr5sVU6qR0EdOb3x2SyA9DID3ThJC+SkipsUZwaa05HsdL88dkNzRyR4BEOQ59afMPhF6XaJe+BDhIOrJSk298xxuF0Xpnma0sw8GUrdASJaa3qTx5naBLuWQrxf1Ac4qRtZW9IXcWuD0ZDcq0QXZTbNJl6SJNelTQ09lIA5tpLAgSvoqAlV3M0dxWMsxqKV1YIr3lAqejAbqAdkwkOINwh/8rOWNZLFK9tvl5HNB1zg31S+/nKDdb4AOwtDl8b60ZWkOiKWKTBAzjjoRKFBoQAMc53htLTR/o9OOkfsLniHJSjdy0GU/9n57Jn/DqsLtkcZKInggTbV5JzyaeRyfaxlzE1psRSpbzm/LsDXzRcEGIpoAbNAf3r5NCRus0ql+TjcBNh5S8VZLLoBUwqOKKRnVIDHmzQUjx5+WH6VZlX84xkhma0ai7zyZcptKLvgZqjKbe4A0w0cUvdlll7dNxkOKNoQgzlWvKjQ56u/Y47BbOw0A3fQGLHcklayHtxt7y1VsPytPfs/i6sOL5nwx95qyLUQbpHLnUXU3EuXZPYQWey7mJXfu7ZZkl+bsyyptKB3dUyVPzfn2OAClUANKRpMioRI4jxeaQ6qB0dslLYGAsaNkzOT8bWe8KCiGK3t2Ui0gnBhemrjrceVSC4vH9HDe6/Nn1oQhMydHaXxCu+Nn6K4s3EVu81nyRqbH9k7t7a97pet8JLiSjQK4r6/p/+z7fj+uPhsebAv0lkxz5ZKi7tE+6gjstwawwcFYTRSuVmSqYjjYjbeESltU+V4RJiAUboTDfyaewoIhY0aISofGVREl3PHLRJRytqnURxTaVuWZJpmLFGQ+kLvk4tgzg2HhR2rvUUKysX0TWY5H92q/f+Wz0RQtQhfsCycadq67b5AU8cX8bkwVF9Rc7OneWGMEXIRK2TENPIVbt10bvzlWEZNhpaiZTOR/Z4yeWzai6FN6rMRrngiUxfYpaeicpNIn8i6ZDuLRaFNFAOJeLf0IZAVBaE14enndFMiJcANDjgaGc1g2B9VrshIyqHDPjQpHLefEONGKdJiLCK0NM/J3Fb2gqRAxpYVvQCuc8unH9fnDVVzHkGoJzsxhG9fNtBrlK57VITr1grYdy4bHAkvDh4KyMS6dc7DIUajTaUm2FP+2RZ0fC2d8LAVw9iKNdiEYdxUyfvyyXvrJKVgxteitP/rbQ5/4p0G+Xwkj+OdaB+PBwvpjTuGahnbq+MgNKtxNDtyzwY3xeSv9Xj1CtPU2bmOxBBR3zO8yR1mub1zsh1C7IAXnMloX5xapL9Ee0t7BrhR4f7bZ6XwbIjQOtq+bKvhnDBo4sJujzBMBqWJ91p0sx4+7rda0Zful6WsVwow2fDVyah4JJE451DRePzrUh1YirqPMs93GZ9zAuYXmMyQqrZDhdMGNvJA4uO207U5G0Mi0Z89fQWq/afM7c3WN23r5D7FS1EVsFEYrzPGi8JAGoPRPg04manFPQjGkD3OHQnP8TnqNJ0Fb2Bv8ze1TJDSy2EUNTcj+wqFYGA1c/2RjvpfM7d7WxnWoRhMVGlp28ytDDl7C/udbz9F2iSzBXl7aoM2tDNJP42lL5Jo5VyZ4eJFURQOZYtoBruEPjhgMd9FRKUGlV2R4osBr8nOhrjvPLTNrcZ48fGzh8zbPIntItjUQUl0WtgreoN69iLmPyRo9MMiJxesPv8r5uWg6Jk/azDW3kF3zqA/CRYvWphlKKHMztAG3Hr5ccvIOF/l65zVhKxvgkeTNyZl3+st/H2I4sjlY+KI9/7ZFSY5KpipxGL/BD7iZMxUOO6fuo08Y6Qy5P3h9PRU7ZiZijW82zmu79S+kdLefZk42TcR9+8CzoohMQPm2VmUmGBWnyTds0z/w+my7Ke2mamsUP80V5yMmcpjlZt+uD0A+x9EqohzjI7uOAGR1s999DDwZiUsngnOFbXJzhX2RiuVew9HI6eSm2GjiuQvx94Y87+hGrYjT1LjSL0G52YBosyiXPJnWjrTpf/rjyzucPQU9qqKSrYCpAjg9TvRVugwGj9eOxcc504CY7GkdIfnH5MPJeq0qVyL6jA3GKZGaoXmXyYy6P25ypxDzB4sJEUBtp6FxsgWOQ6M3hht2Ac4sCAPs72dqUe3XuclaYyG2OIdf9C/vaYadB2NUNziPnfyI5aP/IjK+ckTNSAa7fTvUQjCdGjvXQuag1fufnvr6zxFDbsg9svmSDDSouWEsg4o6NgI69Nx5PuRwr9/jdIBUQPAPxVQ1Rycqi9fHMGQijuz0bgMKBCwgwQBW5/LAU1ffsif1lwfKZBK3fvTlMlzGii+DwbkfTuCex06qDBAvwaYChkbr4FPvuKNnxwZE0CyCmQWWfPcUCtCEbhcCxQQZKzuZq4FlIyDflcoZGNDqgagaTKkAbOqqzsZQSGDpbTGaeysp806t3MGZ5ENAHoW0YB81SV3KO/ly06c7k2IhCnYdlGZ2K0BQABgl2X32JF/+cftt66VKkbYGzpxZzQJfzKf2fB++82LP0+2U8akcTKAhgIAAsqe/QSAek6/lrRsQwRblwxmxxLbN0B+mgh0T7fS0jJCCoceH+CrYSgmARNWqqLXKQPHtEBpL2rziSPRu2/rWCtPfuG2PImeaAHwQYcY4QhEbMnPC6dg6KgPmEU+6naJu5i1HnZNAsAXai63SU4KmCwKseI3u0QWu9IgUdxQcK0tFlosyKloeEPZPpvsKySb6bIYIPCrrCmDnSvmgNIsVwweaTZEr7jcFq9Tabwp5vi+rFULAEdGFEEqypQV1lYiZYzteOFMK/OQeplavhbjQtNm5YKayqwyNl0U2mbLbBSv08zbQ3yvEDQuzFuBPBChfAxpLeHzD/nsl9ge39i8QCkANZinoF3iA1JFPsLkIrY39KB448joeyopzPMypxfaAaiuKgCPp+9y05D7l6c1ZxVAdipao6W9x8A4pdZmLTc90aC3pIDj19qd3xWVBKBDOTQS7AnujGFIhITiHG+sPqrUEyBBQejwAZMSY+9iBHJP1lzUKcO5GFNSc4SNwoYFpmYgRXrD0TjVBMpwL8hsQF5i7F0MA04RlndT2U5b/kZ+TZjkBrtSzM9p5BXzkhOk8QrO9ZIRYidlAh6X7kmR9cx3AqhIQU9EyqqJ4Nm4IPcwgyom17dNaog8FRP7FFngFdl/82EW2n+R/uVUE2FN6nJLY1NTWJvXkQB6Kw1S3XrpAK2Exas5t5rzBeCLsPxawrbS5V7SIC2zL/gKjv08bF3bn6+wLKfKWio+LU9lbf4EufiBJ/8/8s1Oe5GEnzgUJylpkjOpLKEbUgVPbrXVOpqpq8mzxaEWzCJeOwJkCIpgzYA7MhG8em9NKYUWUmgAbs/FSif8eaBOmXmPzrTnWJ1LJ5UuaU9NuiyVpHuaWhL3QAQIJgedQE8ZnUKkODDZAS4L3YCaqG7CyT7obojsU2HFGALdQ8/e1G1Wdlf3UrMHdYedteo+IrtU93OyUr2UnB0NZfKhepKa7QepN/TzbF/vdfo5houMo/r69BcNdBhsMXTQ8B4jW42+bexlS+mmfVEjmWep6JYDRN15CK5Pn/ldnzn1oU59b+mCXwMmgzq/CIAo+x6u5NvCDk2qEu7P47yLUtLIyOikTjFH8g9zsf1eqQ23W09J0HXnjsKy38a2mEo1daUElbLCO6PAQvKWmquY3hDDFVUFNqThqLpXSax9CVjlFCoZiS9zuVA02gwza+GgsxCf0xJhK67TooAVMTWHASZHUVCEGAY5IcflqByWQzQkKRCgZox9SnCSI81hpdvABcYxecwmztNVKAPG1YZVwtTlmQ0zNEUzAMY7D2mRs8PJLe8kRlSjFHTaOEdoOha+YnJdUV4MBLKDSwTRXNUHssM9SAAn9/pWs6VGyREDhWfZhRv3GwLPSRxPRgIhJFchpN2JPEA8E1zqEIQbCBl5UGceLNg5I+GR57h/vha/21dXrlqdNn8pKnellEA8hUbR3GPoCT/HOSL82OPcLylKUctkYATqxDdgjojicjn6LcwdkjZmVOTC0a5cPtAy6cYr5ii66/ZsIGTl/eztbcTnivJO/R3pvop4qOPTESjRQhsddNFDHwMMMcKUx/7skcAnAo9Bj99vv4i+avd1SxKlZcm35/cT/5KuyGQrq6prauvqG3KN8r9rbmlty7d3FDq7uns2kql0JpvLF4qbpXKlWqs3mq022On2+oPhaDyBYATFcIKkaIbl+KkgziRZUTXdMC3bcb35IzCCYql0JpvLF4qlcqVawwmSqjearXaHZliOF0RJVlRNN8xfv//8tWzH9fwgjOJur58MhqOxTr9iMJrMllWrze5wutwexOvzB4JoKByJYniMICmaibMcn0gKYiotZeIkzXJCGS+EVNr8ky8pKimraNCoSbMWrdoMuqRO6SDAylGwEUSYUMaFVNpYl1cGiDChjAuptLEurwIQYUIZF1JpY11eFSDChDIupNLGurwaQIQJZVxIpY11eXWACBPKuJBKG5trIcKEMi6kMtbltQEiTCjjQipjXV4HIMKEMi6k0sa6vC5AhAllXEiljXV5PYAIE8q4kEob6/L6ACJMKONCKm2sW9+OTOF51AJf6oEx1k21zsXXCRATkbzJ9IUBgVAhlbG5EsXKhGVqiMQfdD3DZIse2WQQIMJU0vL9Uf6vQZjCHAJL1T1rCftoTFBg9FdfRFs4jV9L4T8XMWVBGERBHBTGmk1OToqj/w8RGFqbWS1aRsJlcg781ovCv8QjcXhE0mwLJx8+fGKL/+LGdE8QBlEQB0mQBlmQB4UxxxfFb8ZQ56QTZajVrezUvJSaZWY6Jye02RPJuP5fqvZxDQAAAA==) format('woff2');
            unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
        }
    `;
    let fontInjected = false;
    function ensureFontInjected() {
      if (fontInjected) return;
      const style = document.createElement("style");
      style.textContent = FONT_CSS;
      document.documentElement.appendChild(style);
      fontInjected = true;
    }
    const PALETTE_CSS = `
        :host { all: initial; }
        .wbp-backdrop {
            position: fixed;
            inset: 0;
            background: rgba(2, 6, 23, 0.7);
            display: flex;
            align-items: flex-start;
            justify-content: center;
            z-index: 2147483647;
            padding-top: 12vh;
            font-family: 'Roboto Flex', sans-serif;
            font-size: 15px;
            font-weight: 400;
            line-height: 1.5;
            letter-spacing: normal;
            color: #b2bac2;
        }
        /* Scoped reset so the palette renders identically on any host page,
           immune to the host site's own div/span/box-sizing/line-height rules. */
        .wbp-backdrop, .wbp-backdrop * {
            box-sizing: border-box;
            font-family: 'Roboto Flex', sans-serif;
            font-size: 15px;
            line-height: 1.5;
            letter-spacing: normal;
            text-transform: none;
            text-align: left;
            margin: 0;
        }
        .wbp-backdrop svg, .wbp-backdrop img {
            vertical-align: middle;
        }
        .wbp-container {
            width: 900px;
            max-width: 94vw;
            background: #0f172a;
            border: 1px solid #1e293b;
            border-radius: 6px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
            display: flex;
            flex-direction: column;
            overflow: hidden;
        }
        .wbp-container:focus {
            outline: none;
        }
        .wbp-search-row {
            display: flex;
            align-items: stretch;
            background: #020617;
            border-bottom: 1px solid #1e293b;
        }
        .wbp-search-row .wbp-input {
            border-bottom: none;
        }
        .wbp-close-btn {
            background: #0f172a;
            border: none;
            border-left: 1px solid #1e293b;
            color: #64748b;
            font-size: 16px;
            padding: 0 14px;
            cursor: pointer;
            margin-left: auto;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
        }
        .wbp-close-btn:hover {
            color: #e0e6ed;
            background: #1e293b;
        }
        .wbp-input {
            width: 100%;
            padding: 12px 16px;
            font-size: 15px;
            font-family: inherit;
            font-weight: 500;
            line-height: 1.2;
            color: #e0e6ed;
            background: #020617;
            border: none;
            border-bottom: 1px solid #1e293b;
            outline: none;
            caret-color: #3b82f6;
            box-sizing: border-box;
        }
        .wbp-input::placeholder { color: #475569; }
        .wbp-list {
            max-height: 380px;
            overflow-y: auto;
            padding: 4px 0;
        }
        .wbp-list::-webkit-scrollbar { width: 6px; }
        .wbp-list::-webkit-scrollbar-thumb { background: #1e293b; border-radius: 3px; }
        .wbp-empty {
            padding: 20px 16px;
            text-align: center;
            color: #475569;
            font-size: 14px;
        }
        .wbp-loading {
            padding: 20px 16px;
            text-align: center;
            color: #64748b;
            font-size: 14px;
        }
        @keyframes wbp-pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.4; }
        }
        .wbp-loading { animation: wbp-pulse 1.2s ease-in-out infinite; }
        .wbp-item {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 8px 16px;
            cursor: pointer;
            font-size: 15px;
            color: #b2bac2;
            transition: background 0.08s;
        }
        .wbp-item-active { background: #1e293b; color: #e0e6ed; }
        .wbp-item-selected { background: #172554; color: #93c5fd; }
        .wbp-item-selected.wbp-item-active { background: #1e3a5f; }
        .wbp-item-multi { background: #172554; color: #93c5fd; }
        .wbp-item-multi.wbp-item-active { background: #1e3a5f; }
        .wbp-item-num {
            flex: 0 0 28px;
            text-align: right;
            font-size: 12px;
            color: #475569;
            font-variant-numeric: tabular-nums;
        }
        .wbp-item-kind {
            flex: 0 0 22px;
            font-size: 14px;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .wbp-item-label {
            flex: 1 1 auto;
            min-width: 0;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            font-weight: 500;
        }
        .wbp-item-secondary {
            flex: 0 0 120px;
            font-size: 12px;
            color: #475569;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            text-align: right;
        }
        .wbp-item-alias {
            flex: 0 0 auto;
            font-size: 11px;
            color: #3b82f6;
            background: #172554;
            padding: 1px 6px;
            border-radius: 3px;
            font-family: monospace;
            text-align: center;
            white-space: nowrap;
            max-width: 90px;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .wbp-item-alias-empty { background: none; }
        .wbp-divider {
            height: 1px;
            background-color: #1e293b;
            margin: 4px 12px;
        }
        .wbp-preview {
            width: 100%;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            text-align: center;
            font-size: 11px;
            color: #3b82f6;
            margin-bottom: 4px;
        }
        .wbp-footer {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 6px;
            padding: 8px 16px 14px;
            border-top: 1px solid #1e293b;
            font-size: 12px;
            color: #475569;
            text-align: center;
        }
        .wbp-shortcuts {
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 8px 12px;
            font-size: 12px;
        }
        .wbp-shortcuts span {
            font-size: 12px;
        }
        .wbp-footer kbd {
            display: inline-block;
            padding: 1px 5px;
            font-size: 11px;
            font-family: 'Roboto Flex', sans-serif;
            color: #94a3b8;
            background: #1e293b;
            border: 1px solid #334155;
            border-radius: 3px;
        }

        .wbp-newtab-toggle {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 4px 12px;
            font-size: 13px;
            font-family: inherit;
            font-weight: 500;
            color: #94a3b8;
            background: #1e293b;
            border: 1px solid #334155;
            border-radius: 4px;
            cursor: pointer;
        }
        .wbp-newtab-toggle-active {
            color: #3b82f6;
            background: #172554;
            border-color: #3b82f6;
        }
        .wbp-profile-tabs {
            display: flex;
            align-items: center;
            border-bottom: 1px solid #1e293b;
            background: #020617;
        }
        .wbp-profile-tab-group {
            display: flex;
            flex: 1 1 0;
            min-width: 0;
            overflow-x: auto;
            overscroll-behavior-x: contain;
            -webkit-overflow-scrolling: touch;
            scrollbar-width: none;
        }
        .wbp-profile-tab-group::-webkit-scrollbar { display: none; }
        .wbp-open-multiple-indicator {
            display: inline-flex;
            flex: 0 0 auto;
            align-items: center;
            gap: 6px;
            padding: 0 12px;
            color: #64748b;
            font-size: 12px;
            font-weight: 500;
            line-height: 1.2;
            white-space: nowrap;
        }
        .wbp-profile-tab {
            flex: 0 0 auto;
            padding: 6px 16px;
            font-size: 12px;
            font-weight: 500;
            color: #64748b;
            background: none;
            border: none;
            border-bottom: 2px solid transparent;
            cursor: pointer;
            text-transform: capitalize;
            font-family: inherit;
        }
        .wbp-profile-tab:hover { color: #e0e6ed; }
        .wbp-profile-tab-active { color: #3b82f6; border-bottom-color: #3b82f6; }
        @media (max-width: 768px) {
            .wbp-backdrop { padding: 2.5vh 2.5vw 15vh; align-items: stretch; }
            .wbp-container { max-width: none; width: auto; flex: 1; }
            .wbp-list { flex: 1; max-height: none; }
            .wbp-input { font-size: 16px; padding: 10px 14px; }
            .wbp-footer { flex-direction: column; gap: 4px; text-align: center; }
            .wbp-item {
                gap: 6px; padding: 8px 10px; font-size: 16px;
            }
            .wbp-item-secondary { display: none; }
            .wbp-item-alias { font-size: 9px; padding: 1px 4px; }
            .wbp-item-num { flex: 0 0 20px; font-size: 10px; }
            .wbp-item-kind { flex: 0 0 20px; }
        }
        /* iPad-sized touch devices: make palette fill viewport with custom padding */
        @media (hover: none) and (min-width: 768px) {
            .wbp-backdrop { padding: 5vh 20vw 30vh; align-items: stretch; }
            .wbp-container { width: auto; max-width: none; flex: 1; max-height: none; }
            .wbp-list { flex: 1; max-height: none; }
        }
    `;
    const SVG_NS = "http://www.w3.org/2000/svg";
    const ICON_SPECS = {
      folder: {
        attrs: { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" },
        children: [["path", { d: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" }]]
      },
      bookmark: {
        attrs: { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" },
        children: [["path", { d: "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" }]]
      },
      bolt: {
        attrs: { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" },
        children: [["polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }]]
      },
      heart: {
        attrs: { width: 12, height: 12, viewBox: "0 0 24 24", fill: "currentColor", stroke: "currentColor", "stroke-width": 1, style: "color:#64748b;vertical-align:middle;margin-right:6px" },
        children: [["path", { d: "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" }]]
      },
      close: {
        attrs: { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" },
        children: [["line", { x1: 18, y1: 6, x2: 6, y2: 18 }], ["line", { x1: 6, y1: 6, x2: 18, y2: 18 }]]
      },
      tabs: {
        attrs: { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" },
        children: [["rect", { x: 3, y: 4, width: 18, height: 15, rx: 2 }], ["path", { d: "M3 8h18" }], ["path", { d: "M7 6h.01M10 6h.01" }]]
      },
      cards: {
        attrs: { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" },
        children: [["rect", { x: 3, y: 3, width: 8, height: 8, rx: 1.5 }], ["rect", { x: 13, y: 3, width: 8, height: 8, rx: 1.5 }], ["rect", { x: 3, y: 13, width: 8, height: 8, rx: 1.5 }], ["rect", { x: 13, y: 13, width: 8, height: 8, rx: 1.5 }]]
      }
    };
    function makeIcon(name) {
      const spec = ICON_SPECS[name];
      const svg = document.createElementNS(SVG_NS, "svg");
      for (const k in spec.attrs) svg.setAttribute(k, spec.attrs[k]);
      for (const [tag, cattrs] of spec.children) {
        const el = document.createElementNS(SVG_NS, tag);
        for (const k in cattrs) el.setAttribute(k, cattrs[k]);
        svg.appendChild(el);
      }
      return svg;
    }
    function mruKey(profile) {
      return "mru_" + profile;
    }
    function getMru(profile) {
      return GM_getValue(mruKey(profile), []) || [];
    }
    function recordMru(profile, id) {
      if (!id) return;
      GM_setValue(mruKey(profile), applyMru(getMru(profile), id, Date.now()));
    }
    function recordMruMany(profile, ids) {
      if (!ids.length) return;
      GM_setValue(mruKey(profile), applyMruMany(getMru(profile), ids, Date.now()));
    }
    const GOOGLE_URL = "https://www.google.com/search?q=";
    function copyText(text) {
      return new Promise((resolve) => {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(
            () => resolve(true),
            () => fallback()
          );
        } else {
          fallback();
        }
        function fallback() {
          try {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.documentElement.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
            resolve(true);
          } catch (_e) {
            resolve(false);
          }
        }
      });
    }
    function openNewBookmarkDialog(profile) {
      const params = new URLSearchParams({
        new: "1",
        url: location.href,
        name: (document.title || location.hostname).slice(0, 100)
      });
      if (profile) params.set("profile", profile);
      GM_openInTab(APP_URL + "/?" + params.toString(), { active: true, insert: true });
    }
    function navigateTo(url) {
      url = sanitizeUrl(url || "");
      if (/^\s*file:/i.test(url || "")) {
        GM_openInTab(url, { active: true, insert: true });
      } else {
        window.location.href = url;
      }
    }
    const HTML_ESCAPES2 = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    function escapeHtml2(value) {
      return String(value).replace(/[&<>"']/g, (character) => HTML_ESCAPES2[character]);
    }
    function openUrls(items, newTab) {
      if (items.length === 0) return false;
      const preferredMode = getOpenMultiplePreference().mode;
      if (items.length > 1 && preferredMode === "cards") {
        const page = renderSafariOpenUrlsPage(APP_URL, items);
        if (newTab) {
          const cardWindow = window.open("about:blank", "_blank");
          if (!cardWindow) {
            console.warn("[WebBookmarks] The bookmark cards tab could not be opened.");
            return false;
          }
          try {
            cardWindow.opener = null;
            cardWindow.document.open();
            cardWindow.document.write(page);
            cardWindow.document.close();
          } catch (error) {
            cardWindow.close();
            console.error("[WebBookmarks] Could not write the bookmark cards tab:", error);
            return false;
          }
          cardWindow.focus();
          return false;
        }
        document.open();
        document.write(page);
        document.close();
        return true;
      }
      if (newTab) {
        for (let i = 0; i < items.length; i++) {
          GM_openInTab(sanitizeUrl(items[i].url), { active: i === 0, insert: items.length === 1 });
        }
      } else {
        const firstUrl = sanitizeUrl(items[0].url);
        const firstIsFile = /^\s*file:/i.test(firstUrl);
        if (firstIsFile) navigateTo(firstUrl);
        for (let i = 1; i < items.length; i++) {
          GM_openInTab(sanitizeUrl(items[i].url), { active: false, insert: false });
        }
        if (!firstIsFile) navigateTo(firstUrl);
      }
      return !newTab;
    }
    let cachedGroups = null;
    let cachedProfile = null;
    let cachedProfiles = GM_getValue("cachedProfiles", null);
    let lastFetch = 0;
    const CACHE_TTL = 5 * 60 * 1e3;
    function getActiveProfile() {
      return GM_getValue("activeProfile", "home");
    }
    function setActiveProfile(profile) {
      GM_setValue("activeProfile", profile);
      cachedGroups = null;
      cachedProfile = null;
    }
    function getDisabledProfiles() {
      return new Set(GM_getValue("disabledProfiles", []));
    }
    function getLocalBookmarks(profile) {
      return GM_getValue("bookmarks_" + profile, null);
    }
    function setLocalBookmarks(profile, items) {
      GM_setValue("bookmarks_" + profile, items);
    }
    function itemsToGroups(items) {
      const map = /* @__PURE__ */ new Map();
      for (const b of items) {
        if (!b.isVisible) continue;
        const g = b.bookmarkGroup || "Ungrouped";
        if (!map.has(g)) map.set(g, []);
        map.get(g).push(b);
      }
      return [...map.entries()].map(([name, items2]) => ({ name, items: items2 }));
    }
    function requestApi(url) {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method: "GET",
          url,
          anonymous: false,
          headers: {},
          timeout: 15e3,
          onload(res) {
            const finalUrl = new URL(res.finalUrl || url);
            if (res.status === 401 || res.status === 403 || res.status >= 300 && res.status < 400 || finalUrl.origin !== APP_URL || finalUrl.pathname.startsWith("/cdn-cgi/access/") || res.status === 200 && /^\s*</.test(res.responseText)) {
              const error = new Error("Sign in to WebBookmarks, then reopen the palette.");
              error.name = "SignInRequiredError";
              return reject(error);
            }
            if (res.status !== 200) return reject(new Error("HTTP " + res.status));
            try {
              resolve(JSON.parse(res.responseText));
            } catch (e) {
              reject(e);
            }
          },
          onerror() {
            reject(new Error("Cannot reach WebBookmarks. Check your connection and sign in at " + APP_URL));
          },
          ontimeout() {
            reject(new Error("Request timed out"));
          }
        });
      });
    }
    function fetchBookmarks(profile) {
      return requestApi(profile ? API_BASE + "?profile=" + encodeURIComponent(profile) : API_BASE);
    }
    function fetchProfiles() {
      return requestApi(API_BASE + "/profiles");
    }
    async function getGroups() {
      const profile = getActiveProfile();
      if (cachedGroups && cachedProfile === profile && Date.now() - lastFetch < CACHE_TTL) return cachedGroups;
      const items = await fetchBookmarks(profile);
      setLocalBookmarks(profile, items);
      cachedGroups = itemsToGroups(items);
      cachedProfile = profile;
      lastFetch = Date.now();
      fetchProfiles().then((p) => {
        cachedProfiles = p;
        GM_setValue("cachedProfiles", p);
      }).catch((err) => console.error("[WebBookmarks] Failed to fetch profiles:", err));
      return cachedGroups;
    }
    let paletteOpen = false;
    let shadowHost = null;
    let activePaletteHandle = null;
    let pendingOpenObserver = null;
    getGroups().catch((err) => console.error("[WebBookmarks] Failed to prefetch bookmarks:", err));
    function buildEntries(groups, profiles) {
      const actions = [
        {
          kind: "action",
          label: "Add Current Page…",
          secondary: (document.title || location.hostname).slice(0, 60),
          alias: "add new save +",
          action: "new-bookmark"
        },
        {
          kind: "action",
          label: "Remove Paywall",
          secondary: "",
          alias: "",
          action: "remove-paywall"
        },
        {
          kind: "action",
          label: "Open Landing Page",
          secondary: APP_URL.replace(/^https?:\/\//, ""),
          alias: "home landing start",
          action: "open-landing"
        },
        {
          kind: "action",
          label: "Reload Bookmarks",
          secondary: "",
          alias: "",
          action: "reload"
        },
        {
          kind: "action",
          label: "Copy as Markdown link",
          secondary: "of highlighted bookmark",
          alias: "copy",
          action: "copy-markdown"
        },
        {
          kind: "action",
          label: "Keyboard Shortcuts",
          secondary: "press F1",
          alias: "help ? shortcuts",
          action: "cheatsheet"
        }
      ];
      actions.sort((a, b) => a.label.localeCompare(b.label));
      if (profiles && profiles.length > 1) {
        const disabled = getDisabledProfiles();
        for (const p of profiles) {
          if (p === "all") continue;
          actions.push({
            kind: "action",
            label: disabled.has(p) ? "Show Profile: " + p : "Hide Profile: " + p,
            secondary: disabled.has(p) ? "hidden" : "visible",
            alias: "",
            action: "toggle-profile-visibility",
            actionPayload: p
          });
        }
      }
      return buildPaletteEntries(groups, getMru(getActiveProfile()), actions);
    }
    function isIOSDevice2() {
      return /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    }
    function openPalette(groups, profiles, isLoading) {
      if (paletteOpen) return;
      paletteOpen = true;
      ensureFontInjected();
      let allEntries = groups ? buildEntries(groups, profiles) : [];
      let loading = isLoading || false;
      let query = "";
      let activeIndex = 0;
      let rowEls = [];
      let renderedList = [];
      let multiSelected = /* @__PURE__ */ new Set();
      let lastBookmark = null;
      const backdrop = document.createElement("div");
      backdrop.className = "wbp-backdrop";
      const container = document.createElement("div");
      container.className = "wbp-container";
      container.setAttribute("role", "dialog");
      container.setAttribute("aria-modal", "true");
      container.setAttribute("aria-label", "Command palette");
      container.tabIndex = -1;
      backdrop.appendChild(container);
      let newTabMode = false;
      const isTouchDevice = window.matchMedia("(hover: none)").matches;
      const searchRow = document.createElement("div");
      searchRow.className = "wbp-search-row";
      container.appendChild(searchRow);
      const form = document.createElement("form");
      form.style.display = "contents";
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        handleSubmit(isTouchDevice ? newTabMode : false);
      });
      searchRow.appendChild(form);
      const input = document.createElement("input");
      input.className = "wbp-input";
      input.placeholder = "Search… (> actions, / bookmarks, @ groups, * favorites)";
      input.type = "text";
      form.appendChild(input);
      const closeBtn = document.createElement("button");
      closeBtn.className = "wbp-close-btn";
      closeBtn.type = "button";
      closeBtn.appendChild(makeIcon("close"));
      closeBtn.addEventListener("click", close);
      searchRow.appendChild(closeBtn);
      const tabsEl = document.createElement("div");
      tabsEl.className = "wbp-profile-tabs";
      container.appendChild(tabsEl);
      const tabGroup = document.createElement("div");
      tabGroup.className = "wbp-profile-tab-group";
      tabsEl.appendChild(tabGroup);
      const indicator = document.createElement("span");
      indicator.className = "wbp-open-multiple-indicator";
      indicator.setAttribute("role", "status");
      tabsEl.appendChild(indicator);
      updateOpenMultipleIndicator = () => {
        const mode = getOpenMultiplePreference().mode;
        const label = mode === "cards" ? "Cards page" : "Browser tabs";
        const icon = makeIcon(mode);
        icon.setAttribute("aria-hidden", "true");
        icon.setAttribute("focusable", "false");
        indicator.setAttribute("aria-label", "Multiple bookmarks open in " + label);
        indicator.replaceChildren(icon, document.createTextNode(label));
      };
      updateOpenMultipleIndicator();
      renderTabs();
      function renderTabs() {
        tabGroup.replaceChildren();
        if (!profiles || profiles.length <= 1) return;
        const current = getActiveProfile();
        const disabled = getDisabledProfiles();
        for (const p of profiles) {
          if (p === "all" || disabled.has(p)) continue;
          const btn = document.createElement("button");
          btn.className = "wbp-profile-tab" + (p === current ? " wbp-profile-tab-active" : "");
          btn.textContent = p;
          btn.addEventListener("click", async () => {
            setActiveProfile(p);
            try {
              const newGroups = await getGroups();
              allEntries = buildEntries(newGroups, profiles);
              query = "";
              input.value = "";
              activeIndex = 0;
              multiSelected = /* @__PURE__ */ new Set();
              renderTabs();
              render();
            } catch (err) {
              console.error("[WebBookmarks] Failed to switch profile:", err);
            }
          });
          tabGroup.appendChild(btn);
        }
      }
      const listEl = document.createElement("div");
      listEl.className = "wbp-list";
      container.appendChild(listEl);
      const footer = document.createElement("div");
      footer.className = "wbp-footer";
      container.appendChild(footer);
      const previewEl = document.createElement("div");
      previewEl.className = "wbp-preview";
      footer.appendChild(previewEl);
      if (isTouchDevice) {
        const toggleBtn = document.createElement("button");
        toggleBtn.className = "wbp-newtab-toggle";
        toggleBtn.textContent = "→ Same tab";
        toggleBtn.addEventListener("click", () => {
          newTabMode = !newTabMode;
          toggleBtn.textContent = newTabMode ? "↗ New tab" : "→ Same tab";
          toggleBtn.className = "wbp-newtab-toggle" + (newTabMode ? " wbp-newtab-toggle-active" : "");
        });
        footer.appendChild(toggleBtn);
      } else {
        const hintsEl = document.createElement("div");
        hintsEl.className = "wbp-shortcuts";
        const hints = [
          ["↑↓", "navigate"],
          ["→", "expand group"],
          ["←", "back/clear"],
          ["Ctrl+Space", "select"],
          ["Enter", "open"],
          ["Ctrl+Enter", "new tab"],
          ["Esc", "close"],
          ["1-5", "open by number"]
        ];
        for (const [key, desc] of hints) {
          const s = document.createElement("span");
          const k = document.createElement("kbd");
          k.textContent = key;
          s.appendChild(k);
          s.appendChild(document.createTextNode(" " + desc));
          hintsEl.appendChild(s);
        }
        footer.appendChild(hintsEl);
      }
      function getFiltered() {
        const { searchPart, numberSelection } = detectNumberSelection(query);
        return { filtered: filterEntries(allEntries, searchPart), numberSelection };
      }
      function getNumbered(list) {
        return { displayList: list, bookmarkNumbers: assignBookmarkNumbers(list) };
      }
      function setActiveIndex(next) {
        if (rowEls[activeIndex]) rowEls[activeIndex].classList.remove("wbp-item-active");
        activeIndex = next;
        if (rowEls[activeIndex]) rowEls[activeIndex].classList.add("wbp-item-active");
        updateActivePreview();
      }
      function updateActivePreview() {
        const activeEl = rowEls[activeIndex];
        if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
        const entry = renderedList[activeIndex];
        if (entry?.kind === "bookmark" && entry.bookmark) {
          lastBookmark = entry.bookmark;
          previewEl.textContent = resolveBookmarkUrl(entry.bookmark, query);
        } else if (entry?.kind === "group" && entry.group) {
          previewEl.textContent = entry.group.items.length + " bookmarks — Enter to open all";
        } else if (entry?.kind === "action") {
          previewEl.textContent = "Action — Enter to execute";
        } else {
          previewEl.textContent = "";
        }
      }
      function render() {
        const { filtered: rawFiltered, numberSelection } = getFiltered();
        const { displayList: filtered, bookmarkNumbers } = getNumbered(rawFiltered, numberSelection);
        if (activeIndex >= filtered.length) activeIndex = Math.max(0, filtered.length - 1);
        renderedList = filtered;
        rowEls = [];
        listEl.replaceChildren();
        if (loading) {
          const loadingEl = document.createElement("div");
          loadingEl.className = "wbp-loading";
          loadingEl.textContent = "Loading bookmarks…";
          listEl.appendChild(loadingEl);
        } else if (filtered.length === 0) {
          const empty = document.createElement("div");
          empty.className = "wbp-empty";
          empty.textContent = "No matches";
          listEl.appendChild(empty);
        } else {
          let prevKind = null;
          for (let i = 0; i < filtered.length; i++) {
            const entry = filtered[i];
            if (prevKind !== null && prevKind !== entry.kind) {
              const divider = document.createElement("div");
              divider.className = "wbp-divider";
              listEl.appendChild(divider);
            }
            prevKind = entry.kind;
            const isActive = i === activeIndex;
            const seq = bookmarkNumbers.get(i);
            const isNumberSelected = seq != null && numberSelection?.has(seq);
            const isMultiSelected = multiSelected.has(i);
            const row = document.createElement("div");
            let cls = "wbp-item";
            if (isActive) cls += " wbp-item-active";
            if (isNumberSelected) cls += " wbp-item-selected";
            if (isMultiSelected) cls += " wbp-item-multi";
            row.className = cls;
            const iconName = entry.kind === "group" ? "folder" : entry.kind === "action" ? "bolt" : "bookmark";
            const numSpan = document.createElement("span");
            numSpan.className = "wbp-item-num";
            numSpan.textContent = isMultiSelected ? "✓" : seq != null ? String(seq) : "";
            const kindSpan = document.createElement("span");
            kindSpan.className = "wbp-item-kind";
            kindSpan.appendChild(makeIcon(iconName));
            const labelSpan = document.createElement("span");
            labelSpan.className = "wbp-item-label";
            if (entry.bookmark && entry.bookmark.isFavorite) labelSpan.appendChild(makeIcon("heart"));
            labelSpan.appendChild(document.createTextNode(entry.label || ""));
            const aliasSpan = document.createElement("span");
            aliasSpan.className = "wbp-item-alias" + (entry.alias ? "" : " wbp-item-alias-empty");
            aliasSpan.textContent = entry.alias || "";
            const secondarySpan = document.createElement("span");
            secondarySpan.className = "wbp-item-secondary";
            secondarySpan.textContent = entry.secondary || "";
            row.append(numSpan, kindSpan, labelSpan, aliasSpan, secondarySpan);
            rowEls[i] = row;
            row.addEventListener("mouseenter", () => {
              if (i !== activeIndex) setActiveIndex(i);
            });
            row.addEventListener("click", (ev) => {
              const nt = isTouchDevice ? newTabMode : ev.ctrlKey || ev.metaKey;
              if (multiSelected.size > 0) {
                if (multiSelected.has(i)) multiSelected.delete(i);
                else multiSelected.add(i);
                render();
              } else if (numberSelection) {
                openByNumbers(filtered, bookmarkNumbers, numberSelection, nt);
              } else {
                activateEntry(entry, nt);
              }
            });
            listEl.appendChild(row);
          }
        }
        updateActivePreview();
      }
      function activateEntry(entry, newTab) {
        const currentProfile = getActiveProfile();
        if (entry.kind === "group" && entry.group) {
          recordMruMany(
            currentProfile,
            entry.group.items.map((b) => b.id)
          );
          const openedInCurrentTab = openUrls(
            entry.group.items.map((b) => ({ name: b.name, url: b.url })),
            newTab
          );
          if (openedInCurrentTab) close();
        } else if (entry.kind === "bookmark" && entry.bookmark) {
          const targetUrl = resolveBookmarkUrl(entry.bookmark, query);
          recordMru(currentProfile, entry.bookmark.id);
          if (newTab) {
            GM_openInTab(sanitizeUrl(targetUrl), { active: true, insert: true });
          } else {
            navigateTo(targetUrl);
          }
          if (!newTab) close();
        } else if (entry.kind === "action" && entry.action === "google-search") {
          const u = GOOGLE_URL + encodeURIComponent(entry.actionPayload || "");
          if (newTab) GM_openInTab(u, { active: true, insert: true });
          else window.location.href = u;
          if (!newTab) close();
        } else if (entry.kind === "action" && entry.action === "new-bookmark") {
          openNewBookmarkDialog(currentProfile);
          close();
        } else if (entry.kind === "action" && entry.action === "cheatsheet") {
          showCheatsheet();
        } else if (entry.kind === "action" && entry.action === "copy-markdown") {
          if (!lastBookmark) {
            showToast("Highlight a bookmark first");
            return;
          }
          const bm = lastBookmark;
          copyText("[" + (bm.name || "") + "](" + bm.url + ")").then(
            (ok) => showToast(ok ? "Copied: " + (bm.name || "") : "Copy failed")
          );
        } else if (entry.kind === "action" && entry.action === "remove-paywall") {
          window.location.href = "https://removepaywalls.com/" + window.location.href;
          close();
        } else if (entry.kind === "action" && entry.action === "open-landing") {
          const landingUrl = APP_URL + "?landing=1";
          if (newTab) GM_openInTab(landingUrl, { active: true, insert: true });
          else window.location.href = landingUrl;
          if (!newTab) close();
        } else if (entry.kind === "action" && entry.action === "reload") {
          cachedGroups = null;
          cachedProfile = null;
          lastFetch = 0;
          getGroups().then((newGroups) => {
            allEntries = buildEntries(newGroups, profiles);
            query = "";
            input.value = "";
            activeIndex = 0;
            multiSelected = /* @__PURE__ */ new Set();
            render();
          }).catch((err) => {
            console.error("[WebBookmarks] Failed to reload bookmarks:", err);
          });
        } else if (entry.kind === "action" && entry.action === "select-profile") {
          setActiveProfile(entry.actionPayload);
          getGroups().then((newGroups) => {
            allEntries = buildEntries(newGroups, profiles);
            query = "";
            input.value = "";
            activeIndex = 0;
            multiSelected = /* @__PURE__ */ new Set();
            renderTabs();
            render();
          }).catch((err) => {
            console.error("[WebBookmarks] Failed to switch profile:", err);
          });
        } else if (entry.kind === "action" && entry.action === "toggle-profile-visibility") {
          const disabled = getDisabledProfiles();
          if (disabled.has(entry.actionPayload)) disabled.delete(entry.actionPayload);
          else disabled.add(entry.actionPayload);
          GM_setValue("disabledProfiles", [...disabled]);
          allEntries = buildEntries(cachedGroups || [], profiles);
          query = "";
          input.value = "";
          activeIndex = 0;
          multiSelected = /* @__PURE__ */ new Set();
          renderTabs();
          render();
        }
      }
      function openByNumbers(filtered, bookmarkNumbers, nums, newTab) {
        const currentProfile = getActiveProfile();
        const toOpen = [];
        const ids = [];
        for (const [idx, seq] of bookmarkNumbers) {
          if (nums.has(seq) && filtered[idx]?.bookmark) {
            const bm = filtered[idx].bookmark;
            ids.push(bm.id);
            toOpen.push({ name: bm.name, url: bm.url });
          }
        }
        if (toOpen.length > 0) {
          recordMruMany(currentProfile, ids);
          const openedInCurrentTab = openUrls(toOpen, newTab);
          if (openedInCurrentTab) close();
          else {
            query = "";
            input.value = "";
            activeIndex = 0;
            multiSelected = /* @__PURE__ */ new Set();
            render();
          }
        }
      }
      function openMultiSelected(filtered, newTab) {
        const currentProfile = getActiveProfile();
        const toOpen = [];
        const ids = [];
        for (const idx of multiSelected) {
          const entry = filtered[idx];
          if (entry?.kind === "bookmark" && entry.bookmark) {
            ids.push(entry.bookmark.id);
            toOpen.push({ name: entry.bookmark.name, url: entry.bookmark.url });
          } else if (entry?.kind === "group" && entry.group) {
            for (const b of entry.group.items) {
              ids.push(b.id);
              toOpen.push({ name: b.name, url: b.url });
            }
          }
        }
        if (toOpen.length > 0) {
          recordMruMany(currentProfile, ids);
          const openedInCurrentTab = openUrls(toOpen, newTab);
          if (openedInCurrentTab) close();
          else {
            query = "";
            input.value = "";
            activeIndex = 0;
            multiSelected = /* @__PURE__ */ new Set();
            render();
          }
        }
      }
      function handleSubmit(newTab) {
        const { filtered: rawFiltered, numberSelection } = getFiltered();
        const { displayList: filtered, bookmarkNumbers } = getNumbered(rawFiltered, numberSelection);
        if (multiSelected.size > 0) {
          openMultiSelected(filtered, newTab);
        } else if (numberSelection) {
          openByNumbers(filtered, bookmarkNumbers, numberSelection, newTab);
        } else if (filtered[activeIndex]) {
          activateEntry(filtered[activeIndex], newTab);
        }
      }
      function close() {
        document.removeEventListener("keydown", escHandler, true);
        window.removeEventListener("keydown", keyShield, true);
        window.removeEventListener("keyup", keyBlock, true);
        window.removeEventListener("keypress", keyBlock, true);
        backdrop.remove();
        if (shadowHost) {
          shadowHost.remove();
          shadowHost = null;
        }
        paletteOpen = false;
        activePaletteHandle = null;
        updateOpenMultipleIndicator = () => {
        };
      }
      const escHandler = (e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (cheatsheetVisible()) {
          hideCheatsheet();
          setTimeout(() => input.focus(), 0);
          return;
        }
        close();
      };
      let toastEl = null;
      let toastTimer = null;
      function showToast(msg) {
        if (!toastEl) {
          toastEl = document.createElement("div");
          toastEl.style.cssText = [
            "position:absolute",
            "bottom:60px",
            "left:50%",
            "transform:translateX(-50%)",
            "background:#1e293b",
            "color:#e0e6ed",
            "padding:8px 14px",
            "border-radius:4px",
            "font-size:13px",
            "box-shadow:0 4px 12px rgba(0,0,0,0.5)",
            "border:1px solid #334155",
            "z-index:20",
            "pointer-events:none"
          ].join(";");
          container.style.position = "relative";
          container.appendChild(toastEl);
        }
        toastEl.textContent = msg;
        toastEl.style.display = "block";
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          if (toastEl) toastEl.style.display = "none";
        }, 1800);
      }
      let cheatsheetEl = null;
      const cheatsheetKeyHandler = (e) => {
        if (!cheatsheetVisible()) return;
        if (e.key === "Escape" || e.key === "F1") {
          e.preventDefault();
          e.stopPropagation();
          hideCheatsheet();
          setTimeout(() => input.focus(), 0);
        }
      };
      const cheatsheetItems = [
        ["↑ ↓ / Ctrl+J Ctrl+K", "Navigate"],
        ["→", "Expand selected group"],
        ["← / Esc", "Back / clear / close"],
        ["Enter", "Open"],
        ["Ctrl+Enter", "Open in new tab"],
        ["Ctrl+Space", "Toggle multi-select"],
        ["1-9 (then Enter)", 'Open by number(s) — e.g. "foo 1,3-5"'],
        ["Tab / Shift+Tab", "Switch profile"],
        ["Ctrl+`", "Cycle through profiles"],
        ["Ctrl+Alt+/", "Toggle palette (outside palette)"],
        ["F1", "Show this cheatsheet"],
        ["? <query>", "Search Google"],
        ["> <query>", "Search actions only"],
        ["/ <query>", "Search bookmarks only"],
        ["@ <query>", "Search groups only"],
        ["* <query>", "Search favorites only"]
      ];
      function showCheatsheet() {
        document.addEventListener("keydown", cheatsheetKeyHandler, true);
        setTimeout(() => input.focus(), 0);
        if (cheatsheetEl) {
          cheatsheetEl.style.display = "flex";
          return;
        }
        cheatsheetEl = document.createElement("div");
        cheatsheetEl.style.cssText = [
          "position:absolute",
          "inset:0",
          "background:rgba(2,6,23,0.96)",
          "z-index:10",
          "padding:20px 24px",
          "overflow-y:auto",
          "display:flex",
          "flex-direction:column",
          "gap:12px"
        ].join(";");
        const header = document.createElement("div");
        header.style.cssText = "display:flex;justify-content:space-between;align-items:center;color:#e0e6ed;font-size:14px;font-weight:600";
        const headerTitle = document.createElement("span");
        headerTitle.textContent = "Keyboard Shortcuts";
        const headerHint = document.createElement("span");
        headerHint.style.cssText = "color:#64748b;font-size:12px";
        headerHint.textContent = "Click anywhere or press Esc to close";
        header.appendChild(headerTitle);
        header.appendChild(headerHint);
        cheatsheetEl.appendChild(header);
        const grid = document.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:220px 1fr;row-gap:6px;column-gap:16px;font-size:13px;align-items:baseline";
        for (const [k, d] of cheatsheetItems) {
          const a = document.createElement("div");
          a.style.cssText = "margin:0;padding:0;line-height:1.5;color:#94a3b8;font-family:monospace;font-size:13px;text-align:left;white-space:nowrap";
          a.textContent = k;
          const b = document.createElement("div");
          b.style.cssText = "margin:0;padding:0;line-height:1.5;color:#b2bac2;font-size:13px;text-align:left";
          b.textContent = d;
          grid.appendChild(a);
          grid.appendChild(b);
        }
        cheatsheetEl.appendChild(grid);
        cheatsheetEl.addEventListener("click", hideCheatsheet);
        container.style.position = "relative";
        container.style.minHeight = "min(70vh, 560px)";
        container.appendChild(cheatsheetEl);
      }
      function hideCheatsheet() {
        document.removeEventListener("keydown", cheatsheetKeyHandler, true);
        if (cheatsheetEl) cheatsheetEl.style.display = "none";
        container.style.minHeight = "";
      }
      function cheatsheetVisible() {
        return cheatsheetEl && cheatsheetEl.style.display !== "none";
      }
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) close();
      });
      container.addEventListener("mousedown", (e) => e.stopPropagation());
      input.addEventListener("input", () => {
        query = input.value;
        activeIndex = 0;
        multiSelected = /* @__PURE__ */ new Set();
        render();
      });
      function switchProfile(delta, visible) {
        const current = getActiveProfile();
        const idx = visible.indexOf(current);
        const nextProfile = visible[(idx + delta + visible.length) % visible.length];
        setActiveProfile(nextProfile);
        getGroups().then((newGroups) => {
          allEntries = buildEntries(newGroups, profiles);
          query = "";
          input.value = "";
          activeIndex = 0;
          multiSelected = /* @__PURE__ */ new Set();
          renderTabs();
          render();
        }).catch((err) => {
          console.error("[WebBookmarks] Failed to switch profile:", err);
        });
      }
      input.addEventListener("keydown", onPaletteKeydown);
      function onPaletteKeydown(e) {
        if (e.key === "Escape") {
          e.preventDefault();
          if (cheatsheetVisible()) {
            hideCheatsheet();
            return;
          }
          close();
          return;
        }
        if (e.key === "F1") {
          e.preventDefault();
          if (cheatsheetVisible()) hideCheatsheet();
          else showCheatsheet();
          return;
        }
        if (e.key === "ArrowDown" || e.ctrlKey && (e.key === "j" || e.key === "J")) {
          e.preventDefault();
          setActiveIndex(renderedList.length ? (activeIndex + 1) % renderedList.length : 0);
          return;
        }
        if (e.key === "ArrowUp" || e.ctrlKey && (e.key === "k" || e.key === "K")) {
          e.preventDefault();
          setActiveIndex(renderedList.length ? (activeIndex - 1 + renderedList.length) % renderedList.length : 0);
          return;
        }
        if (e.key === "ArrowRight") {
          const { filtered } = getFiltered();
          const entry = filtered[activeIndex];
          if (entry?.kind === "group" && entry.group) {
            e.preventDefault();
            query = entry.group.name;
            input.value = query;
            activeIndex = 0;
            multiSelected = /* @__PURE__ */ new Set();
            render();
          }
          return;
        }
        if (e.key === "ArrowLeft") {
          if (query) {
            e.preventDefault();
            query = "";
            input.value = "";
            activeIndex = 0;
            multiSelected = /* @__PURE__ */ new Set();
            render();
          }
          return;
        }
        if (e.key === " " && e.ctrlKey) {
          e.preventDefault();
          if (multiSelected.has(activeIndex)) multiSelected.delete(activeIndex);
          else multiSelected.add(activeIndex);
          render();
          return;
        }
        if (e.key === "Tab") {
          const disabled = getDisabledProfiles();
          const visible = (profiles || []).filter((p) => p !== "all" && !disabled.has(p));
          if (visible.length < 2) return;
          e.preventDefault();
          switchProfile(e.shiftKey ? -1 : 1, visible);
          return;
        }
        if (e.key === "`" && e.ctrlKey) {
          const disabled = getDisabledProfiles();
          const visible = (profiles || []).filter((p) => p !== "all" && !disabled.has(p));
          if (visible.length < 2) return;
          e.preventDefault();
          switchProfile(e.shiftKey ? -1 : 1, visible);
          return;
        }
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          handleSubmit(true);
          close();
          return;
        }
      }
      shadowHost = document.createElement("div");
      shadowHost.id = "wbp-shadow-host";
      const shadow = shadowHost.attachShadow({ mode: "open" });
      const styleEl = document.createElement("style");
      styleEl.textContent = PALETTE_CSS;
      shadow.appendChild(styleEl);
      shadow.appendChild(backdrop);
      document.documentElement.appendChild(shadowHost);
      document.addEventListener("keydown", escHandler, true);
      const keyShield = (e) => {
        if (!paletteOpen) return;
        e.stopImmediatePropagation();
        if (shadowHost && !e.composedPath().includes(shadowHost)) input.focus();
        onPaletteKeydown(e);
      };
      const keyBlock = (e) => {
        if (!paletteOpen) return;
        e.stopImmediatePropagation();
      };
      window.addEventListener("keydown", keyShield, true);
      window.addEventListener("keyup", keyBlock, true);
      window.addEventListener("keypress", keyBlock, true);
      (isIOSDevice2() ? container : input).focus({ preventScroll: true });
      render();
      activePaletteHandle = {
        close,
        setData(newGroups, newProfiles) {
          profiles = newProfiles;
          allEntries = buildEntries(newGroups, newProfiles);
          loading = false;
          renderTabs();
          render();
        },
        setError(msg, signInRequired = false) {
          loading = false;
          listEl.replaceChildren();
          const el = document.createElement("div");
          el.className = "wbp-empty";
          el.textContent = "Failed to load: " + msg;
          listEl.appendChild(el);
          if (signInRequired) {
            const button = document.createElement("button");
            button.textContent = "Sign in to WebBookmarks";
            button.addEventListener("click", () => {
              GM_openInTab(APP_URL, { active: true, insert: true });
            });
            el.appendChild(document.createElement("br"));
            el.appendChild(button);
          }
        }
      };
      return activePaletteHandle;
    }
    function cancelPendingOpen() {
      if (!pendingOpenObserver) return;
      pendingOpenObserver.disconnect();
      pendingOpenObserver = null;
    }
    function restorePaletteHost() {
      if (!paletteOpen || !shadowHost || shadowHost.isConnected || !document.documentElement) return false;
      document.documentElement.appendChild(shadowHost);
      const target = shadowHost.shadowRoot.querySelector(isIOSDevice2() ? ".wbp-container" : ".wbp-input");
      target.focus({ preventScroll: true });
      return true;
    }
    async function activatePalette() {
      if (paletteOpen) return;
      if (!document.documentElement) {
        if (!pendingOpenObserver) {
          pendingOpenObserver = new MutationObserver(() => {
            if (!document.documentElement) return;
            cancelPendingOpen();
            activatePalette();
          });
          pendingOpenObserver.observe(document, { childList: true, subtree: true });
        }
        return;
      }
      cancelPendingOpen();
      const profile = getActiveProfile();
      const profiles = cachedProfiles || ["home"];
      if (cachedGroups && cachedProfile === profile && Date.now() - lastFetch < CACHE_TTL) {
        openPalette(cachedGroups, profiles, false);
        return;
      }
      const localItems = getLocalBookmarks(profile);
      if (localItems) {
        const localGroups = itemsToGroups(localItems);
        const handle2 = openPalette(localGroups, profiles, false);
        getGroups().then((freshGroups) => {
          const freshProfiles = cachedProfiles || profiles;
          if (paletteOpen) handle2.setData(freshGroups, freshProfiles);
        }).catch((err) => {
          console.error("[WebBookmarks] Failed to refresh bookmarks:", err);
          if (paletteOpen && err.name === "SignInRequiredError") handle2.setError(err.message, true);
        });
        return;
      }
      const handle = openPalette(null, null, true);
      try {
        const groups = await getGroups();
        const freshProfiles = cachedProfiles || await fetchProfiles().catch(() => ["home"]);
        cachedProfiles = freshProfiles;
        if (paletteOpen) handle.setData(groups, freshProfiles);
      } catch (err) {
        console.error("[WebBookmarks] Failed to fetch bookmarks:", err);
        if (paletteOpen) handle.setError(err.message, err.name === "SignInRequiredError");
      }
    }
    window.addEventListener(
      "keydown",
      (e) => {
        const isSlash = e.code === "Slash" || e.key === "/" || e.key === "÷";
        if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && isSlash) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (restorePaletteHost()) return;
          if (pendingOpenObserver) {
            cancelPendingOpen();
            return;
          }
          if (paletteOpen) {
            if (activePaletteHandle) activePaletteHandle.close();
          } else {
            activatePalette();
          }
        }
      },
      true
    );
    GM_registerMenuCommand("Open WebBookmarks Palette", () => {
      if (!restorePaletteHost() && !paletteOpen) activatePalette();
    });
    registerMultiOpenModeMenu();
  })();
})();

# WebBookmarks Command Palette (Tampermonkey userscript)

A userscript that brings the WebBookmarks command palette to any page. It reaches the public API through Cloudflare Access; Tailscale is not required. Press
`Ctrl+Alt+/` to open it, search/filter bookmarks, and navigate.

## Opening while a page loads

The userscript runs at `document-start`, so the shortcut and Tampermonkey menu
command don't wait for the host page to finish loading. The palette can open
before the page has a head or body. Cached bookmarks appear immediately; without
a cache, the palette shows its loading state while the API request is pending.

If the document root doesn't exist yet, opening waits only for that root.
Pressing the shortcut again cancels the pending open.

Tampermonkey can't display the palette on browser-owned pages, before navigation
creates a document, or while the page blocks the browser's main thread.

Number selections use compact ranges, so large ranges do not freeze the page.

When opening multiple bookmarks, their tabs follow the bookmark list order. In
new-tab mode, the first bookmark is requested as active and the rest open in
the background. In current-tab mode, the first bookmark uses the current tab
when possible.

## Styling on restrictive pages

Many sites send a Content-Security-Policy that blocks inline `<style>` elements
or `data:` fonts. The palette uses a constructed stylesheet and the `FontFace`
API with embedded bytes, which those policies don't block. Don't add `<style>`
elements, `@font-face` rules or `style="..."` markup to the palette; setting
`element.style` from script is fine. The shadow host resets itself with inline
`all: initial !important`, because page rules such as `div { ... }` override
`:host` rules.

## Multiple-bookmark opening

The Tampermonkey menu has **Multi-open: Tabs** and **Multi-open: Cards**
commands. The selected command has a check mark. Cards opens an intermediate
page with one safe, escaped link per bookmark; Tabs opens every bookmark
directly. Cards is the default on iPhone and iPad, while Tabs is the default on
desktop browsers. A saved selection overrides the device default.
The palette shows the current mode at the right of the profile row, including
when no profile tabs are shown.
Cards opens in the current tab by default. Ctrl+Enter or the new-tab control
opens the hosted `/cards` page through
`GM_openInTab(cardsUrl, { active: true, insert: true })`, the same active-tab API
used for other websites. Tabs mode keeps its existing active and insertion behavior.
There is no blank-tab document writing or delayed focus request.

The URL fragment contains the selected bookmark IDs in order, not bookmark titles
or destination URLs. The cards page uses the app's existing authentication and
reads the full bookmark list, including hidden and other-profile records, then
displays only the requested IDs. Deleted records and load failures are shown
explicitly. Deploy the web app with `/cards` support before publishing this script.

The selection persists in GM storage under the key
`webBookmarks.openMultiplePreference` as a JSON record shaped like:

```json
{ "mode": "cards", "updatedAt": 1730000000000, "version": 1, "source": "userscript" }
```

The app-origin bridge keeps the GM value synchronized with the app's
`localStorage` value of the same key and the matching
`webbookmarks-open-multiple-sync` postMessage record. The message carries only the
record or a request marker; it never includes bookmark URLs or titles. The script
accepts only the configured public, LAN and Tailscale Web Bookmarks origins and
ignores self-echoes to avoid loops.

If the app page is open, the bridge updates both directions. Outside the app page,
GM storage remains the only persisted source of truth.

The bridge exchanges only the preference record (never bookmark URLs or names)
and accepts messages only from the configured app origins.
The app remains usable without the extension; synchronization happens when both
the app and a compatible userscript are active in that browser profile. Updating
the app does not update Tampermonkey automatically, so install the rebuilt
userscript separately. Cards require access to the hosted Web Bookmarks app.

## Architecture — one source of truth

The palette's **pure logic** (wildcard matching, number-selection parsing, URL
resolution, entry filtering, bookmark numbering, MRU) lives in a shared module,
**not** in this userscript:

```
src/WebBookmarks.Client/src/palette-core/   ← shared, tested (vitest)
```

Both surfaces consume it:

- the **React web app** (`CommandPalette.tsx`) imports it directly, and
- **this userscript** is **built** so the same module is bundled in.

So a fix to the filtering/matching/MRU logic is made **once** in `palette-core`
and both surfaces get it. Only host-specific code (DOM, `GM_*`, keyboard
handling, styling) is genuinely different between the two.

## Files

| File | Role |
|------|------|
| `src/palette.user.js` | **Source** — the userscript body; imports from `palette-core`. Edit this. |
| `src/header.txt` | The `==UserScript==` metadata block. **`@version` lives here.** |
| `build.mjs` | esbuild build: bundles the source + core, prepends `header.txt` as a banner. |
| `webbookmarks-palette.user.js` | **Generated output** — the shippable file. **Do not edit by hand** (it is overwritten on every build). |

## Production endpoint

The API endpoint is `https://web-bookmarks.headlonglabs.com/api/bookmarks`. Cloudflare Access restricts the API and web app to Microsoft identities. Sign in at `https://web-bookmarks.headlonglabs.com` in the same browser and browser profile as Tampermonkey. The userscript sends the browser's session cookies and does not need an API key or Tailscale.

If the session expires, the palette shows a sign-in button. Complete sign-in in the opened tab, then reopen the palette. Browser policies that block extension requests or session cookies can still prevent access.

## Build

```bash
cd tampermonkey
npm install        # first time only
npm run build      # regenerates webbookmarks-palette.user.js
```

## Tests

Run `npm test` in this folder for the API tests. After building, run
`npm test -- src/userscript-startup.test.js` in `src/WebBookmarks.Client`
for the bundled userscript's early-DOM, shortcut, cache and loading regressions.
Those tests reuse the client's existing Vitest and jsdom dependencies.
Run `Invoke-Pester .\Publish.Tests.ps1` for the publish-and-record checks.

## Distribution

The userscript ships as a **GitHub Release asset** in the headlonglabs repository.
The `@updateURL` / `@downloadURL` in `header.txt` point to the latest release.
Tampermonkey only auto-updates a client when `@version` **increases**.

Releases use the `tampermonkey-v<version>` tag pattern. The Gist previously used
for distribution is retained as a migration bridge for existing installs. The
publisher updates the Gist from the release asset and verifies its bytes.

### If updates aren't detected

In Tampermonkey's dashboard, open the script's **Settings** tab and enable
**Check for updates** under **Updates**. Also check the extension's update
interval and automatic installation settings. In the dashboard, look for a
local-modification indicator: Tampermonkey may stop automatic updates after
the script is edited locally, even when the update checkbox appears enabled.
Install the [latest released script](https://gist.githubusercontent.com/purduepete/7e7bb1d0855d688bf683069e786ac524/raw/webbookmarks-palette.user.js)
and accept the update to replace local edits. Don't delete the existing script,
since doing so can remove its saved preferences. Keep edits in the repository,
not the Tampermonkey editor.

To check immediately, use Tampermonkey's **Utilities > Check for userscript
updates**. The script's version should match the latest release. Tampermonkey's
update schedule and browser profile settings govern future checks.

## Publish checklist (any userscript change)

1. Edit the **source** — `src/palette.user.js` for host-specific behavior, or
   `../src/WebBookmarks.Client/src/palette-core/*` for shared logic (run its
   vitest suite: `cd ../src/WebBookmarks.Client && npm test`).
2. **Bump `@version`** in `src/header.txt` (never in the generated file — it's
   overwritten).
3. **Build:** `npm run build` (regenerates `webbookmarks-palette.user.js`).
4. Commit and push **both** the source and the regenerated file.
5. From the repository root, **publish and record** the exact pushed commit:
   ```powershell
   .\tampermonkey\Publish.ps1 -Commit HEAD
   ```

The command requires PowerShell 7.5+, GitHub CLI repository access, the sibling
`solution-deploy` checkout, GitHub Gist write access, and key-only SSH access to
the release-record folder on `jimbrownhome1`. If `GITHUB_TOKEN` or `GH_TOKEN`
overrides a stored `gh` credential without Gist write access, remove that
environment variable in the publishing process or use a token with both
repository and Gist access. It checks the committed bundle's metadata, requires
a version increase for changed content, creates and verifies a tagged GitHub
Release, updates and verifies the Gist, and then records the `tampermonkey`
component in Solution Directory.
The hosted app's `web` release record is unchanged.

If publication succeeded but updating the Gist or recording failed, fix the
error and rerun the same command. Identical release content is verified without
creating another release. Use `-VerifyOnly` with its source `-Commit` to verify
the release and Gist and record an existing release without updating either.

Before publishing, test the rebuilt userscript in Tampermonkey on a page that
loads slowly. Confirm the shortcut opens the palette while loading is still
pending. Automated browser fixtures use mocked GM APIs and don't verify the
extension's injection timing.

> ⚠️ Rollout caveat: the app-side bridge must publish the matching preference record
> and `localStorage` value. Older app builds keep GM storage as the source of truth
> until the app page is updated to the same `webbookmarks-open-multiple-sync`
> protocol.

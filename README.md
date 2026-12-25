# Web Bookmarks

## First entry

The initial bookmark list and profiles settle before the controls and content enter
together over 600ms. Saved data stays cache-first. A 40px ring appears after 250ms
when the first load is slow. Errors and sign-in reveal immediately; refreshes keep the
shell visible. Reduced motion removes the entrance and ring rotation.

Profile responses and saved profile lists must contain only strings. Profile read failures
are logged and shown with available bookmarks; a later successful bookmark read does not
clear the profile error. Usable saved profiles and bookmarks remain available offline.

A personal bookmark manager with a .NET 10 API, React frontend, and SQLite database on an OVHcloud VPS (`headlonglabs-vps`).

## Architecture

| Component | Technology                                     | Production host                            |
| --------- | ---------------------------------------------- | ------------------------------------------ |
| Frontend  | React 19 + Vite + Bootstrap 5                  | .NET API static hosting on `headlonglabs-vps` |
| API       | .NET 10 Minimal API + EF Core                  | systemd service, loopback port 8792        |
| Database  | SQLite (WAL)                                   | Single file in the app's shared data      |
| Auth      | Microsoft-only Cloudflare Access and Tailscale | —                                          |

## Features

- **Bookmark groups** — organized sidebar with filtering and one-click navigation
- **Shortcut aliases** — type a shortcut in the prompt to navigate instantly
- **Create / Edit bookmarks** — modal form with group dropdown (existing or new)
- **Alias conflict detection** — warns on partial matches (e.g. `_stwp` vs `_stwpl`) both in the modal and inline with ⚠ icons
- **Show / Hide hidden bookmarks** — toggle to reveal hidden bookmarks (dimmed at 40% opacity)
- **Bookmark visibility** — use the eye icon on a bookmark row to show or hide it without opening the editor
- **Visibility buttons** — use Options → View → Visibility to show or hide the row eye icons
- **Prompt mode** — optional browser prompt for quick shortcut-based navigation
- **Multiple-bookmark opening** — choose Options → Open multiple bookmarks → Browser tabs or Cards page. The current choice is also shown in the profile row and quick-command prompt. The choice is stored per browser profile; iPhone/iPad default to Cards page and desktop browsers default to tabs.
- When opening multiple bookmarks in browser tabs, Web Bookmarks requests focus on the first bookmark's tab. Browsers may ignore the focus request.
- When opening the cards page in a new tab, Web Bookmarks requests focus on that tab. Browsers may ignore the focus request.
- **Access gate** — Microsoft-only Cloudflare Access protects the public site; Tailscale protects the private app endpoint

The multiple-bookmark preference is synchronized between app `localStorage` and
the Tampermonkey profile's GM storage when the public app or a configured
private app address is open. Until a preference is explicitly selected, the app uses
the device default without saving a synthetic choice. The userscript must be
updated separately from the app; older script/app versions do not participate in
the preference bridge.

Cards uses the normal `/cards#ids=...` page. The fragment preserves selection
order and is not sent to the server. The page reads all bookmarks through the
authenticated API, including hidden and other-profile records, and displays only
the selected IDs. Missing bookmarks and read errors are shown explicitly.
Shortcut search terms, when needed, are also kept in the fragment so search-URL
bookmarks retain their resolved destinations. The Tampermonkey script opens this
page with `GM_openInTab` and `active: true`; deploy the web app before publishing
the matching script.

## Project Structure

```
src/
├── WebBookmarks.Api/        # .NET 10 Minimal API
└── WebBookmarks.Client/     # React + Vite (TypeScript)
deploy/                       # Release build, SQLite schema and release smoke test
migration-tool/               # SQLite provisioning, checks and copies
infra/                        # Bicep for the retired Azure hosting
.github/workflows/            # GitHub Actions CI/CD
azure.yaml                    # Azure Developer CLI manifest
```

## Local Development

On iPhone and iPad (including an iPad using a desktop user agent), dialogs and command palettes
open with focus on the dialog or Close button so the keyboard stays closed. Desktop input
autofocus remains enabled. Tap a field to edit; validation and keyboard focus navigation still work.
Initial dialog-container focus has no outline. In None startup mode, iPhone and iPad leave the page search unfocused.

### Quick Start

```powershell
.\start.ps1      # starts API + client dev servers, configures git hooks
.\stop.ps1        # stops both servers
```

### Prerequisites

- .NET 10 SDK (pinned in `global.json`)
- Node.js 20+

### API

```powershell
# Once: create a local SQLite database and point User Secrets at it
$db = "$env:LOCALAPPDATA\web-bookmarks\dev.db"
dotnet run --project migration-tool -- provision-sqlite $db deploy/sqlite/001_initial.sql
dotnet user-secrets set "ConnectionStrings:WebBookmarksSqlite" "Data Source=$db" --project src/WebBookmarks.Api

dotnet run --project src/WebBookmarks.Api
# → http://localhost:5288  (Swagger at /swagger)
```

## Authentication

Production traffic enters through Microsoft-only Cloudflare Access or the Tailscale private service. In gateway mode, the API does not ask for an extra key. Local development continues to support the optional `ApiKey` middleware described in [`docs/authentication.md`](docs/authentication.md).

Local development can use `ApiKey` from User Secrets. Production sets `GatewayAuth=true`; Cloudflare Access and Tailscale control entry, so the browser and Tampermonkey script do not prompt for a second key.

> 📖 See [`docs/authentication.md`](docs/authentication.md) for the legacy API-key mode and production gateway setup.

### Frontend

```bash
cd src/WebBookmarks.Client
npm install
npm run dev
# → http://localhost:5173  (proxies /api → localhost:5288)
```

### Tampermonkey userscript

The command palette is also available as a Tampermonkey userscript. The script calls the public API through Cloudflare Access. Sign in at the public site in the same browser profile; Tailscale is not required. It shares its
pure logic with the web app (via `src/WebBookmarks.Client/src/palette-core`) and
is **built** from source with esbuild — the shipped file is generated, so edit
`tampermonkey/src/`, not the generated `.user.js`.

```bash
cd tampermonkey
npm install
npm run build   # regenerates tampermonkey/webbookmarks-palette.user.js
```

> 📖 Build details, the file layout, and the publish checklist (bump version →
> build → publish a GitHub Release) are in [`tampermonkey/README.md`](tampermonkey/README.md).

## Pre-commit Hooks

A git pre-commit hook runs TypeScript (`tsc`) and .NET build checks before every commit. It is automatically configured when you run `.\start.ps1`, or you can set it up manually:

```bash
git config core.hooksPath .githooks
```

To skip in an emergency: `git commit --no-verify`

## Deployment

### Current production hosting

The production app runs on the OVHcloud VPS `headlonglabs-vps` (Ubuntu, systemd). Its own Cloudflare tunnel and Access app restrict the public hostname to your sign-in, and Tailscale Serve provides private access on port 8792. No public ports are open. The shared VPS toolkit in solution-deploy (`vps/`, driven by `vps/apps.json`) owns the server setup, releases, Cloudflare ingress, rebuild runbook and home backups. To release, build with `deploy\Build-WebBookmarksRelease.ps1`, pack it with `tar -czf web-bookmarks-<commit>.tar.gz -C <output> .`, copy it to the VPS and run `sudo bash ~/vps/linux/bootstrap.sh release web-bookmarks <tarball>`. The API uses a local SQLite database and listens only on loopback. The Tampermonkey script uses the public hostname with the browser's Cloudflare Access session, so Tailscale is not required.

The Azure App Service (`webbookmarksapi`), its plan, and the Static Web App were deleted on 2026-10-18, along with the Azure deploy workflow. The original bookmark rows are still in the shared Azure SQL database.

The PostgreSQL database was retired on 12/24/2026 and its final dump is archived on jimbrownhome.

### SQLite database

Set `ConnectionStrings__WebBookmarksSqlite=Data Source=<absolute path>`. SQLite is the only provider: `DatabaseProvider` can be `Sqlite` or unset, and any other value stops startup.

- The API opens the file with `Mode=ReadWrite`, so it never creates a database. Startup fails unless the file exists, uses WAL and has the `webbookmarkitems` table. Every connection sets `busy_timeout=5000` and `synchronous=FULL`.
- `/healthz` reads the bookmarks table and returns 503 if the file or table is unusable.
- `ReadOnly=true` returns 503 for every write request on every route while reads and `/healthz` keep working. Use it while moving data.
- Create a database only with the migration tool: `dotnet deploy/migration-tool/WebBookmarks.Migration.dll provision-sqlite <db> deploy/sqlite/001_initial.sql`. The tool also exports, imports, compares and checks SQLite copies, and it still verifies and imports snapshot files exported from Azure SQL or PostgreSQL. Row hashes use model types, and copies keep the highest Id ever issued, so deleted Ids are never reused. Run the tool without arguments for its commands.
- Back up a live database with `VACUUM INTO` (`snapshot-sqlite` where there is no `sqlite3` CLI), never by copying the file. Verify a copy with `check-sqlite`. Copies are not in WAL mode, so run `enable-wal` (or the solution-deploy `vps/linux/bootstrap.sh restore-db` step) before starting the app on a restored copy.
- `node deploy/Test-WebBookmarksRelease.mjs --release <published dir>` checks a published release end to end against temporary databases (Node 22.13+). CI runs it on Linux.

## Infrastructure (retired Azure hosting)

`infra/main.bicep` and `azure.yaml` describe the old Azure hosting and are kept for reference. The current API cannot run on it, because SQL Server support was removed. The old deployment command was:

```bash
az deployment group create \
  --resource-group jimbpersonal-rg \
  --template-file infra/main.bicep \
  --parameters infra/main.parameters.json \
  --parameters sqlAdminLogin=YOUR_ADMIN sqlAdminPassword=YOUR_PASSWORD
```

This provisions: App Service Plan, App Service (with managed identity), Static Web App, Azure SQL Server + Database, and links the SWA backend.

## Live URLs

| Component        | URL                                                |
| ---------------- | -------------------------------------------------- |
| Web App          | https://web-bookmarks.headlonglabs.com/              |
| Private app      | https://headlonglabs-vps.tail8ad282.ts.net:8792    |
| Tampermonkey API | https://web-bookmarks.headlonglabs.com/api/bookmarks |

## Browser Setup: Allow Pop-ups

When opening multiple bookmarks via a shortcut, the browser needs permission to open multiple tabs. To allow pop-ups for this site:

### Edge

1. Go to `edge://settings/content/popups`
2. Under **Allow**, click **Add**
3. Enter the site URL (e.g. `https://web-bookmarks.headlonglabs.com`)
4. Click **Add**

### Chrome

1. Go to `chrome://settings/content/popups`
2. Under **Allowed to send pop-ups and use redirects**, click **Add**
3. Enter the site URL
4. Click **Add**

### Safari (macOS)

1. Navigate to the site
2. Go to **Safari → Settings → Websites → Pop-up Windows**
3. Find the site in the list and set it to **Allow**

### Safari (iPad/iPhone)

1. Open **Settings → Safari**
2. Turn off **Block Pop-ups**

> Note: iOS/iPadOS Safari does not support per-site pop-up settings.

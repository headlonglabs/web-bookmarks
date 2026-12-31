# Web Bookmarks

.NET 10 API, React client and SQLite, hosted on `headlonglabs-vps`, plus a Tampermonkey userscript. Details: `README.md`.

- Local: `.\start.ps1` and `.\stop.ps1`
- Checks, as in `.github/workflows/ci.yml`: lint, `npx tsc -b`, `npm test` and `dotnet build src/WebBookmarks.Api/WebBookmarks.Api.csproj -c Release`
- Release only when asked: `C:\Files\Dev\main\solution-deploy\Ship.ps1 web-bookmarks`.

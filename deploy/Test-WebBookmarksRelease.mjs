// Smoke test for a published Web Bookmarks release on SQLite. Runs on Windows and Linux.
// Usage: node Test-WebBookmarksRelease.mjs --release <published dir> [--dotnet <dotnet path>]
// Requires Node 22.13+ (node:sqlite) and the ASP.NET Core 10 runtime. Uses only temporary databases.
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const args = process.argv.slice(2);
const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const release = path.resolve(option('--release', ''));
const dotnet = option('--dotnet', 'dotnet');
const apiDll = path.join(release, 'WebBookmarks.Api.dll');
const toolDll = path.join(release, 'deploy', 'migration-tool', 'WebBookmarks.Migration.dll');
const schema = path.join(release, 'deploy', 'sqlite', '001_initial.sql');
for (const file of [apiDll, toolDll, schema]) if (!fs.existsSync(file)) throw new Error(`Missing release file: ${file}`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-smoke-'));
const results = [];
const step = async (name, action) => {
    await action();
    results.push(name);
    console.log(`ok  ${name}`);
};

const tool = (...toolArgs) => {
    const run = spawnSync(dotnet, [toolDll, ...toolArgs], { encoding: 'utf8' });
    return { status: run.status, output: `${run.stdout}${run.stderr}` };
};
const toolOk = (...toolArgs) => {
    const run = tool(...toolArgs);
    assert.equal(run.status, 0, `migration-tool ${toolArgs[0]} failed:\n${run.output}`);
    return run.output;
};
const provision = (name) => {
    const db = path.join(work, name);
    toolOk('provision-sqlite', db, schema);
    return db;
};

const freePort = () => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        server.close(() => resolve(port));
    });
});

async function startApi(db, extraEnv = {}, expectFailure = false) {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(dotnet, [apiDll], {
        cwd: release,
        env: {
            ...process.env,
            ASPNETCORE_ENVIRONMENT: 'Production',
            ASPNETCORE_URLS: base,
            DatabaseProvider: 'Sqlite',
            ConnectionStrings__WebBookmarksSqlite: `Data Source=${db}`,
            GatewayAuth: 'true',
            ...extraEnv,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    child.stdout.on('data', (chunk) => { log += chunk; });
    child.stderr.on('data', (chunk) => { log += chunk; });
    const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
        const code = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve('running'), 250))]);
        if (code !== 'running') {
            if (expectFailure) return { code, log };
            throw new Error(`API exited with ${code} during startup:\n${log}`);
        }
        try {
            const response = await fetch(`${base}/healthz`);
            if (response.status === 200) {
                if (expectFailure) {
                    child.kill();
                    throw new Error('API started but was expected to fail closed.');
                }
                return {
                    base,
                    log: () => log,
                    stop: async () => { child.kill(); await exited; },
                };
            }
        } catch (error) {
            if (error instanceof Error && error.message.includes('expected to fail')) throw error;
        }
    }
    child.kill();
    throw new Error(`API did not become healthy within 45 s:\n${log}`);
}

async function call(base, method, route, body) {
    const response = await fetch(`${base}${route}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: response.status, json, text };
}

const unicodeName = 'Ünïcødé ☕ 日本 — “quotes”';
const ids = {};

try {
    const db1 = provision('db1.db');

    await step('provisioned database uses WAL', () => {
        const db = new DatabaseSync(db1, { readOnly: true });
        assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
        db.close();
    });

    let api = await startApi(db1);
    const base = api.base;

    await step('healthz reports healthy', async () => {
        const health = await call(base, 'GET', '/healthz');
        assert.equal(health.status, 200);
        assert.deepEqual(health.json, { status: 'healthy' });
    });

    await step('create bookmarks (Unicode, empty strings, nulls, booleans)', async () => {
        const create = async (key, item) => {
            const response = await call(base, 'POST', '/api/bookmarks', item);
            assert.equal(response.status, 201, response.text);
            ids[key] = response.json.id;
        };
        await create('a', { name: unicodeName, shortcut: 'UNI', description: null, url: 'https://example.com/ü', isVisible: true, bookmarkGroup: 'Grp', sortOrder: 1, profile: 'home', isFavorite: false });
        await create('b', { name: 'Empty', shortcut: '', description: '', url: '', isVisible: false, bookmarkGroup: '', sortOrder: 2, profile: 'all', isFavorite: true });
        await create('c', { name: 'Work', shortcut: 'wk', isVisible: true, bookmarkGroup: 'Grp', sortOrder: 0, profile: 'work' });
        await create('d', { name: 'ToDelete', isVisible: true, bookmarkGroup: 'Z', sortOrder: 9, profile: 'home' });
        assert.ok(ids.a < ids.b && ids.b < ids.c && ids.c < ids.d);
    });

    await step('list filters, profile "all" and ordering', async () => {
        const visible = await call(base, 'GET', '/api/bookmarks?profile=home');
        assert.deepEqual(visible.json.map((b) => b.id), [ids.a, ids.d]);
        const all = await call(base, 'GET', '/api/bookmarks?profile=home&includeHidden=true');
        assert.deepEqual(all.json.map((b) => b.id), [ids.b, ids.a, ids.d]);
    });

    await step('get, update and Unicode round trip', async () => {
        const item = await call(base, 'GET', `/api/bookmarks/${ids.a}`);
        assert.equal(item.json.name, unicodeName);
        assert.equal(item.json.description, null);
        const updated = await call(base, 'PUT', `/api/bookmarks/${ids.a}`, { ...item.json, description: 'desc' });
        assert.equal(updated.status, 204);
        assert.equal((await call(base, 'GET', `/api/bookmarks/${ids.a}`)).json.description, 'desc');
        assert.equal((await call(base, 'GET', '/api/bookmarks/999999')).status, 404);
    });

    await step('check-alias is case-insensitive and honors excludeId', async () => {
        const match = await call(base, 'GET', '/api/bookmarks/check-alias?alias=uni');
        assert.equal(match.json.isDuplicate, true);
        assert.deepEqual(match.json.matches.map((m) => m.id), [ids.a]);
        assert.equal((await call(base, 'GET', '/api/bookmarks/check-alias?alias=zzz')).json.isDuplicate, false);
        assert.equal((await call(base, 'GET', `/api/bookmarks/check-alias?alias=UNI&excludeId=${ids.a}`)).json.isDuplicate, false);
    });

    await step('groups and profiles', async () => {
        assert.deepEqual((await call(base, 'GET', '/api/bookmarks/groups?profile=home')).json, ['Grp', 'Z']);
        assert.deepEqual((await call(base, 'GET', '/api/bookmarks/groups?profile=work&exact=true')).json, ['Grp']);
        assert.deepEqual((await call(base, 'GET', '/api/bookmarks/profiles')).json, ['all', 'home', 'work']);
    });

    await step('reorder', async () => {
        const reorder = await call(base, 'POST', '/api/bookmarks/reorder', [{ id: ids.a, sortOrder: 5 }, { id: ids.c, sortOrder: 6 }]);
        assert.equal(reorder.status, 204);
        assert.equal((await call(base, 'GET', `/api/bookmarks/${ids.a}`)).json.sortOrder, 5);
    });

    await step('favorite toggle, including 2 concurrent toggles', async () => {
        const first = await call(base, 'PATCH', `/api/bookmarks/${ids.a}/favorite`);
        assert.deepEqual(first.json, { id: ids.a, isFavorite: true });
        await Promise.all([call(base, 'PATCH', `/api/bookmarks/${ids.a}/favorite`), call(base, 'PATCH', `/api/bookmarks/${ids.a}/favorite`)]);
        assert.equal((await call(base, 'GET', `/api/bookmarks/${ids.a}`)).json.isFavorite, true);
        assert.equal((await call(base, 'PATCH', '/api/bookmarks/999999/favorite')).status, 404);
    });

    await step('bulk create, bulk update, bulk delete', async () => {
        const created = await call(base, 'POST', '/api/bookmarks/bulk', [
            { name: 'Bulk 1', isVisible: true, bookmarkGroup: 'B', sortOrder: 1, profile: 'home' },
            { name: 'Bulk 2', isVisible: true, bookmarkGroup: 'B', sortOrder: 2, profile: 'home' },
        ]);
        assert.deepEqual(created.json, { imported: 2 });
        const bulkIds = (await call(base, 'GET', '/api/bookmarks?includeHidden=true')).json.filter((b) => b.bookmarkGroup === 'B').map((b) => b.id);
        assert.equal(bulkIds.length, 2);
        const updated = await call(base, 'PUT', '/api/bookmarks/bulk', { ids: bulkIds, profile: 'work', isFavorite: true });
        assert.deepEqual(updated.json, { updated: 2 });
        const deleted = await call(base, 'POST', '/api/bookmarks/bulk-delete', bulkIds);
        assert.deepEqual(deleted.json, { deleted: 2 });
    });

    await step('delete and unsafe-scheme validation', async () => {
        assert.equal((await call(base, 'DELETE', `/api/bookmarks/${ids.d}`)).status, 204);
        assert.equal((await call(base, 'GET', `/api/bookmarks/${ids.d}`)).status, 404);
        const unsafe = await call(base, 'POST', '/api/bookmarks', { name: 'x', url: 'java\tscript:alert(1)', isVisible: true, sortOrder: 0 });
        assert.equal(unsafe.status, 400);
    });

    await step('static site is served', async () => {
        if (!fs.existsSync(path.join(release, 'wwwroot', 'index.html'))) throw new Error('wwwroot/index.html missing from release');
        const page = await fetch(`${base}/`);
        assert.equal(page.status, 200);
        assert.match(await page.text(), /<html/i);
    });

    await api.stop();

    const snap1 = path.join(work, 'snap1.json');
    let snapshot1;
    await step('export-sqlite captures rows and Id high-water mark above MAX(Id)', () => {
        toolOk('export-sqlite', db1, snap1);
        snapshot1 = JSON.parse(fs.readFileSync(snap1, 'utf8'));
        const maxId = Math.max(...snapshot1.Rows.map((row) => row[0]));
        assert.equal(maxId, ids.c);
        assert.ok(snapshot1.IdHighWater > maxId, `high-water ${snapshot1.IdHighWater} should exceed MAX(Id) ${maxId} after deletes`);
        const rowB = snapshot1.Rows.find((row) => row[0] === ids.b);
        assert.deepEqual([rowB[2], rowB[3], rowB[6], rowB[10]], ['', '', false, true]);
        const rowC = snapshot1.Rows.find((row) => row[0] === ids.c);
        assert.equal(rowC[3], null);
    });

    const db2 = provision('db2.db');
    await step('import-sqlite + compare-sqlite round trip is exact', () => {
        toolOk('import-sqlite', snap1, db2);
        toolOk('compare-sqlite', snap1, db2);
        const snap2 = path.join(work, 'snap2.json');
        toolOk('export-sqlite', db2, snap2);
        const snapshot2 = JSON.parse(fs.readFileSync(snap2, 'utf8'));
        assert.equal(snapshot2.SnapshotSha256, snapshot1.SnapshotSha256);
        assert.equal(snapshot2.IdHighWater, snapshot1.IdHighWater);
    });

    await step('import-sqlite refuses a non-empty target', () => {
        assert.notEqual(tool('import-sqlite', snap1, db2).status, 0);
    });

    await step('compare-sqlite detects a changed row', () => {
        const db3 = provision('db3.db');
        toolOk('import-sqlite', snap1, db3);
        const db = new DatabaseSync(db3);
        db.prepare('UPDATE webbookmarkitems SET "Shortcut" = NULL WHERE "Id" = ?').run(ids.b);
        db.close();
        assert.notEqual(tool('compare-sqlite', snap1, db3).status, 0);
    });

    await step('check-sqlite reports a healthy copy', () => {
        assert.match(toolOk('check-sqlite', db2), /"status":"Healthy"/);
    });

    await step('snapshot-sqlite copy matches, then enable-wal makes it startable', async () => {
        const copy = path.join(work, 'snapshot.db');
        assert.match(toolOk('snapshot-sqlite', db2, copy), /"journalMode":"delete"/);
        assert.notEqual(tool('snapshot-sqlite', db2, copy).status, 0, 'snapshot-sqlite must not overwrite');
        toolOk('compare-sqlite', snap1, copy);
        assert.notEqual((await startApi(copy, {}, true)).code, 0, 'a non-WAL copy must not start');
        toolOk('enable-wal', copy);
        const running = await startApi(copy);
        assert.equal((await call(running.base, 'GET', `/api/bookmarks/${ids.a}`)).json.name, unicodeName);
        await running.stop();
    });

    api = await startApi(db2);
    await step('copied database never reuses a deleted Id', async () => {
        const created = await call(api.base, 'POST', '/api/bookmarks', { name: 'After copy', isVisible: true, bookmarkGroup: 'Grp', sortOrder: 3, profile: 'home' });
        assert.equal(created.status, 201);
        assert.equal(created.json.id, snapshot1.IdHighWater + 1);
        assert.equal((await call(api.base, 'GET', `/api/bookmarks/${ids.a}`)).json.name, unicodeName);
    });
    await api.stop();

    api = await startApi(db2, { ReadOnly: 'true' });
    await step('ReadOnly rejects every mutation and keeps reads and healthz', async () => {
        assert.equal((await call(api.base, 'GET', '/api/bookmarks')).status, 200);
        assert.equal((await call(api.base, 'GET', '/healthz')).status, 200);
        assert.equal((await call(api.base, 'POST', '/api/bookmarks', { name: 'x', isVisible: true, sortOrder: 0 })).status, 503);
        assert.equal((await call(api.base, 'PUT', `/api/bookmarks/${ids.a}`, { name: 'x', isVisible: true, sortOrder: 0 })).status, 503);
        assert.equal((await call(api.base, 'PATCH', `/api/bookmarks/${ids.a}/favorite`)).status, 503);
        assert.equal((await call(api.base, 'DELETE', `/api/bookmarks/${ids.a}`)).status, 503);
        assert.equal((await call(api.base, 'POST', '/api/bookmarks/bulk-delete', [ids.a])).status, 503);
        assert.equal((await call(api.base, 'GET', `/api/bookmarks/${ids.a}`)).status, 200);
    });
    await api.stop();

    await step('startup fails closed on a missing database file', async () => {
        const failed = await startApi(path.join(work, 'missing.db'), {}, true);
        assert.notEqual(failed.code, 0);
        assert.equal(fs.existsSync(path.join(work, 'missing.db')), false, 'a missing database must not be created');
    });

    await step('startup fails closed on a non-WAL database', async () => {
        const file = path.join(work, 'rollback-journal.db');
        const db = new DatabaseSync(file);
        db.exec('PRAGMA journal_mode=DELETE;');
        db.exec(fs.readFileSync(schema, 'utf8'));
        db.close();
        assert.notEqual((await startApi(file, {}, true)).code, 0);
    });

    await step('startup fails closed when the table is missing', async () => {
        const file = path.join(work, 'no-table.db');
        const db = new DatabaseSync(file);
        db.exec('PRAGMA journal_mode=WAL; CREATE TABLE other(x);');
        db.close();
        assert.notEqual((await startApi(file, {}, true)).code, 0);
    });

    await step('healthz returns 503 when the table disappears while running', async () => {
        const db4 = provision('db4.db');
        const running = await startApi(db4);
        const db = new DatabaseSync(db4);
        db.exec('DROP TABLE webbookmarkitems;');
        db.close();
        const health = await call(running.base, 'GET', '/healthz');
        await running.stop();
        assert.equal(health.status, 503);
        assert.equal(health.json.status, 'unhealthy');
    });

    console.log(JSON.stringify({ status: 'passed', platform: `${process.platform}-${process.arch}`, checks: results.length }));
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}

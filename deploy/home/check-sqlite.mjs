// Verifies a pulled Web Bookmarks SQLite copy. Prints JSON; exits non-zero unless the copy is usable.
// Usage: node check-sqlite.mjs <file.db>
import { DatabaseSync } from 'node:sqlite';

const file = process.argv[2];
if (!file) throw new Error('usage: node check-sqlite.mjs <file.db>');
const db = new DatabaseSync(file, { readOnly: true });
try {
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
    const columns = db.prepare("SELECT name FROM pragma_table_info('webbookmarkitems') ORDER BY cid").all().map((c) => c.name);
    const expected = ['Id', 'Name', 'Shortcut', 'Description', 'URL', 'URLs', 'IsVisible', 'BookmarkGroup', 'SortOrder', 'Profile', 'IsFavorite'];
    const rows = Number(db.prepare('SELECT COUNT(*) AS c FROM webbookmarkitems').get().c);
    const highWater = Number(db.prepare("SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='webbookmarkitems'), 0) AS s").get().s);
    const ok = integrity === 'ok' && columns.join(',') === expected.join(',');
    console.log(JSON.stringify({ ok, integrity, rows, idHighWater: highWater }));
    process.exitCode = ok ? 0 : 1;
} finally {
    db.close();
}

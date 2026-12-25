using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;
using Npgsql;
using NpgsqlTypes;

const string Usage = """
    Usage:
      export <snapshot.json>                       Azure SQL source -> snapshot
      export-postgres <snapshot.json>              PostgreSQL (WEBBOOKMARKS_MIGRATOR_CONNECTION) -> snapshot
      export-sqlite <database.db> <snapshot.json>  SQLite -> snapshot
      verify <snapshot.json>
      import <snapshot.json>                       snapshot -> empty PostgreSQL table
      compare <snapshot.json>                      PostgreSQL rows vs snapshot
      provision-sqlite <database.db> <schema.sql>  create a new WAL database from the schema
      import-sqlite <snapshot.json> <database.db>  snapshot -> empty provisioned SQLite table
      compare-sqlite <snapshot.json> <database.db> SQLite rows vs snapshot
      check-sqlite <database.db>                   integrity (required), journal mode, row count
      snapshot-sqlite <database.db> <copy.db>      consistent VACUUM INTO copy of a live database
      enable-wal <database.db>                     set WAL on a restored copy (VACUUM INTO copies are not WAL)
    """;

string Arg(int index) => args.Length > index ? Path.GetFullPath(args[index]) : throw new ArgumentException(Usage);
int expectedArgs = args.FirstOrDefault() switch
{
    "export" or "export-postgres" or "verify" or "import" or "compare" or "check-sqlite" or "enable-wal" => 2,
    "export-sqlite" or "provision-sqlite" or "import-sqlite" or "compare-sqlite" or "snapshot-sqlite" => 3,
    _ => -1
};
if (args.Length != expectedArgs) throw new ArgumentException(Usage);

switch (args[0])
{
    case "export": await ExportAsync(Arg(1)); break;
    case "export-postgres": await ExportPostgresAsync(Arg(1)); break;
    case "export-sqlite": await ExportSqliteAsync(Arg(1), Arg(2)); break;
    case "verify": await VerifyAsync(Arg(1)); break;
    case "import": await ImportAsync(Arg(1)); break;
    case "compare": await CompareAsync(Arg(1)); break;
    case "provision-sqlite": await ProvisionSqliteAsync(Arg(1), Arg(2)); break;
    case "import-sqlite": await ImportSqliteAsync(Arg(1), Arg(2)); break;
    case "compare-sqlite": await CompareSqliteAsync(Arg(1), Arg(2)); break;
    case "check-sqlite": await CheckSqliteAsync(Arg(1)); break;
    case "snapshot-sqlite": await SnapshotSqliteAsync(Arg(1), Arg(2)); break;
    case "enable-wal": await EnableWalAsync(Arg(1)); break;
}

static async Task ExportAsync(string outputPath)
{
    var connectionString = "Server=tcp:sqlgkhw25ijhyzzy.database.windows.net,1433;Database=webportfolio;Authentication=Active Directory Default;Encrypt=True;TrustServerCertificate=False;Connect Timeout=30;";
    await using var connection = new SqlConnection(connectionString);
    await connection.OpenAsync();

    var tables = new List<(string Schema, string Name)>();
    await using (var command = connection.CreateCommand())
    {
        command.CommandText = """
            SELECT s.name, t.name
            FROM sys.tables AS t
            JOIN sys.schemas AS s ON s.schema_id=t.schema_id
            WHERE t.name=N'webbookmarkitems' AND s.name IN(N'wb',N'dbo')
            ORDER BY CASE WHEN s.name=N'wb' THEN 0 ELSE 1 END;
            """;
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) tables.Add((reader.GetString(0), reader.GetString(1)));
    }
    if (tables.Count != 1)
        throw new InvalidOperationException($"Expected exactly one WebBookmarks table in wb/dbo; found {tables.Count}.");
    var table = tables[0];

    var columns = new List<ColumnInfo>();
    await using (var command = connection.CreateCommand())
    {
        command.CommandText = """
            SELECT c.name, TYPE_NAME(c.user_type_id), c.max_length, c.is_nullable, c.is_identity, dc.definition
            FROM sys.columns AS c
            JOIN sys.tables AS t ON c.object_id=t.object_id
            JOIN sys.schemas AS s ON t.schema_id=s.schema_id
            LEFT JOIN sys.default_constraints AS dc ON dc.parent_object_id=c.object_id AND dc.parent_column_id=c.column_id
            WHERE s.name=@schema AND t.name=@table
            ORDER BY c.column_id;
            """;
        command.Parameters.AddWithValue("schema", table.Schema);
        command.Parameters.AddWithValue("table", table.Name);
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            columns.Add(new ColumnInfo(reader.GetString(0), reader.GetString(1), reader.GetInt16(2),
                reader.GetBoolean(3), reader.GetBoolean(4), reader.IsDBNull(5) ? null : reader.GetString(5)));
        }
    }
    ValidateColumns(columns);

    var quotedColumns = string.Join(", ", columns.Select(column => QuoteSqlServer(column.Name)));
    var rows = new List<object?[]>();
    await using (var command = connection.CreateCommand())
    {
        command.CommandText = $"SELECT {quotedColumns} FROM {QuoteSqlServer(table.Schema)}.{QuoteSqlServer(table.Name)} ORDER BY [Id];";
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) rows.Add(ReadCanonicalRow(reader, columns));
    }
    long highWater;
    await using (var command = connection.CreateCommand())
    {
        command.CommandText = """
            SELECT CONVERT(bigint, ic.last_value)
            FROM sys.identity_columns AS ic
            JOIN sys.tables AS t ON ic.object_id=t.object_id
            JOIN sys.schemas AS s ON t.schema_id=s.schema_id
            WHERE s.name=@schema AND t.name=@table AND ic.name=N'Id';
            """;
        command.Parameters.AddWithValue("schema", table.Schema);
        command.Parameters.AddWithValue("table", table.Name);
        var value = await command.ExecuteScalarAsync();
        highWater = value is null or DBNull ? 0 : Convert.ToInt64(value, CultureInfo.InvariantCulture);
    }
    await WriteSnapshotAsync(outputPath, "sqlgkhw25ijhyzzy.database.windows.net", "webportfolio", table.Schema, columns, rows, highWater);
}

static async Task ExportPostgresAsync(string outputPath)
{
    var columns = CanonicalColumns();
    await using var connection = new NpgsqlConnection(GetTargetConnectionString());
    await connection.OpenAsync();
    // One repeatable-read snapshot so rows and the identity high-water mark agree.
    await using var transaction = await connection.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead);
    await using (var check = new NpgsqlCommand("""
        SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name='webbookmarkitems' ORDER BY ordinal_position;
        """, connection, transaction))
    {
        var names = new List<string>();
        await using var reader = await check.ExecuteReaderAsync();
        while (await reader.ReadAsync()) names.Add(reader.GetString(0));
        ValidateColumnNames(names);
    }
    var rows = new List<object?[]>();
    var list = string.Join(", ", columns.Select(column => QuotePostgres(column.Name)));
    await using (var command = new NpgsqlCommand($"SELECT {list} FROM public.webbookmarkitems ORDER BY \"Id\";", connection, transaction))
    await using (var reader = await command.ExecuteReaderAsync())
        while (await reader.ReadAsync()) rows.Add(ReadCanonicalRow(reader, columns));
    var highWater = await GetPostgresHighWaterAsync(connection, transaction);
    await transaction.CommitAsync();
    var builder = new NpgsqlConnectionStringBuilder(connection.ConnectionString);
    await WriteSnapshotAsync(outputPath, builder.Host ?? "", builder.Database ?? "", "public", columns, rows, highWater);
}

static async Task ExportSqliteAsync(string databasePath, string outputPath)
{
    var columns = CanonicalColumns();
    await using var connection = OpenSqlite(databasePath, SqliteOpenMode.ReadOnly);
    await connection.OpenAsync();
    await using var transaction = (SqliteTransaction)await connection.BeginTransactionAsync();
    await ValidateSqliteColumnsAsync(connection, transaction);
    var rows = new List<object?[]>();
    var list = string.Join(", ", columns.Select(column => QuotePostgres(column.Name)));
    await using (var command = connection.CreateCommand())
    {
        command.Transaction = transaction;
        command.CommandText = $"SELECT {list} FROM webbookmarkitems ORDER BY \"Id\";";
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) rows.Add(ReadCanonicalRow(reader, columns));
    }
    var highWater = await GetSqliteHighWaterAsync(connection, transaction);
    await transaction.CommitAsync();
    await WriteSnapshotAsync(outputPath, "sqlite", Path.GetFileName(databasePath), "main", columns, rows, highWater);
}

static async Task VerifyAsync(string path)
{
    var snapshot = await LoadSnapshotAsync(path);
    Console.WriteLine(JsonSerializer.Serialize(new { status = "Verified", rows = snapshot.Rows.Length,
        snapshot.IdHighWater, snapshotSha256 = snapshot.SnapshotSha256 }));
}

static async Task ImportAsync(string path)
{
    var snapshot = await LoadSnapshotAsync(path);
    var connectionString = GetTargetConnectionString();
    await using var connection = new NpgsqlConnection(connectionString);
    await connection.OpenAsync();
    await using var transaction = await connection.BeginTransactionAsync();
    var existing = await CountRowsAsync(connection, transaction);
    if (existing != 0) throw new InvalidOperationException("The target table is not empty; refusing to import into existing data.");

    var names = string.Join(", ", snapshot.Columns.Select(column => QuotePostgres(column.Name)));
    var placeholders = string.Join(", ", snapshot.Columns.Select((_, index) => $"${index + 1}"));
    await using var command = new NpgsqlCommand($"INSERT INTO public.webbookmarkitems ({names}) VALUES ({placeholders});", connection, transaction);
    foreach (var column in snapshot.Columns)
        command.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = GetNpgsqlType(column.SqlType), Value = DBNull.Value });

    foreach (var row in snapshot.Rows)
    {
        for (var index = 0; index < row.Length; index++)
            command.Parameters[index].Value = FromJson(row[index], snapshot.Columns[index].SqlType) ?? DBNull.Value;
        await command.ExecuteNonQueryAsync();
    }
    // Never move the identity below an Id the source already issued (deleted rows included).
    await using (var sequence = new NpgsqlCommand("""
        SELECT setval(pg_get_serial_sequence('public.webbookmarkitems','Id'),
                      GREATEST(COALESCE(MAX("Id"), 0), $1, 1),
                      GREATEST(COALESCE(MAX("Id"), 0), $1) > 0)
        FROM public.webbookmarkitems;
        """, connection, transaction))
    {
        sequence.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Bigint, Value = snapshot.IdHighWater ?? 0 });
        await sequence.ExecuteScalarAsync();
    }
    await transaction.CommitAsync();
    Console.WriteLine(JsonSerializer.Serialize(new { status = "Imported", rows = snapshot.Rows.Length, snapshot.IdHighWater, snapshot.SnapshotSha256 }));
}

static async Task CompareAsync(string path)
{
    var snapshot = await LoadSnapshotAsync(path);
    await using var connection = new NpgsqlConnection(GetTargetConnectionString());
    await connection.OpenAsync();
    await using var transaction = await connection.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead);
    var columns = string.Join(", ", snapshot.Columns.Select(column => QuotePostgres(column.Name)));
    var hashes = new List<string>();
    await using (var command = new NpgsqlCommand($"SELECT {columns} FROM public.webbookmarkitems ORDER BY \"Id\";", connection, transaction))
    await using (var reader = await command.ExecuteReaderAsync())
        while (await reader.ReadAsync()) hashes.Add(HashJson(ReadCanonicalRow(reader, snapshot.Columns)));
    var highWater = await GetPostgresHighWaterAsync(connection, transaction);
    await transaction.CommitAsync();
    ReportComparison(snapshot, hashes, highWater);
}

static async Task ProvisionSqliteAsync(string databasePath, string schemaPath)
{
    if (File.Exists(databasePath) || File.Exists(databasePath + "-wal") || File.Exists(databasePath + "-shm"))
        throw new InvalidOperationException($"Refusing to provision over an existing database: {databasePath}");
    var schema = await File.ReadAllTextAsync(schemaPath);
    Directory.CreateDirectory(Path.GetDirectoryName(databasePath)!);
    await using (var connection = OpenSqlite(databasePath, SqliteOpenMode.ReadWriteCreate))
    {
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA journal_mode=WAL;";
        var mode = (string?)await command.ExecuteScalarAsync();
        if (!string.Equals(mode, "wal", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Could not enable WAL (journal_mode={mode}).");
        await using var transaction = (SqliteTransaction)await connection.BeginTransactionAsync();
        command.Transaction = transaction;
        command.CommandText = schema;
        await command.ExecuteNonQueryAsync();
        await ValidateSqliteColumnsAsync(connection, transaction);
        await transaction.CommitAsync();
    }
    SqliteConnection.ClearAllPools();
    Console.WriteLine(JsonSerializer.Serialize(new { status = "Provisioned", database = databasePath, schemaSha256 = HashText(schema) }));
}

static async Task ImportSqliteAsync(string path, string databasePath)
{
    var snapshot = await LoadSnapshotAsync(path);
    await using (var connection = OpenSqlite(databasePath, SqliteOpenMode.ReadWrite))
    {
        await connection.OpenAsync();
        await RequireWalAsync(connection);
        await using var transaction = (SqliteTransaction)await connection.BeginTransactionAsync();
        await ValidateSqliteColumnsAsync(connection, transaction);
        await using (var count = connection.CreateCommand())
        {
            count.Transaction = transaction;
            count.CommandText = "SELECT (SELECT COUNT(*) FROM webbookmarkitems) + (SELECT COUNT(*) FROM sqlite_sequence WHERE name='webbookmarkitems');";
            if ((long)(await count.ExecuteScalarAsync())! != 0)
                throw new InvalidOperationException("The target SQLite table is not empty; refusing to import into existing data.");
        }
        var names = string.Join(", ", snapshot.Columns.Select(column => QuotePostgres(column.Name)));
        var placeholders = string.Join(", ", snapshot.Columns.Select((_, index) => $"$p{index}"));
        await using (var insert = connection.CreateCommand())
        {
            insert.Transaction = transaction;
            insert.CommandText = $"INSERT INTO webbookmarkitems ({names}) VALUES ({placeholders});";
            for (var index = 0; index < snapshot.Columns.Length; index++) insert.Parameters.Add(new SqliteParameter($"$p{index}", DBNull.Value));
            foreach (var row in snapshot.Rows)
            {
                for (var index = 0; index < row.Length; index++)
                    insert.Parameters[index].Value = ToSqlite(FromJson(row[index], snapshot.Columns[index].SqlType));
                await insert.ExecuteNonQueryAsync();
            }
        }
        // Explicit Id inserts already raise sqlite_sequence to MAX(Id); also honor the source high-water mark.
        await using (var sequence = connection.CreateCommand())
        {
            sequence.Transaction = transaction;
            sequence.CommandText = """
                UPDATE sqlite_sequence SET seq = MAX(seq, $hw) WHERE name='webbookmarkitems';
                INSERT INTO sqlite_sequence(name, seq)
                SELECT 'webbookmarkitems', $hw WHERE $hw > 0 AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='webbookmarkitems');
                """;
            sequence.Parameters.AddWithValue("$hw", snapshot.IdHighWater ?? 0);
            await sequence.ExecuteNonQueryAsync();
        }
        await transaction.CommitAsync();
        await using var checkpoint = connection.CreateCommand();
        checkpoint.CommandText = "PRAGMA wal_checkpoint(TRUNCATE);";
        await checkpoint.ExecuteNonQueryAsync();
    }
    SqliteConnection.ClearAllPools();
    Console.WriteLine(JsonSerializer.Serialize(new { status = "Imported", database = databasePath, rows = snapshot.Rows.Length, snapshot.IdHighWater, snapshot.SnapshotSha256 }));
}

static async Task CompareSqliteAsync(string path, string databasePath)
{
    var snapshot = await LoadSnapshotAsync(path);
    var hashes = new List<string>();
    long highWater;
    await using (var connection = OpenSqlite(databasePath, SqliteOpenMode.ReadOnly))
    {
        await connection.OpenAsync();
        await using var transaction = (SqliteTransaction)await connection.BeginTransactionAsync();
        await ValidateSqliteColumnsAsync(connection, transaction);
        await using (var command = connection.CreateCommand())
        {
            command.Transaction = transaction;
            command.CommandText = $"SELECT {string.Join(", ", snapshot.Columns.Select(column => QuotePostgres(column.Name)))} FROM webbookmarkitems ORDER BY \"Id\";";
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync()) hashes.Add(HashJson(ReadCanonicalRow(reader, snapshot.Columns)));
        }
        highWater = await GetSqliteHighWaterAsync(connection, transaction);
        await transaction.CommitAsync();
    }
    SqliteConnection.ClearAllPools();
    ReportComparison(snapshot, hashes, highWater);
}

static async Task CheckSqliteAsync(string databasePath)
{
    string integrity, mode;
    long rows, highWater;
    await using (var connection = OpenSqlite(databasePath, SqliteOpenMode.ReadOnly))
    {
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA integrity_check;";
        integrity = (string)(await command.ExecuteScalarAsync())!;
        command.CommandText = "PRAGMA journal_mode;";
        mode = (string)(await command.ExecuteScalarAsync())!;
        await using var transaction = (SqliteTransaction)await connection.BeginTransactionAsync();
        await ValidateSqliteColumnsAsync(connection, transaction);
        command.Transaction = transaction;
        command.CommandText = "SELECT COUNT(*) FROM webbookmarkitems;";
        rows = (long)(await command.ExecuteScalarAsync())!;
        highWater = await GetSqliteHighWaterAsync(connection, transaction);
        await transaction.CommitAsync();
    }
    SqliteConnection.ClearAllPools();
    var ok = integrity == "ok";
    Console.WriteLine(JsonSerializer.Serialize(new { status = ok ? "Healthy" : "Unhealthy", database = databasePath, integrity, journalMode = mode, rows, idHighWater = highWater }));
    if (!ok) throw new InvalidOperationException($"SQLite integrity_check failed: {integrity}.");
}

static async Task SnapshotSqliteAsync(string databasePath, string copyPath)
{
    if (File.Exists(copyPath)) throw new InvalidOperationException($"Refusing to overwrite {copyPath}.");
    Directory.CreateDirectory(Path.GetDirectoryName(copyPath)!);
    await using (var connection = OpenSqlite(databasePath, SqliteOpenMode.ReadWrite))
    {
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "VACUUM INTO $path;";
        command.Parameters.AddWithValue("$path", copyPath);
        await command.ExecuteNonQueryAsync();
    }
    SqliteConnection.ClearAllPools();
    await CheckSqliteAsync(copyPath);
}

static async Task EnableWalAsync(string databasePath)
{
    await using (var connection = OpenSqlite(databasePath, SqliteOpenMode.ReadWrite))
    {
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA journal_mode=WAL;";
        var mode = (string?)await command.ExecuteScalarAsync();
        if (!string.Equals(mode, "wal", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException($"Could not enable WAL (journal_mode={mode}).");
    }
    SqliteConnection.ClearAllPools();
    Console.WriteLine(JsonSerializer.Serialize(new { status = "WalEnabled", database = databasePath }));
}

static void ReportComparison(LoadedSnapshot snapshot, List<string> hashes, long targetHighWater)
{
    var targetHash = HashText(string.Join("\n", hashes));
    var matches = hashes.Count == snapshot.RowSha256.Length && hashes.SequenceEqual(snapshot.RowSha256, StringComparer.Ordinal);
    if (!matches || targetHash != snapshot.SnapshotSha256)
        throw new InvalidOperationException($"Row parity failed: source={snapshot.Rows.Length}, target={hashes.Count}.");
    if (snapshot.IdHighWater is { } sourceHighWater && targetHighWater < sourceHighWater)
        throw new InvalidOperationException($"Target Id high-water mark {targetHighWater} is below the source's {sourceHighWater}; deleted Ids could be reused.");
    Console.WriteLine(JsonSerializer.Serialize(new { status = "Compared", rows = hashes.Count,
        sourceSnapshotSha256 = snapshot.SnapshotSha256, targetSnapshotSha256 = targetHash, everyRowMatched = true,
        sourceIdHighWater = snapshot.IdHighWater, targetIdHighWater = targetHighWater }));
}

static async Task WriteSnapshotAsync(string outputPath, string server, string database, string schema,
    IReadOnlyList<ColumnInfo> columns, List<object?[]> rows, long? highWater)
{
    var rowHashes = rows.Select(HashJson).ToArray();
    var snapshot = new SourceSnapshot(server, database, schema, "webbookmarkitems",
        DateTimeOffset.Now.ToString("O", CultureInfo.InvariantCulture), columns, rows, rowHashes, HashText(string.Join("\n", rowHashes)), highWater);
    Directory.CreateDirectory(Path.GetDirectoryName(outputPath)!);
    await File.WriteAllTextAsync(outputPath, JsonSerializer.Serialize(snapshot, new JsonSerializerOptions { WriteIndented = true }));
    Console.WriteLine(JsonSerializer.Serialize(new { status = "Exported", table = $"{schema}.webbookmarkitems", rows = rows.Count,
        columns = columns.Select(column => new { column.Name, column.SqlType, column.MaxLength, column.Nullable, column.Identity, column.DefaultDefinition }),
        idHighWater = highWater, snapshot.SnapshotSha256 }));
}

static async Task<LoadedSnapshot> LoadSnapshotAsync(string path)
{
    using var document = JsonDocument.Parse(await File.ReadAllTextAsync(path));
    var root = document.RootElement;
    if (root.GetProperty("SourceSchema").GetString() is not ("wb" or "dbo" or "public" or "main") || root.GetProperty("SourceTable").GetString() != "webbookmarkitems")
        throw new InvalidOperationException("Snapshot source table is outside the WebBookmarks allowlist.");
    var columns = root.GetProperty("Columns").Deserialize<ColumnInfo[]>() ?? throw new InvalidOperationException("Snapshot columns missing.");
    ValidateColumns(columns);
    var rows = root.GetProperty("Rows").EnumerateArray()
        .Select(row => row.EnumerateArray().Select(value => value.Clone()).ToArray()).ToArray();
    var rowHashes = root.GetProperty("RowSha256").EnumerateArray().Select(value => value.GetString()!).ToArray();
    var expected = root.GetProperty("SnapshotSha256").GetString()!;
    long? highWater = root.TryGetProperty("IdHighWater", out var hw) && hw.ValueKind == JsonValueKind.Number ? hw.GetInt64() : null;
    if (rows.Length != rowHashes.Length || !string.Equals(HashText(string.Join("\n", rowHashes)), expected, StringComparison.Ordinal))
        throw new InvalidOperationException("Snapshot integrity check failed.");
    for (var index = 0; index < rows.Length; index++)
    {
        if (rows[index].Length != columns.Length || HashJson(rows[index].Select((value, column) => FromJson(value, columns[column].SqlType)).ToArray()) != rowHashes[index])
            throw new InvalidOperationException($"Snapshot row {index} failed its hash check.");
    }
    return new LoadedSnapshot(columns, rows, rowHashes, expected, highWater);
}

static async Task<long> CountRowsAsync(NpgsqlConnection connection, NpgsqlTransaction transaction)
{
    await using var command = new NpgsqlCommand("SELECT COUNT(*) FROM public.webbookmarkitems;", connection, transaction);
    return (long)(await command.ExecuteScalarAsync())!;
}

// Highest Id the identity has ever issued, so a copy never reissues a deleted bookmark's Id.
static async Task<long> GetPostgresHighWaterAsync(NpgsqlConnection connection, NpgsqlTransaction transaction)
{
    string sequenceName;
    await using (var name = new NpgsqlCommand("SELECT pg_get_serial_sequence('public.webbookmarkitems','Id');", connection, transaction))
        sequenceName = (string?)await name.ExecuteScalarAsync() ?? throw new InvalidOperationException("webbookmarkitems.Id has no identity sequence.");
    await using var command = new NpgsqlCommand($"SELECT last_value, is_called FROM {sequenceName};", connection, transaction);
    await using var reader = await command.ExecuteReaderAsync();
    await reader.ReadAsync();
    var last = reader.GetInt64(0);
    return reader.GetBoolean(1) ? last : last - 1;
}

static async Task<long> GetSqliteHighWaterAsync(SqliteConnection connection, SqliteTransaction transaction)
{
    await using var command = connection.CreateCommand();
    command.Transaction = transaction;
    command.CommandText = "SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='webbookmarkitems'), 0);";
    return Convert.ToInt64(await command.ExecuteScalarAsync(), CultureInfo.InvariantCulture);
}

static async Task ValidateSqliteColumnsAsync(SqliteConnection connection, SqliteTransaction transaction)
{
    var names = new List<string>();
    await using var command = connection.CreateCommand();
    command.Transaction = transaction;
    command.CommandText = "SELECT name FROM pragma_table_info('webbookmarkitems') ORDER BY cid;";
    await using var reader = await command.ExecuteReaderAsync();
    while (await reader.ReadAsync()) names.Add(reader.GetString(0));
    ValidateColumnNames(names);
}

static async Task RequireWalAsync(SqliteConnection connection)
{
    await using var command = connection.CreateCommand();
    command.CommandText = "PRAGMA journal_mode;";
    var mode = (string?)await command.ExecuteScalarAsync();
    if (!string.Equals(mode, "wal", StringComparison.OrdinalIgnoreCase))
        throw new InvalidOperationException($"SQLite journal_mode is '{mode}', expected 'wal'. Use provision-sqlite.");
}

static SqliteConnection OpenSqlite(string path, SqliteOpenMode mode)
{
    if (mode != SqliteOpenMode.ReadWriteCreate && !File.Exists(path))
        throw new FileNotFoundException("SQLite database not found.", path);
    return new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = mode, Pooling = false, DefaultTimeout = 30 }.ToString());
}

static string GetTargetConnectionString()
{
    var connectionString = Environment.GetEnvironmentVariable("WEBBOOKMARKS_MIGRATOR_CONNECTION");
    return string.IsNullOrWhiteSpace(connectionString)
        ? throw new InvalidOperationException("WEBBOOKMARKS_MIGRATOR_CONNECTION is not set.")
        : connectionString;
}

static HashSet<string> AllowedColumns() => new(StringComparer.Ordinal) { "Id", "Name", "Shortcut", "Description", "URL", "URLs", "IsVisible", "BookmarkGroup", "SortOrder", "Profile", "IsFavorite" };

static void ValidateColumns(IReadOnlyList<ColumnInfo> columns) => ValidateColumnNames(columns.Select(column => column.Name).ToList());

static void ValidateColumnNames(IReadOnlyList<string> names)
{
    var allowed = AllowedColumns();
    if (names.Count != allowed.Count || names.Any(name => !allowed.Contains(name)) || names.Distinct(StringComparer.Ordinal).Count() != names.Count)
        throw new InvalidOperationException("Source columns differ from the WebBookmarks model allowlist.");
}

// Model types expressed as SQL Server type names, so snapshots from every engine hash identically
// and existing Azure SQL snapshots remain valid.
static ColumnInfo[] CanonicalColumns() =>
[
    new("Id", "int", 4, false, true, null),
    new("Name", "nvarchar", -1, true, false, null),
    new("Shortcut", "nvarchar", -1, true, false, null),
    new("Description", "nvarchar", -1, true, false, null),
    new("URL", "nvarchar", -1, true, false, null),
    new("URLs", "nvarchar", -1, true, false, null),
    new("IsVisible", "bit", 1, false, false, null),
    new("BookmarkGroup", "nvarchar", -1, true, false, null),
    new("SortOrder", "int", 4, false, false, null),
    new("Profile", "nvarchar", -1, true, false, null),
    new("IsFavorite", "bit", 1, false, false, null),
];

// Converts engine-specific values (SQLite returns 0/1 longs; PostgreSQL returns bool/int) to model types before hashing.
static object?[] ReadCanonicalRow(System.Data.Common.DbDataReader reader, IReadOnlyList<ColumnInfo> columns)
{
    if (reader.FieldCount != columns.Count) throw new InvalidOperationException("Column count mismatch.");
    var row = new object?[columns.Count];
    for (var index = 0; index < row.Length; index++)
        row[index] = Canonical(reader.GetValue(index), columns[index]);
    return row;
}

static object? Canonical(object? value, ColumnInfo column)
{
    if (value is null or DBNull) return null;
    return column.Name switch
    {
        "Id" or "SortOrder" => Convert.ToInt32(value, CultureInfo.InvariantCulture),
        "IsVisible" or "IsFavorite" => value switch
        {
            bool flag => flag,
            long or int or short or byte when Convert.ToInt64(value, CultureInfo.InvariantCulture) is 0 or 1 => Convert.ToInt64(value, CultureInfo.InvariantCulture) == 1,
            _ => throw new InvalidOperationException($"Invalid boolean in {column.Name}: {value}")
        },
        _ => value as string ?? throw new InvalidOperationException($"Expected text in {column.Name}, found {value.GetType().Name}.")
    };
}

static object ToSqlite(object? value) => value switch
{
    null => DBNull.Value,
    bool flag => flag ? 1L : 0L,
    _ => value
};

static string QuoteSqlServer(string value) => $"[{value.Replace("]", "]]")}]";
static string QuotePostgres(string value) => $"\"{value.Replace("\"", "\"\"")}\"";
static string HashJson(object? value) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value))).ToLowerInvariant();
static string HashText(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();

static NpgsqlDbType GetNpgsqlType(string sqlType) => sqlType.ToLowerInvariant() switch
{
    "int" => NpgsqlDbType.Integer,
    "bigint" => NpgsqlDbType.Bigint,
    "smallint" => NpgsqlDbType.Smallint,
    "tinyint" => NpgsqlDbType.Smallint,
    "bit" => NpgsqlDbType.Boolean,
    "nvarchar" or "varchar" or "nchar" or "char" or "text" => NpgsqlDbType.Text,
    "date" => NpgsqlDbType.Date,
    "datetime" or "smalldatetime" or "datetime2" => NpgsqlDbType.Timestamp,
    "datetimeoffset" => NpgsqlDbType.TimestampTz,
    "decimal" or "numeric" or "money" or "smallmoney" => NpgsqlDbType.Numeric,
    "float" or "real" => NpgsqlDbType.Double,
    "uniqueidentifier" => NpgsqlDbType.Uuid,
    "varbinary" or "binary" => NpgsqlDbType.Bytea,
    _ => throw new InvalidOperationException($"Unsupported source type: {sqlType}.")
};

static object? FromJson(JsonElement value, string sqlType)
{
    if (value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined) return null;
    return sqlType.ToLowerInvariant() switch
    {
        "int" => value.GetInt32(),
        "bigint" => value.GetInt64(),
        "smallint" => value.GetInt16(),
        "tinyint" => value.GetByte(),
        "bit" => value.GetBoolean(),
        "decimal" or "numeric" or "money" or "smallmoney" => value.GetDecimal(),
        "float" or "real" => value.GetDouble(),
        "date" => DateOnly.Parse(value.GetString()!, CultureInfo.InvariantCulture),
        "datetime" or "smalldatetime" or "datetime2" => DateTime.Parse(value.GetString()!, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        "datetimeoffset" => DateTimeOffset.Parse(value.GetString()!, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind),
        "uniqueidentifier" => Guid.Parse(value.GetString()!),
        "varbinary" or "binary" => Convert.FromBase64String(value.GetString()!),
        _ => value.GetString()
    };
}

record ColumnInfo(string Name, string SqlType, int MaxLength, bool Nullable, bool Identity, string? DefaultDefinition);
record SourceSnapshot(string SourceServer, string SourceDatabase, string SourceSchema, string SourceTable, string ExportedLocal,
    IReadOnlyList<ColumnInfo> Columns, IReadOnlyList<object?[]> Rows, IReadOnlyList<string> RowSha256, string SnapshotSha256, long? IdHighWater);
record LoadedSnapshot(ColumnInfo[] Columns, JsonElement[][] Rows, string[] RowSha256, string SnapshotSha256, long? IdHighWater);

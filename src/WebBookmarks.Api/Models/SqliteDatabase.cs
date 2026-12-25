using System.Data.Common;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace WebBookmarks.Api.Models;

public static class SqliteDatabase
{
    // Mode=ReadWrite makes a missing file fail instead of silently creating an empty
    // database; only provisioning (migration-tool provision-sqlite) creates the file.
    public static string BuildConnectionString(string? configured)
    {
        if (string.IsNullOrWhiteSpace(configured))
            throw new InvalidOperationException("ConnectionStrings:WebBookmarksSqlite is not configured.");
        var builder = new SqliteConnectionStringBuilder(configured)
        {
            Mode = SqliteOpenMode.ReadWrite,
            ForeignKeys = true,
            Pooling = true,
        };
        if (string.IsNullOrWhiteSpace(builder.DataSource) || builder.DataSource == ":memory:")
            throw new InvalidOperationException("ConnectionStrings:WebBookmarksSqlite must name a database file.");
        return builder.ToString();
    }

    public static async Task VerifyAsync(WebBookmarksContext db)
    {
        var connection = db.Database.GetDbConnection();
        await db.Database.OpenConnectionAsync();
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "PRAGMA journal_mode;";
            var mode = (await command.ExecuteScalarAsync()) as string;
            if (!string.Equals(mode, "wal", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException($"SQLite journal_mode is '{mode}', expected 'wal'. Provision the database before starting.");
            command.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='webbookmarkitems';";
            if (Convert.ToInt64(await command.ExecuteScalarAsync()) != 1)
                throw new InvalidOperationException("SQLite database has no webbookmarkitems table. Provision the database before starting.");
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
    }
}

// busy_timeout and synchronous are per-connection settings, so apply them on every open.
// synchronous=FULL keeps acknowledged writes across power loss in WAL mode.
public sealed class SqlitePragmaInterceptor : DbConnectionInterceptor
{
    private const string Pragmas = "PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;";

    public override void ConnectionOpened(DbConnection connection, ConnectionEndEventData eventData)
    {
        using var command = connection.CreateCommand();
        command.CommandText = Pragmas;
        command.ExecuteNonQuery();
    }

    public override async Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData, CancellationToken cancellationToken = default)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = Pragmas;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}

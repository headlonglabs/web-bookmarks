-- AUTOINCREMENT keeps deleted Ids from being reused (recent lists and /cards#ids= links store Ids).
-- Booleans are INTEGER 0/1, matching the EF Core SQLite mapping.
CREATE TABLE webbookmarkitems
(
    "Id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NULL,
    "Shortcut" TEXT NULL,
    "Description" TEXT NULL,
    "URL" TEXT NULL,
    "URLs" TEXT NULL,
    "IsVisible" INTEGER NOT NULL CHECK ("IsVisible" IN (0, 1)),
    "BookmarkGroup" TEXT NULL DEFAULT '',
    "SortOrder" INTEGER NOT NULL,
    "Profile" TEXT NULL DEFAULT '',
    "IsFavorite" INTEGER NOT NULL DEFAULT 0 CHECK ("IsFavorite" IN (0, 1))
);

CREATE INDEX "IX_webbookmarkitems_Profile"
    ON webbookmarkitems ("Profile");

CREATE INDEX "IX_webbookmarkitems_BookmarkGroup_SortOrder"
    ON webbookmarkitems ("BookmarkGroup", "SortOrder");

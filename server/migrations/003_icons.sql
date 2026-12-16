ALTER TABLE bookmarks ADD COLUMN icon_hash TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_bookmarks_icon_alive ON bookmarks(icon_hash) WHERE deleted_at IS NULL;

-- Bookmarks may sync before the corresponding upload.
CREATE TABLE icons (
    hash TEXT PRIMARY KEY,
    png BLOB NOT NULL,
    unreferenced_at INTEGER
);

-- Even a short-lived reference between daily sweeps resets the grace period.
CREATE TRIGGER icon_attached AFTER INSERT ON bookmarks WHEN NEW.icon_hash <> ''
BEGIN
    UPDATE icons SET unreferenced_at = NULL WHERE hash = NEW.icon_hash;
END;
CREATE TRIGGER icon_changed AFTER UPDATE OF icon_hash ON bookmarks
WHEN NEW.icon_hash <> '' AND NEW.icon_hash <> OLD.icon_hash
BEGIN
    UPDATE icons SET unreferenced_at = NULL WHERE hash = NEW.icon_hash;
END;

-- Index references only; image bytes stay in the shared icons table.
CREATE TABLE stash_icons (
    stash_id TEXT NOT NULL REFERENCES stashes(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    PRIMARY KEY (stash_id, hash)
);
CREATE INDEX idx_stash_icons_hash ON stash_icons(hash);

CREATE TRIGGER stash_icon_attached AFTER INSERT ON stash_icons BEGIN
    UPDATE icons SET unreferenced_at = NULL WHERE hash = NEW.hash;
END;

INSERT OR IGNORE INTO stash_icons
SELECT s.id, item.value ->> '$.iconHash' FROM stashes s, json_each(s.items) item
WHERE s.deleted_at IS NULL AND item.value ->> '$.iconHash' <> '';

CREATE TRIGGER stash_icons_created AFTER INSERT ON stashes WHEN NEW.deleted_at IS NULL BEGIN
    INSERT OR IGNORE INTO stash_icons
    SELECT NEW.id, value ->> '$.iconHash' FROM json_each(NEW.items) WHERE value ->> '$.iconHash' <> '';
END;

CREATE TRIGGER stash_icons_changed AFTER UPDATE OF items, deleted_at ON stashes
WHEN NEW.items <> OLD.items OR NEW.deleted_at IS NOT OLD.deleted_at BEGIN
    DELETE FROM stash_icons WHERE stash_id = NEW.id;
    INSERT OR IGNORE INTO stash_icons
    SELECT NEW.id, value ->> '$.iconHash' FROM json_each(NEW.items)
    WHERE NEW.deleted_at IS NULL AND value ->> '$.iconHash' <> '';
END;

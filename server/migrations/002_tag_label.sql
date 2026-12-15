-- Display name of the virtual default group. Empty means "未分类".
ALTER TABLE tag_meta ADD COLUMN label TEXT NOT NULL DEFAULT '';

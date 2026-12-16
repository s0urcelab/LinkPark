package store

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"image/png"
	"regexp"
	"strings"
	"time"
)

const MaxIconBytes = 16 << 10
const MaxIconHashes = 500

var iconHashRE = regexp.MustCompile(`^[0-9a-f]{64}$`)

func validateIconHash(hash string) error {
	if !iconHashRE.MatchString(hash) {
		return invalid("expected a lowercase SHA-256 hex digest")
	}
	return nil
}

func (s *Store) PutIcon(ctx context.Context, hash string, data []byte) error {
	if err := validateIconHash(hash); err != nil {
		return err
	}
	if len(data) > MaxIconBytes {
		return invalid("icon too large")
	}
	sum := sha256.Sum256(data)
	if hex.EncodeToString(sum[:]) != hash {
		return invalid("icon hash mismatch")
	}
	// Check dimensions before allocating pixels, then validate the entire image.
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width != 32 || cfg.Height != 32 {
		return invalid("expected a 32x32 PNG")
	}
	r := bytes.NewReader(data)
	if _, err := png.Decode(r); err != nil || r.Len() != 0 {
		return invalid("invalid PNG")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	_, err = tx.ExecContext(ctx, `
		INSERT INTO icons(hash, png, unreferenced_at)
		VALUES (?, ?, CASE WHEN NOT EXISTS (SELECT 1 FROM bookmarks WHERE icon_hash = ? AND deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM stash_icons WHERE hash = ?) THEN ? END)
		ON CONFLICT(hash) DO UPDATE SET unreferenced_at = excluded.unreferenced_at`, hash, data, hash, hash, s.nowMs())
	if err != nil {
		return err
	}
	// A late upload can retire several fallbacks in one sync revision.
	var pending bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM bookmarks WHERE icon_hash = ? AND deleted_at IS NULL AND favicon <> '')`, hash).Scan(&pending); err != nil {
		return err
	}
	if pending {
		version, err := bumpVersion(ctx, tx)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE bookmarks SET favicon = '', version = ? WHERE icon_hash = ? AND deleted_at IS NULL AND favicon <> ''`, version, hash); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) Icon(ctx context.Context, hash string) ([]byte, error) {
	if err := validateIconHash(hash); err != nil {
		return nil, err
	}
	var data []byte
	err := s.db.QueryRowContext(ctx, `SELECT png FROM icons WHERE hash=?`, hash).Scan(&data)
	return data, err
}

func (s *Store) MissingIcons(ctx context.Context, hashes []string) ([]string, error) {
	if len(hashes) > MaxIconHashes {
		return nil, invalid("too many hashes")
	}
	missing := []string{}
	if len(hashes) == 0 {
		return missing, nil
	}
	args := make([]any, len(hashes))
	for i, h := range hashes {
		if err := validateIconHash(h); err != nil {
			return nil, err
		}
		args[i] = h
	}
	rows, err := s.db.QueryContext(ctx, `SELECT hash FROM icons WHERE hash IN (?`+strings.Repeat(",?", len(args)-1)+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	seen := map[string]bool{}
	for rows.Next() {
		var hash string
		if err := rows.Scan(&hash); err != nil {
			return nil, err
		}
		seen[hash] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, h := range hashes {
		if !seen[h] {
			missing = append(missing, h)
			seen[h] = true
		}
	}
	return missing, nil
}

func (s *Store) PruneIcons(ctx context.Context) error {
	now := s.now()
	const orphan = ` NOT EXISTS (SELECT 1 FROM bookmarks WHERE icon_hash=icons.hash AND deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM stash_icons WHERE hash=icons.hash)`
	if _, err := s.db.ExecContext(ctx, `UPDATE icons SET unreferenced_at=? WHERE unreferenced_at IS NULL AND`+orphan, now.UnixMilli()); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM icons WHERE unreferenced_at<=? AND`+orphan, now.Add(-30*24*time.Hour).UnixMilli())
	return err
}

// An offline client can publish a hash before uploading its bytes. Keep the
// legacy fallback until the replacement exists.
func legacyFallback(ctx context.Context, tx *sql.Tx, hash, favicon string) (string, error) {
	if hash == "" || favicon == "" {
		return favicon, nil
	}
	var exists bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM icons WHERE hash=?)`, hash).Scan(&exists); err != nil {
		return "", err
	}
	if exists {
		return "", nil
	}
	return favicon, nil
}

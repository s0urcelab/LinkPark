package store

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"image"
	"image/png"
	"strings"
	"testing"
	"time"

	"github.com/linkpark/server/internal/model"
)

func iconFixture(t *testing.T) (string, []byte) {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 32, 32))); err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%x", sha256.Sum256(b.Bytes())), b.Bytes()
}

func TestConditionalIconPatch(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	now := time.Now()
	s.now = func() time.Time { return now }
	hash, data := iconFixture(t)
	legacy := "data:image/png;base64," + strings.Repeat("A", 10000)
	const url = "https://example.org"
	apply := func(id string, kind model.OpType, payload map[string]string, want model.OpStatus) int64 {
		t.Helper()
		res, v, err := s.ApplyOps(ctx, []model.Op{{OpID: id, Entity: model.EntityBookmark, Type: kind, ID: "b", Payload: mustJSON(payload)}})
		if err != nil || res[0].Status != want {
			t.Fatalf("%s: %v %v", id, res, err)
		}
		return v
	}
	v := apply("create", model.OpCreate, map[string]string{"url": url, "favicon": legacy}, model.StatusApplied)
	created := now.UnixMilli()
	now = now.Add(time.Hour)
	for i, patch := range []map[string]string{{"expectedUrl": "old", "iconHash": hash}, {"expectedIconHash": hash, "iconHash": hash}} {
		if apply(fmt.Sprint(i), model.OpUpdate, patch, model.StatusIgnored) != v {
			t.Fatal("stale patch advanced version")
		}
	}
	next := apply("update", model.OpUpdate, map[string]string{"expectedUrl": url, "expectedIconHash": "", "iconHash": hash}, model.StatusApplied)
	b := changes(t, s, v).Bookmarks[0]
	if b.IconHash != hash || b.Favicon != legacy || b.UpdatedAt != created {
		t.Fatal("lost fallback or recent order")
	}
	for range 2 {
		if err := s.PutIcon(ctx, hash, data); err != nil {
			t.Fatal(err)
		}
	}
	delta := changes(t, s, next)
	b = delta.Bookmarks[0]
	if delta.Version != next+1 || b.IconHash != hash || b.Favicon != "" || b.UpdatedAt != created {
		t.Fatalf("late upload: %+v", delta)
	}
	apply("old", model.OpUpdate, map[string]string{"title": "edited"}, model.StatusApplied)
	if b := changes(t, s, 0).Bookmarks[0]; b.IconHash != hash || b.UpdatedAt != now.UnixMilli() {
		t.Fatal(b)
	}
	apply("clear", model.OpUpdate, map[string]string{"iconHash": "", "expectedIconHash": hash}, model.StatusApplied)
	if b := changes(t, s, 0).Bookmarks[0]; b.IconHash != "" {
		t.Fatal(b)
	}
}

func TestIconRetention(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	now := time.Now()
	s.now = func() time.Time { return now }
	hash, data := iconFixture(t)
	if err := s.PutIcon(ctx, hash, data); err != nil {
		t.Fatal(err)
	}
	op := createOp("c", "b", "a")
	op.Payload = mustJSON(model.CreatePayload{URL: "a", IconHash: hash})
	if _, _, err := s.ApplyOps(ctx, []model.Op{op}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Import(ctx, []model.ImportItem{{URL: "b"}, {URL: "b", IconHash: hash}}, nil); err != nil {
		t.Fatal(err)
	}
	sweep := func(days int, want error) {
		t.Helper()
		now = now.Add(time.Duration(days) * 24 * time.Hour)
		if err := s.PruneIcons(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Icon(ctx, hash); !errors.Is(err, want) {
			t.Fatalf("got %v want %v", err, want)
		}
	}
	for _, b := range changes(t, s, 0).Bookmarks {
		if b.IconHash != hash {
			t.Fatal(b)
		}
		sweep(40, nil)
		if _, _, err := s.ApplyOps(ctx, []model.Op{{Entity: model.EntityBookmark, Type: model.OpDelete, OpID: "del" + b.ID, ID: b.ID}}); err != nil {
			t.Fatal(err)
		}
	}
	sweep(0, nil)
	sweep(29, nil)
	sweep(1, sql.ErrNoRows)
	if err := s.PutIcon(ctx, hash, data); err != nil {
		t.Fatal(err)
	}
	sweep(30, sql.ErrNoRows)
}

func TestStashIconPatchAndLifetime(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	now := time.Now()
	s.now = func() time.Time { return now }
	hash, data := iconFixture(t)
	apply := func(id string, kind model.OpType, payload any, want model.OpStatus) {
		t.Helper()
		res, _, err := s.ApplyOps(ctx, []model.Op{{OpID: id, ID: "s", Entity: model.EntityStash, Type: kind, Payload: mustJSON(payload)}})
		if err != nil || res[0].Status != want {
			t.Fatalf("%s: %v %v", id, res, err)
		}
	}
	items := []model.StashItem{{URL: "b"}, {URL: "a"}, {URL: "a"}}
	apply("create", model.OpCreate, model.StashCreatePayload{Items: items}, model.StatusApplied)
	created := now.UnixMilli()
	if err := s.PutIcon(ctx, hash, data); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Hour)
	patch := model.StashUpdatePayload{Icons: []model.StashIconPatch{{URL: "a", Hash: hash}}}
	apply("icons", model.OpUpdate, patch, model.StatusApplied)
	apply("stale", model.OpUpdate, patch, model.StatusIgnored)
	st := changes(t, s, 0).Stashes[0]
	if st.UpdatedAt != created || st.Items[0].URL != "b" || st.Items[0].IconHash != "" || st.Items[1].IconHash != hash || st.Items[2].IconHash != hash {
		t.Fatal(st)
	}
	items[0], items[1] = items[1], items[0]
	apply("reorder", model.OpUpdate, model.StashUpdatePayload{Items: &items}, model.StatusApplied)
	if changes(t, s, 0).Stashes[0].Items[0].IconHash != hash {
		t.Fatal("lost icon during reorder")
	}
	sweep := func(days int, want error) {
		t.Helper()
		now = now.Add(time.Duration(days) * 24 * time.Hour)
		if err := s.PruneIcons(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Icon(ctx, hash); !errors.Is(err, want) {
			t.Fatalf("got %v want %v", err, want)
		}
	}
	sweep(40, nil)
	apply("delete", model.OpDelete, nil, model.StatusApplied)
	sweep(0, nil)
	sweep(29, nil)
	sweep(1, sql.ErrNoRows)
}

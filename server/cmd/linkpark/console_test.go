package main

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestConsoleLine(t *testing.T) {
	var buf bytes.Buffer
	h := newConsoleHandler(&buf, slog.LevelDebug, false)
	rec := slog.NewRecord(time.Date(2026, 12, 15, 17, 4, 5, 0, time.UTC), slog.LevelInfo, "ready", 0)
	rec.AddAttrs(slog.String("addr", ":8080"), slog.String("version", "dev"), slog.String("note", "has space"))
	if err := h.Handle(context.Background(), rec); err != nil {
		t.Fatal(err)
	}
	got := buf.String()
	want := "2026-12-15 17:04:05 INF ready addr=:8080 version=dev note=\"has space\"\n"
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
}

func TestConsoleErrorAndLevel(t *testing.T) {
	var buf bytes.Buffer
	log := slog.New(newConsoleHandler(&buf, slog.LevelWarn, false))
	log.Info("ready")
	if buf.Len() != 0 {
		t.Fatalf("info passed a warn logger: %q", buf.String())
	}
	log.Error("open store", "err", errors.New("disk full"))
	got := buf.String()
	if !strings.Contains(got, " ERR open store err=\"disk full\"\n") {
		t.Fatalf("error line: %q", got)
	}
}

func TestConsoleColorAndAttrs(t *testing.T) {
	var buf bytes.Buffer
	h := newConsoleHandler(&buf, slog.LevelDebug, true).WithAttrs([]slog.Attr{slog.String("db", "./data/linkpark.db")})
	h = h.WithGroup("req")
	rec := slog.NewRecord(time.Date(2026, 12, 15, 17, 4, 5, 0, time.UTC), slog.LevelWarn, "GET /api/v1/tags", 0)
	rec.AddAttrs(slog.Int("status", 401), slog.Duration("dur", 1500*time.Microsecond))
	if err := h.Handle(context.Background(), rec); err != nil {
		t.Fatal(err)
	}
	got := buf.String()
	for _, part := range []string{
		ansiDim + "2026-12-15 17:04:05" + ansiReset,
		"\033[33mWRN" + ansiReset,
		"GET /api/v1/tags",
		ansiDim + "db=" + ansiReset + "./data/linkpark.db",
		ansiDim + "req.status=" + ansiReset + "401",
		ansiDim + "req.dur=" + ansiReset + "1.5ms",
	} {
		if !strings.Contains(got, part) {
			t.Fatalf("missing %q in %q", part, got)
		}
	}
}

func TestConsoleColorEnv(t *testing.T) {
	t.Setenv("NO_COLOR", "")
	t.Setenv("LINKPARK_COLOR", "never")
	if consoleColor(os.Stdout) {
		t.Fatal("never")
	}
	t.Setenv("LINKPARK_COLOR", "always")
	if !consoleColor(os.Stdout) {
		t.Fatal("always should win over NO_COLOR")
	}
	t.Setenv("LINKPARK_COLOR", "")
	if consoleColor(&bytes.Buffer{}) {
		t.Fatal("non-terminal writer")
	}
}

func TestParseLevel(t *testing.T) {
	if parseLevel("debug") != slog.LevelDebug || parseLevel("WARN") != slog.LevelWarn || parseLevel("") != slog.LevelInfo || parseLevel("nope") != slog.LevelInfo {
		t.Fatal("parseLevel")
	}
}

func TestBanner(t *testing.T) {
	old := [3]string{version, commit, built}
	t.Cleanup(func() { version, commit, built = old[0], old[1], old[2] })
	version, commit, built = "v1.2.3", "abc1234", "2026-12-15T00:00:00Z"

	width := len(wordmark[0])
	for _, line := range wordmark {
		if len(line) != width {
			t.Fatalf("wordmark width %d != %d: %q", len(line), width, line)
		}
	}

	var plain bytes.Buffer
	printBanner(&plain, false, bannerRows(":8080", "/data/linkpark.db"))
	out := plain.String()
	for _, s := range []string{
		"Your links. Your park.",
		"v1.2.3",
		"abc1234",
		"2026-12-15T00:00:00Z",
		runtime.Version(),
		":8080",
		"/data/linkpark.db",
		"| |   (_)_ __ | | _|",
	} {
		if !strings.Contains(out, s) {
			t.Fatalf("banner missing %q\n%s", s, out)
		}
	}
	if strings.Contains(out, "\033") {
		t.Fatal("plain banner has ANSI")
	}

	var colored bytes.Buffer
	printBanner(&colored, true, bannerRows(":8080", "/data/linkpark.db"))
	if !strings.Contains(colored.String(), "\033[1;32m") {
		t.Fatal("colored banner has no wordmark color")
	}
}

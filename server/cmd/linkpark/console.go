package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	ansiReset = "\033[0m"
	ansiDim   = "\033[2m"
)

// newLogger writes a short console line, or JSON when LINKPARK_LOG_FORMAT=json.
// Color follows the terminal unless LINKPARK_COLOR or NO_COLOR says otherwise.
func newLogger(w io.Writer) *slog.Logger {
	level := parseLevel(os.Getenv("LINKPARK_LOG_LEVEL"))
	if strings.EqualFold(strings.TrimSpace(os.Getenv("LINKPARK_LOG_FORMAT")), "json") {
		return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{Level: level}))
	}
	return slog.New(newConsoleHandler(w, level, consoleColor(w)))
}

func parseLevel(s string) slog.Level {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}

func consoleColor(w io.Writer) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("LINKPARK_COLOR"))) {
	case "always":
		return true
	case "never":
		return false
	}
	// https://no-color.org — present, even empty, means no color.
	if _, ok := os.LookupEnv("NO_COLOR"); ok {
		return false
	}
	f, ok := w.(*os.File)
	if !ok {
		return false
	}
	st, err := f.Stat()
	return err == nil && st.Mode()&os.ModeCharDevice != 0
}

type consoleHandler struct {
	out   *lockedWriter
	color bool
	level slog.Level
	attrs []slog.Attr
	group string
}

type lockedWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func newConsoleHandler(w io.Writer, level slog.Level, color bool) *consoleHandler {
	return &consoleHandler{out: &lockedWriter{w: w}, level: level, color: color}
}

func (h *consoleHandler) Enabled(_ context.Context, level slog.Level) bool {
	return level >= h.level
}

func (h *consoleHandler) Handle(_ context.Context, r slog.Record) error {
	line := h.format(r)
	h.out.mu.Lock()
	defer h.out.mu.Unlock()
	_, err := h.out.w.Write(line)
	return err
}

func (h *consoleHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	if len(attrs) == 0 {
		return h
	}
	h2 := *h
	h2.attrs = make([]slog.Attr, len(h.attrs), len(h.attrs)+len(attrs))
	copy(h2.attrs, h.attrs)
	for _, a := range attrs {
		h2.attrs = append(h2.attrs, prefixKey(a, h.group))
	}
	return &h2
}

func (h *consoleHandler) WithGroup(name string) slog.Handler {
	if name == "" {
		return h
	}
	h2 := *h
	if h2.group != "" {
		h2.group += "."
	}
	h2.group += name
	return &h2
}

func (h *consoleHandler) format(r slog.Record) []byte {
	ts := r.Time
	if ts.IsZero() {
		ts = time.Now()
	}
	label, style := levelStyle(r.Level)
	var b strings.Builder
	writeStyled(&b, h.color, ansiDim, ts.Format("2006-01-02 15:04:05"))
	b.WriteByte(' ')
	writeStyled(&b, h.color, style, label)
	if msg := strings.ReplaceAll(r.Message, "\n", " "); msg != "" {
		b.WriteByte(' ')
		b.WriteString(msg)
	}
	for _, a := range h.attrs {
		writeAttr(&b, h.color, a, "")
	}
	r.Attrs(func(a slog.Attr) bool {
		writeAttr(&b, h.color, a, h.group)
		return true
	})
	b.WriteByte('\n')
	return []byte(b.String())
}

func writeStyled(b *strings.Builder, color bool, style, text string) {
	if color {
		b.WriteString(style)
	}
	b.WriteString(text)
	if color {
		b.WriteString(ansiReset)
	}
}

func writeAttr(b *strings.Builder, color bool, a slog.Attr, group string) {
	a.Value = a.Value.Resolve()
	if a.Value.Kind() == slog.KindGroup {
		key := a.Key
		if group != "" {
			key = joinKey(group, key)
		}
		for _, g := range a.Value.Group() {
			writeAttr(b, color, g, key)
		}
		return
	}
	key := a.Key
	if group != "" {
		key = joinKey(group, key)
	}
	if key == "" {
		return
	}
	b.WriteByte(' ')
	if color {
		b.WriteString(ansiDim)
	}
	b.WriteString(key)
	b.WriteByte('=')
	if color {
		b.WriteString(ansiReset)
	}
	b.WriteString(formatValue(a.Value))
}

func joinKey(group, key string) string {
	if group == "" {
		return key
	}
	if key == "" {
		return group
	}
	return group + "." + key
}

func prefixKey(a slog.Attr, group string) slog.Attr {
	if group == "" {
		return a
	}
	a.Key = joinKey(group, a.Key)
	return a
}

func levelStyle(l slog.Level) (label, style string) {
	switch {
	case l >= slog.LevelError:
		return "ERR", "\033[1;31m"
	case l >= slog.LevelWarn:
		return "WRN", "\033[33m"
	case l >= slog.LevelInfo:
		return "INF", "\033[32m"
	default:
		return "DBG", "\033[36m"
	}
}

func formatValue(v slog.Value) string {
	switch v.Kind() {
	case slog.KindString:
		return quote(v.String())
	case slog.KindDuration:
		return v.Duration().String()
	case slog.KindTime:
		return v.Time().Format(time.RFC3339)
	case slog.KindUint64:
		return strconv.FormatUint(v.Uint64(), 10)
	case slog.KindInt64:
		return strconv.FormatInt(v.Int64(), 10)
	case slog.KindFloat64:
		return strconv.FormatFloat(v.Float64(), 'f', -1, 64)
	case slog.KindBool:
		return strconv.FormatBool(v.Bool())
	case slog.KindAny:
		if err, ok := v.Any().(error); ok {
			return quote(err.Error())
		}
		return quote(fmt.Sprint(v.Any()))
	default:
		return quote(v.String())
	}
}

func quote(s string) string {
	if s == "" {
		return `""`
	}
	for _, r := range s {
		if r <= ' ' || r == '"' || r == '=' || r == '\\' {
			return strconv.Quote(s)
		}
	}
	return s
}

package main

import (
	"fmt"
	"io"
	"runtime"
	"strings"
)

// Set with -ldflags "-X main.version=... -X main.commit=... -X main.built=...".
// Builds that omit the flags keep these defaults, including `go run`.
var (
	version = "dev"
	commit  = "none"
	built   = "unknown"
)

// Standard figlet "LinkPark". ASCII only, so a CJK locale does not stretch the block.
var wordmark = []string{
	" _     _       _    ____            _    ",
	"| |   (_)_ __ | | _|  _ \\ __ _ _ __| | __",
	"| |   | | '_ \\| |/ / |_) / _` | '__| |/ /",
	"| |___| | | | |   <|  __/ (_| | |  |   < ",
	"|_____|_|_| |_|_|\\_\\_|   \\__,_|_|  |_|\\_\\",
}

func bannerRows(addr, dbPath string) [][2]string {
	return [][2]string{
		{"version", blank(version, "dev")},
		{"commit", blank(commit, "none")},
		{"built", blank(built, "unknown")},
		{"go", runtime.Version()},
		{"listen", addr},
		{"database", dbPath},
	}
}

func blank(v, def string) string {
	if strings.TrimSpace(v) == "" {
		return def
	}
	return v
}

func printBanner(w io.Writer, color bool, rows [][2]string) {
	green, tagline, dim, reset := "", "", "", ""
	if color {
		green = "\033[1;32m"
		tagline = "\033[32m"
		dim = ansiDim
		reset = ansiReset
	}
	var b strings.Builder
	b.WriteByte('\n')
	for _, line := range wordmark {
		b.WriteString("  ")
		b.WriteString(green)
		b.WriteString(line)
		b.WriteString(reset)
		b.WriteByte('\n')
	}
	b.WriteString("  ")
	b.WriteString(tagline)
	b.WriteString("Your links. Your park.")
	b.WriteString(reset)
	b.WriteString("\n\n")
	for _, row := range rows {
		fmt.Fprintf(&b, "  %s%-8s%s %s\n", dim, row[0], reset, row[1])
	}
	b.WriteByte('\n')
	_, _ = io.WriteString(w, b.String())
}

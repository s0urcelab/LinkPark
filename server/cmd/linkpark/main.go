package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/linkpark/server/internal/api"
	"github.com/linkpark/server/internal/store"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// healthcheck is used by the container HEALTHCHECK since the runtime image has no shell or curl.
func healthcheck() int {
	addr := env("LINKPARK_ADDR", ":8080")
	if strings.HasPrefix(addr, ":") {
		addr = "127.0.0.1" + addr
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://" + addr + "/healthz")
	if err != nil {
		return 1
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func main() {
	// Exit before any logging or the banner. The image HEALTHCHECK runs this every few seconds.
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}
	log := newLogger(os.Stdout)

	token := os.Getenv("LINKPARK_TOKEN")
	if len(token) < 16 {
		log.Error("LINKPARK_TOKEN must be set to at least 16 characters")
		os.Exit(1)
	}
	addr := env("LINKPARK_ADDR", ":8080")
	dbPath := env("LINKPARK_DB", "./data/linkpark.db")

	if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
		log.Error("create data dir", "err", err)
		os.Exit(1)
	}
	st, err := store.Open(dbPath)
	if err != nil {
		log.Error("open store", "err", err)
		os.Exit(1)
	}
	defer st.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	srv := &http.Server{
		Addr:              addr,
		Handler:           api.New(st, token, log),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      60 * time.Second,
	}
	go func() {
		<-ctx.Done()
		log.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Error("shutdown", "err", err)
		}
	}()

	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Error("listen", "err", err)
		os.Exit(1)
	}
	printBanner(os.Stdout, consoleColor(os.Stdout), bannerRows(addr, dbPath))
	log.Info("ready",
		"version", blank(version, "dev"),
		"commit", blank(commit, "none"),
		"built", blank(built, "unknown"),
		"go", runtime.Version(),
		"addr", addr,
		"db", dbPath,
	)
	go func() {
		t := time.NewTicker(24 * time.Hour)
		defer t.Stop()
		for {
			if err := st.PruneAppliedOps(ctx, 30*24*time.Hour); err != nil && ctx.Err() == nil {
				log.Warn("prune applied ops", "err", err)
			}
			if err := st.PruneIcons(ctx); err != nil && ctx.Err() == nil {
				log.Warn("prune icons", "err", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("serve", "err", err)
		os.Exit(1)
	}
	log.Info("stopped")
}

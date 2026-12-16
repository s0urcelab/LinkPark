package api

import (
	"database/sql"
	"errors"
	"io"
	"net/http"

	"github.com/linkpark/server/internal/store"
)

func (s *Server) handlePutIcon(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, store.MaxIconBytes))
	if err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			writeError(w, http.StatusRequestEntityTooLarge, "icon too large")
		} else {
			writeError(w, http.StatusBadRequest, "cannot read icon")
		}
		return
	}
	if err := s.store.PutIcon(r.Context(), r.PathValue("hash"), data); err != nil {
		s.storeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleGetIcon(w http.ResponseWriter, r *http.Request) {
	data, err := s.store.Icon(r.Context(), r.PathValue("hash"))
	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusNotFound, "icon not found")
		return
	}
	if err != nil {
		s.storeError(w, err)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Add("Vary", "Authorization")
	w.Write(data)
}

func (s *Server) handleMissingIcons(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Hashes []string `json:"hashes"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	if !decode(w, r, &req) {
		return
	}
	if req.Hashes == nil {
		writeError(w, http.StatusBadRequest, "hashes array required")
		return
	}
	if len(req.Hashes) > store.MaxIconHashes {
		writeError(w, http.StatusRequestEntityTooLarge, "too many hashes")
		return
	}
	missing, err := s.store.MissingIcons(r.Context(), req.Hashes)
	if err != nil {
		s.storeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]string{"missing": missing})
}

package api

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestIconRoutes(t *testing.T) {
	ts := newTestServer(t)
	const base = "/api/v1/icons/"
	encode := func(size int) []byte {
		var b bytes.Buffer
		if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, size, size))); err != nil {
			t.Fatal(err)
		}
		return b.Bytes()
	}
	digest := func(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }
	data := encode(32)
	hash := digest(data)
	other := strings.Repeat("a", 64)
	for method, path := range map[string]string{"POST": "missing", "GET": hash, "PUT": hash} {
		if code, _ := do(t, ts, method, base+path, "", nil); code != 401 {
			t.Errorf("%s auth: %d", method, code)
		}
	}
	request := func(method, h string, b []byte, want int) (http.Header, []byte) {
		t.Helper()
		req, err := http.NewRequest(method, ts.URL+base+h, bytes.NewReader(b))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", "chrome-extension://abc")
		req.Header.Set("Authorization", "Bearer "+testToken)
		req.Header.Set("Content-Type", "image/png")
		resp, err := ts.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		buf, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != want {
			t.Fatalf("%s %s: got %d want %d", method, h, resp.StatusCode, want)
		}
		return resp.Header, buf
	}
	hdr, _ := request("OPTIONS", hash, nil, 204)
	if !strings.Contains(hdr.Get("Access-Control-Allow-Methods"), "PUT") {
		t.Fatal(hdr)
	}
	request("GET", hash, nil, 404)
	request("PUT", strings.ToUpper(hash), data, 422)
	request("PUT", other, data, 422)
	request("PUT", hash, make([]byte, 16385), 413)
	for _, bad := range [][]byte{encode(16), data[:len(data)-2], []byte("not png")} {
		request("PUT", digest(bad), bad, 422)
	}
	request("PUT", hash, data, 204)
	request("PUT", hash, data, 204)
	hdr, got := request("GET", hash, nil, 200)
	if !bytes.Equal(got, data) || hdr.Get("Content-Type") != "image/png" || hdr.Get("Cache-Control") != "private, max-age=31536000, immutable" {
		t.Fatalf("bad response: %v", hdr)
	}
	missing := func(hashes []string, want int) any {
		t.Helper()
		code, out := do(t, ts, "POST", base+"missing", testToken, map[string]any{"hashes": hashes})
		if code != want {
			t.Fatalf("missing: %d %v", code, out)
		}
		return out["missing"]
	}
	if m := missing([]string{hash, other, other}, 200).([]any); len(m) != 1 || m[0] != other {
		t.Fatal(m)
	}
	if m := missing([]string{}, 200).([]any); len(m) != 0 {
		t.Fatal(m)
	}
	missing([]string{"invalid"}, 422)
	hashes := make([]string, 501)
	for i := range hashes {
		hashes[i] = hash
	}
	missing(hashes[:500], 200)
	missing(hashes, 413)
}

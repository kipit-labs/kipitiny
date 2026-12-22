package http

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/infrastructure/sqlite"
	"github.com/kipit-labs/kipitiny/internal/usecase/deploy"
	"github.com/kipit-labs/kipitiny/internal/usecase/monitoring"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

func TestWritePageStarting(t *testing.T) {
	starting := deploy.Page{Starting: true, Body: []byte("<html>starting</html>")}
	for _, tc := range []struct {
		accept, wantType, wantBody string
	}{
		{"text/html,application/xhtml+xml,*/*;q=0.8", "text/html; charset=utf-8", "starting</html>"},
		{"application/json", "application/json", `"error":"starting"`},
		{"", "application/json", `"error":"starting"`},
	} {
		r := httptest.NewRequest(http.MethodGet, "/api/pages/x", nil)
		r.Header.Set("Accept", tc.accept)
		w := httptest.NewRecorder()
		writePage(w, r, starting)
		if w.Code != http.StatusServiceUnavailable || w.Header().Get("Retry-After") != "5" || w.Header().Get("Refresh") != "3" {
			t.Errorf("accept %q: status %d, Retry-After %q; want 503 and 5", tc.accept, w.Code, w.Header().Get("Retry-After"))
		}
		if got := w.Header().Get("Content-Type"); got != tc.wantType || !strings.Contains(w.Body.String(), tc.wantBody) {
			t.Errorf("accept %q: %s %q", tc.accept, got, w.Body.String())
		}
	}

	w := httptest.NewRecorder()
	writePage(w, httptest.NewRequest(http.MethodGet, "/api/pages/x", nil), deploy.Page{Body: []byte("down")})
	if w.Header().Get("Retry-After") != "300" || w.Body.String() != "down" {
		t.Errorf("a down app keeps its page for every client, got %q", w.Body.String())
	}
}

func TestStatusPage(t *testing.T) {
	st, err := sqlite.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	cfg := config.Config{}
	cfg.Traefik.Enabled = true
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	c := newTestApp(cfg, st, nil, log)
	get := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		Pages(c, log).ServeHTTP(w, httptest.NewRequest(http.MethodGet, network.StatusPath, nil))
		return w
	}
	if w := get(); w.Code != http.StatusNotFound {
		t.Errorf("off: %d", w.Code)
	}
	if _, err := c.SetStatusPage(context.Background(), monitoring.StatusPageSettings{Enabled: true, Domain: "status.example.com", Title: "Acme"}); err != nil {
		t.Fatal(err)
	}
	if w := get(); w.Code != http.StatusOK || w.Header().Get("Content-Security-Policy") != pageCSP || !strings.Contains(w.Body.String(), "<h1>Acme</h1>") {
		t.Errorf("on: %d %v\n%s", w.Code, w.Header(), w.Body)
	}
}

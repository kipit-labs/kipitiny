package http

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// TestShowSecretRoutes: with the env permission, someone signed in sees a
// secret; an API token never does (TestRouteAccessOverHTTP).
func TestShowSecretRoutes(t *testing.T) {
	m := newMembers(t)
	ctx := context.Background()
	project, service := m.shop[identity.IDProject], m.shop[identity.IDService]
	if _, err := m.st.SetProjectEnv(ctx, project, map[string]string{"PASS": "s3cret"}, []string{"PASS"}); err != nil {
		t.Fatal(err)
	}
	if _, err := m.st.SavePreviewSettings(ctx, domain.PreviewSettings{ProjectID: project, Env: map[string]string{"PASS": "s3cret"},
		Secrets: []string{"PASS"}, Inherit: []string{}}); err != nil {
		t.Fatal(err)
	}
	svc, err := m.st.GetService(ctx, service)
	if err != nil {
		t.Fatal(err)
	}
	svc.Env, svc.Secrets = map[string]string{"PASS": "s3cret"}, []string{"PASS"}
	if _, err := m.st.UpdateService(ctx, svc); err != nil {
		t.Fatal(err)
	}
	const session = "session-token"
	hash := sha256.Sum256([]byte(session))
	if err := m.st.CreateSession(ctx, domain.Session{TokenHash: hex.EncodeToString(hash[:]), UserID: m.member.ID, ExpiresAt: time.Now().Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
	get := func(path string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: session})
		w := httptest.NewRecorder()
		m.api.ServeHTTP(w, r)
		return w
	}
	for _, base := range []string{"/api/services/" + service, "/api/projects/" + project, "/api/projects/" + project + "/preview-settings"} {
		path := base + "/secrets/PASS"
		m.as(t, []identity.Perm{identity.PermView, identity.PermSettings})
		if w := get(path); w.Code != http.StatusForbidden {
			t.Errorf("%s without env: %d %s", path, w.Code, w.Body)
		}
		m.as(t, []identity.Perm{identity.PermView, identity.PermEnv})
		w := get(path)
		var body struct{ Value string }
		if err := json.Unmarshal(w.Body.Bytes(), &body); w.Code != http.StatusOK || err != nil || body.Value != "s3cret" {
			t.Errorf("%s with env: %d %s", path, w.Code, w.Body)
		}
		if got := w.Header().Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s: Cache-Control %q", path, got)
		}
		if w := get(base + "/secrets/NOPE"); w.Code != http.StatusNotFound {
			t.Errorf("%s: unknown name: %d", base, w.Code)
		}
	}
}

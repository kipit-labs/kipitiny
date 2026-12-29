package main

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// TestAPIDeployPending saves settings only a deploy applies: the service says
// so until its deploy, and not after a deploy of another tag or a rollback.
func TestAPIDeployPending(t *testing.T) {
	a := newTestApp(t)
	admin := a.admin(t)
	p := admin.project("shop")
	web := admin.deployed(p.ID, strings.Replace(whoami, `"port": 80`, `"port": 80, "domain": "web.localhost"`, 1))
	service := "/api/services/" + web.ID

	pending := func(when string, want bool) {
		t.Helper()
		var got struct{ DeployPending, RoutePending bool }
		admin.do(http.MethodGet, service, nil, &got, http.StatusOK)
		if got.DeployPending != want || got.RoutePending {
			t.Errorf("%s: %+v, want deployPending %v", when, got, want)
		}
	}
	ship := func(path string, body any) {
		t.Helper()
		var d struct{ ID, Status, Error string }
		admin.do(http.MethodPost, service+path, body, &d, http.StatusAccepted)
		eventually(t, path, 5*time.Minute, func() bool {
			admin.do(http.MethodGet, "/api/deployments/"+d.ID, nil, &d, http.StatusOK)
			return d.Status != string(domain.DeploymentRunning)
		})
		if d.Status != string(domain.DeploymentSucceeded) {
			t.Fatalf("%s: %s: %s", path, d.Status, d.Error)
		}
	}

	pending("just deployed", false)
	admin.do(http.MethodPatch, service, map[string]any{"replicas": 1, "icon": "ghost"}, nil, http.StatusOK)
	pending("a new icon", false)
	admin.do(http.MethodPatch, service, map[string]any{"middlewares": map[string]any{"ipAllowList": []string{"203.0.113.7"}}}, nil, http.StatusOK)
	pending("an IP allowlist", true)
	ship("/deploy", nil)
	pending("the allowlist deployed", false)
	ship("/deploy", map[string]string{"tag": "v1.11"})
	pending("another tag deployed", false)
	ship("/rollback", map[string]string{})
	pending("rolled back", false)
	admin.do(http.MethodPatch, service, map[string]any{"memoryMb": 128}, nil, http.StatusOK)
	pending("a memory limit after the rollback", true)
}

package main

import (
	"net/http"
	"strings"
	"testing"
)

// TestAPIShowSecret reads one secret back: someone signed in gets it and the
// audit log keeps it, an API token of theirs is refused.
func TestAPIShowSecret(t *testing.T) {
	a := newTestApp(t)
	admin := a.admin(t)
	shop := admin.project("shop")
	admin.do(http.MethodPut, "/api/projects/"+shop.ID+"/env",
		map[string]any{"env": map[string]string{"HOST": "db", "PASS": "s3cret"}, "secrets": []string{"PASS"}}, nil, http.StatusOK)
	path := "/api/projects/" + shop.ID + "/secrets/"

	var project struct{ Env map[string]string }
	admin.do(http.MethodGet, "/api/projects/"+shop.ID, nil, &project, http.StatusOK)
	if project.Env["PASS"] != "********" {
		t.Errorf("the project shows its secret: %v", project.Env)
	}
	var secret struct{ Value string }
	admin.do(http.MethodGet, path+"PASS", nil, &secret, http.StatusOK)
	if secret.Value != "s3cret" {
		t.Errorf("shown: %q", secret.Value)
	}
	admin.do(http.MethodGet, path+"HOST", nil, nil, http.StatusNotFound)

	_, token := admin.tokenFor(shop.ID, "view", "env")
	a.withToken(t, token).do(http.MethodGet, path+"PASS", nil, nil, http.StatusForbidden)

	var log []struct{ Actor, Action, Target string }
	admin.do(http.MethodGet, "/api/audit?q=show+secret", nil, &log, http.StatusOK)
	if len(log) != 1 || log[0].Target != "shop PASS" || !strings.Contains(log[0].Actor, "admin") {
		t.Errorf("audit log: %+v", log)
	}
}

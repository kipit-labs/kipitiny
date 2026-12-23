package main

import (
	"net/http"
	"strings"
	"testing"
)

// TestAPIOneAppOfAProject puts one app in maintenance and lets the apps of its
// project sleep on their own.
func TestAPIOneAppOfAProject(t *testing.T) {
	a := newTestApp(t)
	admin := a.admin(t)
	p := admin.project("shop")
	routed := func(name string) service {
		return admin.deployed(p.ID, strings.Replace(whoami, `"name": "web"`, `"name": "`+name+`", "domain": "`+name+`.localhost"`, 1))
	}
	web, api := routed("web"), routed("api")
	_, token := admin.tokenFor(p.ID, "view", "deploy")
	ci := a.withToken(t, token)

	mode := func(id string) (s struct{ MaintenanceMode string }) {
		admin.do(http.MethodGet, "/api/services/"+id, nil, &s, http.StatusOK)
		return s
	}
	ci.do(http.MethodPut, "/api/services/"+web.ID+"/maintenance", map[string]string{"mode": "on"}, nil, http.StatusOK)
	ci.do(http.MethodPut, "/api/services/"+web.ID+"/maintenance", map[string]string{"mode": "maybe"}, nil, http.StatusBadRequest)
	if w, o := mode(web.ID), mode(api.ID); w.MaintenanceMode != "on" || o.MaintenanceMode != "inherit" {
		t.Errorf("web is %q, api %q", w.MaintenanceMode, o.MaintenanceMode)
	}
	admin.do(http.MethodGet, "/api/services/"+web.ID, nil, &web, http.StatusOK)
	if !web.running() {
		t.Error("maintenance stopped web")
	}

	var got struct {
		SleepAfterSeconds int
		SleepScope        string
	}
	sleep := "/api/projects/" + p.ID + "/sleep"
	ci.do(http.MethodPut, sleep, map[string]any{"sleepAfterSeconds": 600}, nil, http.StatusForbidden)
	admin.do(http.MethodPut, sleep, map[string]any{"sleepAfterSeconds": 600}, &got, http.StatusOK)
	if got.SleepScope != "all" {
		t.Errorf("a project sleeps whole unless told otherwise, got %q", got.SleepScope)
	}
	admin.do(http.MethodPut, sleep, map[string]any{"sleepAfterSeconds": 600, "scope": "apps"}, &got, http.StatusOK)
	if got.SleepAfterSeconds != 600 || got.SleepScope != "apps" {
		t.Errorf("sleep: %+v", got)
	}
}

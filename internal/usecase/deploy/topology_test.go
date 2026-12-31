package deploy

import (
	"slices"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

func TestEnvLinks(t *testing.T) {
	main := domain.Service{ID: "db1", Name: "main", Kind: domain.ServiceKindPostgres}
	cache := domain.Service{ID: "db2", Name: "cache", Kind: domain.ServiceKindPostgres}
	api := domain.Service{ID: "api", Name: "api", Kind: domain.ServiceKindApp}
	p := domain.Project{Env: map[string]string{"SHARED": "{{ db.cache.URL }}", "PLAIN": "x"}}
	app := domain.Service{ID: "app", Name: "app", Kind: domain.ServiceKindApp, Env: map[string]string{
		"DATABASE_URL": "{{ db.main.URL }}",
		"PGHOST":       "{{db.main.HOST}}",
		"CACHE":        "{{ project.SHARED }}",
		"API_URL":      "{{ app.api.URL }}/v1?from={{ app.api.DOMAIN }}",
		"SELF":         "{{ app.app.URL }}",
		"OTHER":        "{{ project.PLAIN }} {{ db.gone.URL }} {{ db.api.URL }} {{ app.main.URL }}",
	}}
	own := []domain.Service{main, cache, api, app}

	want := []TopoLink{{To: "api", Keys: []string{"API_URL"}}, {To: "db1", Keys: []string{"DATABASE_URL", "PGHOST"}}, {To: "db2", Keys: []string{"CACHE"}}}
	got := envLinks(app, p, own)
	if !slices.EqualFunc(got, want, func(a, b TopoLink) bool { return a.To == b.To && slices.Equal(a.Keys, b.Keys) }) {
		t.Errorf("envLinks = %v", got)
	}
	if ids := usedDatabases(got, own); !slices.Equal(ids, []string{"db1", "db2"}) {
		t.Errorf("usedDatabases = %v", ids)
	}
	// Both are arrays in the API, never null.
	if got := envLinks(domain.Service{ID: "x"}, p, own); got == nil || len(got) != 0 {
		t.Errorf("no env: %v", got)
	}
	if ids := usedDatabases(nil, own); ids == nil || len(ids) != 0 {
		t.Errorf("no links: %v", ids)
	}
}

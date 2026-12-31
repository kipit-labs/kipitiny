package sqlite

import (
	"context"
	"slices"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

func TestRecentDeployments(t *testing.T) {
	s, ctx := open(t), context.Background()
	deploy := func(project string) (projectID, id string) {
		t.Helper()
		p, err := s.CreateProject(ctx, domain.Project{Name: project, ServerID: domain.LocalServerID})
		if err != nil {
			t.Fatal(err)
		}
		svc, err := s.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "web", Kind: domain.ServiceKindApp, Image: "nginx", Replicas: 1})
		if err != nil {
			t.Fatal(err)
		}
		d, err := s.CreateDeployment(ctx, domain.Deployment{ServiceID: svc.ID, Status: domain.DeploymentSucceeded})
		if err != nil {
			t.Fatal(err)
		}
		return p.ID, d.ID
	}
	shop, older := deploy("shop")
	_, newer := deploy("other")
	for name, c := range map[string]struct {
		projects []string
		limit    int
		want     []string
	}{
		"every project":     {nil, 10, []string{newer, older}},
		"the newest":        {nil, 1, []string{newer}},
		"one project":       {[]string{shop}, 10, []string{older}},
		"no project at all": {[]string{}, 10, nil},
	} {
		ds, err := s.RecentDeployments(ctx, c.projects, c.limit)
		var ids []string
		for _, d := range ds {
			ids = append(ids, d.ID)
		}
		if err != nil || !slices.Equal(ids, c.want) {
			t.Errorf("%s: %v %v, want %v", name, ids, err, c.want)
		}
	}
}

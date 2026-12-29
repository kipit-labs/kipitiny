package deploy

import (
	"context"
	"encoding/json"
	"slices"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

// noContainers is a daemon that runs nothing.
type noContainers struct{ domain.ContainerRuntime }

func (noContainers) ListContainers(context.Context, map[string]string) ([]domain.Container, error) {
	return nil, nil
}

const pinned = "nginx:1.27@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

// deployedApp is an app of a new project, deployed as d says over a deploy of
// its current settings.
func deployedApp(t *testing.T, c *testCore, change func(*domain.Deployment)) domain.Service {
	t.Helper()
	ctx := context.Background()
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "shop", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	v, err := c.CreateService(ctx, p.ID, ServiceInput{Name: "web", Image: "nginx:1.27", Domain: "web.example.com", Port: 80,
		Env: map[string]string{"MODE": "a", "KEY": "s3cret"}, Secrets: []string{"KEY"}})
	if err != nil {
		t.Fatal(err)
	}
	svc := deployAs(t, c, v.ID, change)
	if route, deploy := c.pending(ctx, svc); route || deploy {
		t.Fatalf("right after a deploy: pending = %v, %v", route, deploy)
	}
	return svc
}

func deployAs(t *testing.T, c *testCore, id string, change func(*domain.Deployment)) domain.Service {
	t.Helper()
	ctx := context.Background()
	svc, err := c.store.GetService(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	d := domain.Deployment{ServiceID: id, Status: domain.DeploymentSucceeded, Image: pinned, ServiceImage: svc.Image, Config: svc}
	d.Config.Image = pinned
	if change != nil {
		change(&d)
	}
	if d, err = c.store.CreateDeployment(ctx, d); err != nil {
		t.Fatal(err)
	}
	if err := c.store.SetCurrentDeployment(ctx, id, d.ID); err != nil {
		t.Fatal(err)
	}
	svc, err = c.store.GetService(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	return svc
}

func patch(t *testing.T, body string) ServicePatch {
	t.Helper()
	var p ServicePatch
	if err := json.Unmarshal([]byte(body), &p); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestDeployPending(t *testing.T) {
	for _, tc := range []struct {
		name, patch   string
		route, deploy bool
	}{
		{"IP allowlist", `{"middlewares": {"ipAllowList": ["10.0.0.0/8"]}}`, false, true},
		{"basic auth", `{"middlewares": {"basicAuth": [{"name": "ann", "password": "correct horse"}]}}`, false, true},
		{"rate limit", `{"middlewares": {"rateLimit": {"average": 5}}}`, false, true},
		{"headers", `{"middlewares": {"headers": {"X-Robots-Tag": "noindex"}}}`, false, true},
		{"domain", `{"domain": "new.example.com"}`, true, true},
		{"port", `{"port": 8080}`, true, true},
		{"image", `{"image": "nginx:1.28"}`, false, true},
		{"variable", `{"env": {"MODE": "b", "KEY": "********"}}`, false, true},
		{"memory", `{"memoryMb": 256}`, false, true},
		{"command", `{"runtime": {"command": ["nginx"]}}`, false, true},
		{"volume", `{"volumes": [{"name": "data", "path": "/data"}]}`, false, true},
		{"published port", `{"publishedPorts": [{"hostPort": 8000, "containerPort": 80, "protocol": "tcp"}]}`, false, true},
		{"file", `{"files": [{"path": "/etc/app.conf", "content": "YQ=="}]}`, false, true},
		{"pre-deploy", `{"preDeploy": "migrate"}`, false, true},

		{"nothing", `{}`, false, false},
		{"the same again", `{"image": "nginx:1.27", "env": {"MODE": "a", "KEY": "********"}, "volumes": [], "publishedPorts": [], "routes": [], "files": [],
			"runtime": {"command": [], "tmpfs": {}, "capAdd": []}, "healthcheck": {"test": []}, "middlewares": {"ipAllowList": [], "headers": {}}, "projectNetworks": ["default"]}`, false, false},
		{"applied at once", `{"icon": "ghost", "tags": ["front"], "replicas": 3, "analytics": true, "preview": "skip", "preBackup": "sync", "dependsOn": [{"service": "db"}]}`, false, false},
		{"a variable made secret", `{"secrets": ["KEY", "MODE"]}`, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			c := newTestCore(t, config.Config{})
			svc := deployedApp(t, c, nil)
			saved, err := c.updateService(ctx, svc.ID, patch(t, tc.patch))
			if err != nil {
				t.Fatal(err)
			}
			// As answered to the change, then as read again.
			stored, err := c.store.GetService(ctx, svc.ID)
			if err != nil {
				t.Fatal(err)
			}
			for _, s := range []domain.Service{saved, stored} {
				if route, deploy := c.pending(ctx, s); route != tc.route || deploy != tc.deploy {
					t.Errorf("pending = %v, %v; want %v, %v", route, deploy, tc.route, tc.deploy)
				}
			}
			if route, deploy := c.pending(ctx, deployAs(t, c, svc.ID, nil)); route || deploy {
				t.Errorf("once deployed: pending = %v, %v", route, deploy)
			}
		})
	}
}

func TestDeployPendingNever(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	svc := deployedApp(t, c, nil)
	svc.MemoryMB = 64

	fresh, previewsOnly := svc, svc
	fresh.CurrentDeploymentID = ""
	previewsOnly.Preview, previewsOnly.Stopped = "only", true
	for name, s := range map[string]domain.Service{"never deployed": fresh, "previews only": previewsOnly} {
		if _, deploy := c.pending(ctx, s); deploy {
			t.Errorf("%s: a deploy waits", name)
		}
	}
	// Starting a stopped app runs it as it was deployed.
	svc.Stopped = true
	if _, deploy := c.pending(ctx, svc); !deploy {
		t.Error("stopped: its change still waits for a deploy")
	}
	if err := c.store.SetServiceMaintenance(ctx, svc.ID, domain.MaintenanceOn); err != nil {
		t.Fatal(err)
	}
	if svc, _ = c.store.GetService(ctx, svc.ID); svc.MaintenanceMode != domain.MaintenanceOn {
		t.Fatal("not in maintenance")
	}
	if _, deploy := c.pending(ctx, svc); deploy {
		t.Error("maintenance applies at once")
	}
}

// A rollback runs another image than the setting's, which is no change saved
// since; the next one is.
func TestDeployPendingRollback(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	svc := deployedApp(t, c, func(d *domain.Deployment) { d.Image, d.Config.Image = "nginx:1.26@sha256:old", "nginx:1.26@sha256:old" })
	svc.Image = "nginx:1.28"
	if _, deploy := c.pending(ctx, svc); !deploy {
		t.Error("an image set after a rollback waits for a deploy")
	}
}

// A deployment stored before the setting's image was kept tells its route and
// who may get in; the rest of its settings may have changed in form since.
func TestDeployPendingOlderDeployment(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	svc := deployedApp(t, c, func(d *domain.Deployment) {
		d.ServiceImage, d.Config.Env, d.Config.Volumes = "", map[string]string{"URL": "{{ app.renamed.URL }}"}, nil
	})
	svc.Middlewares.IPAllowList = []string{"10.0.0.0/8"}
	if route, deploy := c.pending(ctx, svc); route || !deploy {
		t.Errorf("an allowlist: pending = %v, %v", route, deploy)
	}
	noConfig := deployAs(t, c, svc.ID, func(d *domain.Deployment) { d.ServiceImage, d.Config = "", domain.Service{} })
	noConfig.Domain = "new.example.com"
	if route, deploy := c.pending(ctx, noConfig); route || deploy {
		t.Errorf("a deployment without its settings: pending = %v, %v", route, deploy)
	}
}

// Passwords fetched at deploy are hashed into the deployment alone.
func TestDeployPendingFetchedPassword(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	id := deployedApp(t, c, nil).ID
	svc, err := c.store.GetService(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	svc.Middlewares = domain.Middlewares{BasicAuth: []domain.BasicAuthUser{{Name: "bob", Ref: "{{ fake://bob }}"}}}
	if _, err := c.store.UpdateService(ctx, svc); err != nil {
		t.Fatal(err)
	}
	svc = deployAs(t, c, id, func(d *domain.Deployment) {
		d.Config.Middlewares.BasicAuth = []domain.BasicAuthUser{{Name: "bob", Ref: "{{ fake://bob }}", Hash: "fetched"}}
	})
	if _, deploy := c.pending(ctx, svc); deploy {
		t.Error("the hash of a fetched password isn't a change")
	}
	svc.Middlewares.BasicAuth = []domain.BasicAuthUser{{Name: "bob", Ref: "{{ fake://other }}"}}
	if _, deploy := c.pending(ctx, svc); !deploy {
		t.Error("another password waits for a deploy")
	}
}

// Renaming an app rewrites the references to it, which resolve to the same
// URL: nothing to deploy, and a replica recreated from the deployment still
// finds it.
func TestRenameAppKeepsDeployedReferences(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	c.dk = noContainers{}
	web := deployedApp(t, c, nil)
	v, err := c.CreateService(ctx, web.ProjectID, ServiceInput{Name: "worker", Image: "nginx:1.27", Env: map[string]string{"WEB": "{{ app.web.URL }}"}})
	if err != nil {
		t.Fatal(err)
	}
	deployAs(t, c, v.ID, nil)
	if _, err := c.RenameService(ctx, web.ID, "front"); err != nil {
		t.Fatal(err)
	}
	worker, err := c.store.GetService(ctx, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	d, err := c.store.GetDeployment(ctx, worker.CurrentDeploymentID)
	if err != nil {
		t.Fatal(err)
	}
	const want = "{{ app.front.URL }}"
	if worker.Env["WEB"] != want || d.Config.Env["WEB"] != want || d.Image != pinned {
		t.Errorf("service %q, deployment %q of %s", worker.Env["WEB"], d.Config.Env["WEB"], d.Image)
	}
	if _, deploy := c.pending(ctx, worker); deploy {
		t.Error("the rename waits for a deploy of worker")
	}
}

// The views answer it without saying what changed: it could be a secret.
func TestServiceViewDeployPending(t *testing.T) {
	ctx := context.Background()
	c := newTestCore(t, config.Config{})
	c.dk = noContainers{}
	svc := deployedApp(t, c, nil)
	got, err := c.UpdateService(ctx, svc.ID, ServicePatch{Middlewares: &network.MiddlewaresInput{IPAllowList: []string{"10.0.0.0/8"}}})
	if err != nil {
		t.Fatal(err)
	}
	list, err := c.ListServices(ctx, svc.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range append(slices.Clone(list), got) {
		if !v.DeployPending || v.RoutePending {
			t.Errorf("deployPending = %v, routePending = %v", v.DeployPending, v.RoutePending)
		}
	}
}

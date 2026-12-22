package data

import (
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

func TestObjectServer(t *testing.T) {
	for _, tc := range []struct {
		env          []string
		addr, region string
	}{
		{[]string{"PATH=/bin", "RUSTFS_ACCESS_KEY=k", "RUSTFS_SECRET_KEY=s=1"}, "127.0.0.1:9000", ""},
		{[]string{"MINIO_ROOT_USER=k", "MINIO_ROOT_PASSWORD=s=1"}, "127.0.0.1:9000", ""},
		{[]string{"GARAGE_DEFAULT_ACCESS_KEY=k", "GARAGE_DEFAULT_SECRET_KEY=s=1"}, "127.0.0.1:3900", "garage"},
		{[]string{"RUSTFS_ACCESS_KEY=k", "RUSTFS_SECRET_KEY="}, "", ""},
		{nil, "", ""},
	} {
		s, ok := objectServer(tc.env)
		if ok != (tc.addr != "") || s.Addr != tc.addr || s.Region != tc.region || ok && (s.AccessKey != "k" || s.SecretKey != "s=1") {
			t.Errorf("%v: %+v %v", tc.env, s, ok)
		}
	}
}

// objectsRuntime is a daemon with one running RustFS container.
type objectsRuntime struct{ domain.ContainerRuntime }

func (objectsRuntime) ListContainers(context.Context, map[string]string) ([]domain.Container, error) {
	return []domain.Container{{ID: "c1", State: domain.StateRunning}}, nil
}

func (objectsRuntime) InspectContainer(context.Context, string) (domain.ContainerInfo, error) {
	return domain.ContainerInfo{ID: "c1", Env: []string{"RUSTFS_ACCESS_KEY=k", "RUSTFS_SECRET_KEY=s"}}, nil
}

// memObjects is a bucket in memory.
type memObjects struct {
	Objects
	files map[string]string
}

func (m memObjects) List(string, string, string, int) (domain.ObjectPage, error) {
	return domain.ObjectPage{}, nil
}

func (m memObjects) Stat(_ context.Context, _, key string) (domain.Object, error) {
	if _, ok := m.files[key]; !ok {
		return domain.Object{}, domain.ErrNotFound
	}
	return domain.Object{Key: key}, nil
}

func (m memObjects) Put(_ context.Context, _, key, _ string, r io.Reader, _ int64) error {
	b, err := io.ReadAll(r)
	m.files[key] = string(b)
	return err
}

func (m memObjects) Delete(_ context.Context, _, key string) error {
	delete(m.files, key)
	return nil
}

func (memObjects) Close() {}

func TestObjectsAccess(t *testing.T) {
	ctx := context.Background()
	c := newTestData(t, config.Config{}, objectsRuntime{})
	files := map[string]string{"a.txt": "old"}
	c.openObjects = func(domain.ObjectServer, func(context.Context) (net.Conn, error)) (Objects, error) {
		return memObjects{files: files}, nil
	}
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "shop", ServerID: domain.LocalServerID})
	if err != nil {
		t.Fatal(err)
	}
	svc, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: "s3", Kind: domain.ServiceKindApp, Image: "rustfs/rustfs", Replicas: 1})
	if err != nil {
		t.Fatal(err)
	}
	upload := func(ctx context.Context, key string, overwrite bool) error {
		return c.UploadObject(ctx, svc.ID, "b", key, "", strings.NewReader("new"), 3, overwrite)
	}

	nobody := identity.WithActor(ctx, reader(svc, "files", "files-write"))
	if _, err := c.ListObjects(nobody, svc.ID, "b", "", ""); !errors.Is(err, identity.ErrForbidden) {
		t.Errorf("list without data: %v", err)
	}
	browse := identity.WithActor(ctx, reader(svc, "data"))
	if _, err := c.ListObjects(browse, svc.ID, "b", "", ""); err != nil {
		t.Errorf("list: %v", err)
	}
	if err := upload(browse, "b.txt", false); !errors.Is(err, identity.ErrForbidden) {
		t.Errorf("upload without data-write: %v", err)
	}
	if err := c.DeleteObjects(browse, svc.ID, "b", []string{"a.txt"}); !errors.Is(err, identity.ErrForbidden) {
		t.Errorf("delete without data-write: %v", err)
	}
	edit := identity.WithActor(ctx, reader(svc, "data", "data-write"))
	if err := upload(edit, "a.txt", false); !errors.Is(err, domain.ErrConflict) || files["a.txt"] != "old" {
		t.Errorf("existing object: %v, holds %q", err, files["a.txt"])
	}
	if err := upload(edit, "a.txt", true); err != nil || files["a.txt"] != "new" {
		t.Errorf("replace: %v, holds %q", err, files["a.txt"])
	}
	if err := c.DeleteObjects(edit, svc.ID, "b", nil); !errors.Is(err, ErrInvalid) {
		t.Errorf("delete nothing: %v", err)
	}
	if err := c.DeleteObjects(edit, svc.ID, "b", []string{"a.txt"}); err != nil || len(files) != 0 {
		t.Errorf("delete: %v, left %v", err, files)
	}
}

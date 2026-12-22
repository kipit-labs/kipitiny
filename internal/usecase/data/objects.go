package data

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

// The objects browser signs in to an app that is an S3 server with the root
// key of its own environment. The manager may share no network with it, nor
// even run on its server: each connection is an exec of the manager's `dial`
// command in a helper that joins the container's network.

const (
	// ObjectsPage is how many objects and prefixes a page holds.
	ObjectsPage = 200
	// ObjectsDeleteMax is how many objects one request deletes.
	ObjectsDeleteMax = 1000
)

// Objects is a client of one S3 server (infrastructure/storage).
type Objects interface {
	Buckets(ctx context.Context) ([]domain.Bucket, error)
	// List returns what is right under prefix, page being the one before's Next.
	List(bucket, prefix, page string, limit int) (domain.ObjectPage, error)
	Stat(ctx context.Context, bucket, key string) (domain.Object, error)
	Get(ctx context.Context, bucket, key string) (io.ReadCloser, error)
	// Put stores size bytes of r, -1 until its end.
	Put(ctx context.Context, bucket, key, contentType string, r io.Reader, size int64) error
	Delete(ctx context.Context, bucket, key string) error
	Close()
}

// objectServers are the S3 servers known by the root key in their
// environment, on the port their image listens on.
//
// shortcut: a server told to listen on another port isn't reached; read it
// from its environment (RUSTFS_ADDRESS) if someone needs it.
var objectServers = []struct {
	accessKey, secretKey string
	port                 int
	region               string
}{
	{"RUSTFS_ACCESS_KEY", "RUSTFS_SECRET_KEY", 9000, ""},
	{"MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD", 9000, ""},
	{"GARAGE_DEFAULT_ACCESS_KEY", "GARAGE_DEFAULT_SECRET_KEY", 3900, "garage"},
}

// objectServer finds the S3 server a container with env is.
func objectServer(env []string) (domain.ObjectServer, bool) {
	vars := map[string]string{}
	for _, e := range env {
		k, v, _ := strings.Cut(e, "=")
		vars[k] = v
	}
	for _, s := range objectServers {
		if vars[s.accessKey] != "" && vars[s.secretKey] != "" {
			return domain.ObjectServer{
				Addr: net.JoinHostPort("127.0.0.1", strconv.Itoa(s.port)), Region: s.region,
				AccessKey: vars[s.accessKey], SecretKey: vars[s.secretKey],
			}, true
		}
	}
	return domain.ObjectServer{}, false
}

// withObjects runs fn on a client of the S3 server service id is, for an
// actor holding perm.
func (c *Data) withObjects(ctx context.Context, id string, perm identity.Perm, fn func(Objects) error) error {
	if err := c.mgr.RequireOn(ctx, id, perm); err != nil {
		return err
	}
	svc, err := c.store.GetService(ctx, id)
	if err != nil {
		return err
	}
	if svc.Kind != domain.ServiceKindApp {
		return fmt.Errorf("%w: %s is not an S3 server", ErrInvalid, svc.Name)
	}
	ct, err := c.runningContainer(ctx, svc)
	if err != nil {
		return err
	}
	dk := c.mgr.DockerFor(svc.ServerID)
	info, err := dk.InspectContainer(ctx, ct)
	if err != nil {
		return err
	}
	server, ok := objectServer(info.Env)
	if !ok {
		return fmt.Errorf("%w: %s is not an S3 server kipitiny knows: it has no RustFS, MinIO or Garage root key in its environment", ErrInvalid, svc.Name)
	}
	d := &objectsDialer{c: c, svc: svc, dk: dk, container: ct, addr: server.Addr}
	o, err := c.openObjects(server, d.dial)
	if err != nil {
		return err
	}
	defer o.Close()
	err = fn(o)
	if err != nil && d.refused.Load() {
		return fmt.Errorf("%w: %s doesn't answer on port %s: is it still starting?", ErrInvalid, svc.Name, server.Addr[strings.LastIndex(server.Addr, ":")+1:])
	}
	return err
}

// auditObjects records a change to a bucket.
func (c *Data) auditObjects(ctx context.Context, action, serviceID, what string, err error) {
	status := http.StatusOK
	if err != nil {
		status = http.StatusBadRequest
	}
	c.mgr.Audit(ctx, "object "+action, serviceID+":"+what, status, err)
}

func (c *Data) ListBuckets(ctx context.Context, serviceID string) (bs []domain.Bucket, err error) {
	ctx, cancel := context.WithTimeout(ctx, filesBrowseTimeout)
	defer cancel()
	err = c.withObjects(ctx, serviceID, identity.PermData, func(o Objects) error {
		bs, err = o.Buckets(ctx)
		return err
	})
	return bs, err
}

func (c *Data) ListObjects(ctx context.Context, serviceID, bucket, prefix, page string) (p domain.ObjectPage, err error) {
	err = c.withObjects(ctx, serviceID, identity.PermData, func(o Objects) error {
		p, err = o.List(bucket, prefix, page, ObjectsPage)
		return err
	})
	return p, err
}

func (c *Data) StatObject(ctx context.Context, serviceID, bucket, key string) (obj domain.Object, err error) {
	ctx, cancel := context.WithTimeout(ctx, filesBrowseTimeout)
	defer cancel()
	err = c.withObjects(ctx, serviceID, identity.PermData, func(o Objects) error {
		obj, err = o.Stat(ctx, bucket, key)
		return err
	})
	return obj, err
}

// DownloadObject streams an object to w.
func (c *Data) DownloadObject(ctx context.Context, serviceID, bucket, key string, w io.Writer) error {
	return c.withObjects(ctx, serviceID, identity.PermData, func(o Objects) error {
		r, err := o.Get(ctx, bucket, key)
		if err != nil {
			return err
		}
		defer r.Close()
		_, err = io.Copy(w, r)
		return err
	})
}

// UploadObject stores size bytes of r (-1: until its end) as key, which must
// be new unless overwrite.
//
// shortcut: check-then-write, so two uploads of one new key at once both
// pass; use If-None-Match once Garage has it.
func (c *Data) UploadObject(ctx context.Context, serviceID, bucket, key, contentType string, r io.Reader, size int64, overwrite bool) (err error) {
	defer func() { c.auditObjects(ctx, "upload", serviceID, bucket+"/"+key, err) }()
	return c.withObjects(ctx, serviceID, identity.PermDataEdit, func(o Objects) error {
		if !overwrite {
			if _, err := o.Stat(ctx, bucket, key); err == nil {
				return fmt.Errorf("%w: %s already exists", domain.ErrConflict, key)
			} else if !errors.Is(err, domain.ErrNotFound) {
				return err
			}
		}
		return o.Put(ctx, bucket, key, contentType, r, size)
	})
}

// DeleteObjects deletes objects of a bucket, stopping at the first the server
// refuses. A prefix is not an object: nothing is deleted under it.
func (c *Data) DeleteObjects(ctx context.Context, serviceID, bucket string, keys []string) (err error) {
	if len(keys) == 0 || len(keys) > ObjectsDeleteMax {
		return fmt.Errorf("%w: delete 1 to %d objects at once", ErrInvalid, ObjectsDeleteMax)
	}
	return c.withObjects(ctx, serviceID, identity.PermDataEdit, func(o Objects) error {
		for _, k := range keys {
			err := o.Delete(ctx, bucket, k)
			c.auditObjects(ctx, "delete", serviceID, bucket+"/"+k, err)
			if err != nil {
				return err
			}
		}
		return nil
	})
}

package data

import (
	"context"
	"errors"
	"net"
	"sync/atomic"

	cerrdefs "github.com/containerd/errdefs"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// objectsDialer connects to addr inside container.
type objectsDialer struct {
	c               *Data
	svc             domain.Service
	dk              domain.ContainerRuntime
	container, addr string
	// refused is set once addr took no connection.
	refused atomic.Bool
}

// dial returns a connection carried by an exec, which ends with it.
func (d *objectsDialer) dial(ctx context.Context) (net.Conn, error) {
	h, helper, err := d.c.acquireFilesHelper(ctx, d.svc, helperObjects, d.container)
	if err != nil {
		return nil, err
	}
	conn, remote := net.Pipe()
	go func() {
		// Not ctx: it is the dial's, and the connection outlives it.
		err := d.dk.Exec(d.c.bg, helper, domain.ExecOptions{Cmd: []string{"/kipitiny", "dial", d.addr}, Stdin: remote, Stdout: remote, Dialog: true})
		var refused *domain.ExecError
		if errors.As(err, &refused) {
			d.refused.Store(true)
		}
		if err != nil {
			d.c.log.Debug("objects connection", "service", d.svc.ID, "err", err)
		}
		remote.Close()
		d.c.releaseFilesHelper(h, cerrdefs.IsNotFound(err) || cerrdefs.IsConflict(err))
	}()
	return conn, nil
}

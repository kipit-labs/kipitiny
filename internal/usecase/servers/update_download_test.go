package servers

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/progress"
)

// pullDocker is a daemon whose pull reports half of the image, then waits for
// the test to say how it ends.
type pullDocker struct {
	domain.ContainerRuntime
	half chan struct{}
	end  chan error
}

func (d pullDocker) For(string) domain.ContainerRuntime { return d }
func (d pullDocker) Invalidate(string)                  {}

func (d pullDocker) PullImage(ctx context.Context, _, _, _ string, _ io.Writer) error {
	progress.ReportBytes(ctx, 500, 1000)
	close(d.half)
	return <-d.end
}

func TestUpdateReportsTheDownload(t *testing.T) {
	c := newTestCore(t, config.Config{Version: "1.0.0", SelfContainerID: "self"})
	dk := pullDocker{half: make(chan struct{}), end: make(chan error)}
	c.pool = dk
	c.update.latest = "1.1.0"

	info, err := c.ApplyUpdate(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !info.Updating {
		t.Errorf("not updating: %+v", info)
	}
	<-dk.half
	if d := c.Update().Download; d == nil || *d != (Download{Bytes: 500, TotalBytes: 1000}) {
		t.Errorf("download = %+v, want 500 of 1000", d)
	}

	dk.end <- errors.New("no space left on device")
	c.fake.ops.Wait()
	info = c.Update()
	if info.Updating || info.Download != nil || !strings.Contains(info.Error, "no space left") {
		t.Errorf("after a failed pull: %+v", info)
	}
}

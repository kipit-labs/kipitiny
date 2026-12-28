package docker

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/moby/moby/client"

	"github.com/kipit-labs/kipitiny/internal/progress"
)

// The bytes of a pull are reported once every layer's size is known, so the
// total never grows and the bar never goes back.
func TestPullImageReportsBytes(t *testing.T) {
	stream := strings.Join([]string{
		`{"status":"Pulling from kipit-labs/kipitiny","id":"0.58.0"}`,
		`{"status":"Already exists","progressDetail":{},"id":"base"}`,
		`{"status":"Pulling fs layer","progressDetail":{},"id":"small"}`,
		`{"status":"Pulling fs layer","progressDetail":{},"id":"tiny"}`,
		`{"status":"Pulling fs layer","progressDetail":{},"id":"big"}`,
		`{"status":"Downloading","progressDetail":{"current":100,"total":100},"id":"small"}`,
		`{"status":"Download complete","progressDetail":{"hidecounts":true},"id":"small"}`,
		`{"status":"Download complete","progressDetail":{"hidecounts":true},"id":"tiny"}`, // too small for a counter
		`{"status":"Downloading","progressDetail":{"current":300,"total":900},"id":"big"}`,
		`{"status":"Extracting","progressDetail":{"current":50,"total":100},"id":"small"}`,
		`{"status":"Downloading","progressDetail":{"current":600,"total":900},"id":"big"}`,
		`{"status":"Download complete","progressDetail":{"hidecounts":true},"id":"big"}`,
		`{"status":"Extracting","progressDetail":{"current":1,"units":"s"},"id":"big"}`,
		`{"status":"Pull complete","progressDetail":{"hidecounts":true},"id":"big"}`,
		`{"status":"Digest: sha256:abc"}`,
	}, "\n")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, stream)
	}))
	defer srv.Close()
	cl, err := client.New(client.WithHost("tcp://"+srv.Listener.Addr().String()), client.WithAPIVersion("1.47"))
	if err != nil {
		t.Fatal(err)
	}

	var got [][2]int64
	ctx := progress.WithBytes(context.Background(), func(done, total int64) { got = append(got, [2]int64{done, total}) })
	if err := (&Client{Client: cl}).PullImage(ctx, "ghcr.io/kipit-labs/kipitiny:0.58.0", "", "", io.Discard); err != nil {
		t.Fatal(err)
	}
	want := [][2]int64{{400, 1000}, {700, 1000}, {1000, 1000}}
	if got = slices.Compact(got); !slices.Equal(got, want) {
		t.Errorf("reported %v, want %v", got, want)
	}
}

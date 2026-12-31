package servers

import (
	"context"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
)

func TestParseLogLine(t *testing.T) {
	l := parseLogLine("web-1", "2026-09-30T18:56:55.745123456Z GET / 200")
	want := time.Date(2026, 9, 30, 18, 56, 55, 745123456, time.UTC)
	if !l.Time.Equal(want) || l.Text != "GET / 200" || l.Container != "web-1" {
		t.Errorf("got %+v", l)
	}
	if l := parseLogLine("web-1", "no timestamp here"); !l.Time.IsZero() || l.Text != "no timestamp here" {
		t.Errorf("untimestamped: got %+v", l)
	}
	if l := parseLogLine("web-1", "2026-09-30T18:56:55Z "); l.Text != "" || l.Time.IsZero() {
		t.Errorf("empty line: got %+v", l)
	}
}

func TestSortLinesMergesReplicas(t *testing.T) {
	at := func(s int) time.Time { return time.Unix(1700000000+int64(s), 0) }
	lines := []LogLine{
		{Container: "a", Time: at(1), Text: "a1"},
		{Container: "a", Time: at(3), Text: "a3"},
		{Container: "a", Time: at(3), Text: "a3bis"},
		{Container: "b", Time: at(2), Text: "b2"},
		{Container: "b", Time: at(4), Text: "b4"},
	}
	sortLines(lines)
	var got []string
	for _, l := range lines {
		got = append(got, l.Text)
	}
	want := []string{"a1", "b2", "a3", "a3bis", "b4"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}

// fakeLogs is a Docker daemon whose containers log what the test writes.
type fakeLogs struct {
	domain.ContainerRuntime
	mu         sync.Mutex
	containers map[string]domain.Container // by service ID
	lines      map[string][]string         // by container ID
	following  map[string]*io.PipeWriter
}

func (f *fakeLogs) For(string) domain.ContainerRuntime { return f }
func (f *fakeLogs) Invalidate(string)                  {}

func (f *fakeLogs) active(svc domain.Service) []domain.Container {
	f.mu.Lock()
	defer f.mu.Unlock()
	if ct, ok := f.containers[svc.ID]; ok {
		return []domain.Container{ct}
	}
	return nil
}

func (f *fakeLogs) Logs(ctx context.Context, id string, opts domain.LogOptions) (io.ReadCloser, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	past := strings.Join(f.lines[id], "")
	if !opts.Follow {
		return io.NopCloser(strings.NewReader(past)), nil
	}
	r, w := io.Pipe()
	f.following[id] = w
	context.AfterFunc(ctx, func() { w.Close() })
	return struct {
		io.Reader
		io.Closer
	}{io.MultiReader(strings.NewReader(past), r), r}, nil
}

func (f *fakeLogs) run(svc, id, state string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.containers[svc] = domain.Container{ID: id, Names: []string{"/" + id}, State: state}
}

// log writes a line at second s, to who follows the container too.
func (f *fakeLogs) log(id string, s int, text string) {
	line := fmt.Sprintf("%s %s\n", time.Unix(1700000000+int64(s), 0).UTC().Format(time.RFC3339Nano), text)
	f.mu.Lock()
	f.lines[id] = append(f.lines[id], line)
	w := f.following[id]
	f.mu.Unlock()
	if w != nil {
		_, _ = io.WriteString(w, line)
	}
}

// stop ends the container's stream, as Docker does.
func (f *fakeLogs) stop(id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.following[id].Close()
	delete(f.following, id)
}

func TestStreamProjectLogsGoesOnThroughDeploysAndRestarts(t *testing.T) {
	old := projectLogsEvery
	projectLogsEvery = 10 * time.Millisecond
	t.Cleanup(func() { projectLogsEvery = old })
	ctx, cancel := context.WithCancel(t.Context())
	c := newTestCore(t, config.Config{})
	dk := &fakeLogs{containers: map[string]domain.Container{}, lines: map[string][]string{}, following: map[string]*io.PipeWriter{}}
	c.pool, c.fake.active = dk, dk.active
	p, err := c.store.CreateProject(ctx, domain.Project{Name: "p"})
	if err != nil {
		t.Fatal(err)
	}
	name := map[string]string{} // by service ID
	id := map[string]string{}
	for _, n := range []string{"web", "api"} {
		svc, err := c.store.CreateService(ctx, domain.Service{ProjectID: p.ID, Name: n, Kind: domain.ServiceKindApp, Image: "nginx"})
		if err != nil {
			t.Fatal(err)
		}
		name[svc.ID], id[n] = n, svc.ID
	}
	dk.run(id["web"], "web-1", domain.StateRunning)
	dk.run(id["api"], "api-1", domain.StateRunning)
	dk.log("web-1", 1, "one")
	dk.log("api-1", 2, "two")
	dk.log("web-1", 3, "three")

	got, end := make(chan string, 20), make(chan error)
	go func() {
		end <- c.StreamProjectLogs(ctx, p.ID, 0, func(l LogLine) { got <- name[l.Service] + " " + l.Text })
	}()
	expect := func(want ...string) {
		t.Helper()
		for _, w := range want {
			select {
			case g := <-got:
				if g != w {
					t.Fatalf("got %q, want %q", g, w)
				}
			case <-time.After(5 * time.Second):
				t.Fatalf("no line, want %q", w)
			}
		}
	}
	expect("web one", "api two", "web three")

	// A deploy replaces the container.
	dk.log("web-2", 4, "four")
	dk.run(id["web"], "web-2", domain.StateRunning)
	expect("web four")

	// A restart keeps it: its log goes on after what was already sent.
	waitFollowed(t, dk, "api-1")
	dk.log("api-1", 5, "five")
	expect("api five")
	dk.run(id["api"], "api-1", "exited")
	dk.stop("api-1")
	dk.log("api-1", 6, "six")
	dk.run(id["api"], "api-1", domain.StateRunning)
	expect("api six")

	cancel()
	if err := <-end; err != nil {
		t.Fatal(err)
	}
	if len(got) != 0 {
		t.Errorf("unexpected line %q", <-got)
	}
}

func waitFollowed(t *testing.T, f *fakeLogs, id string) {
	t.Helper()
	for range 500 {
		f.mu.Lock()
		w := f.following[id]
		f.mu.Unlock()
		if w != nil {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("%s isn't followed", id)
}

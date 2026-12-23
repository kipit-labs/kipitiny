package deploy

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/network"
)

// routerRequests is Traefik's counter of requests per router.
const routerRequests = "traefik_router_requests_total{"

// routerRequests sums Traefik's request counters per service (lower-case
// ID), over the routers of its replicas (one per configuration hash).
func (c *Deployer) routerRequests(ctx context.Context, serverID string) (map[string]float64, error) {
	dk := c.mgr.DockerFor(serverID)
	cts, err := dk.ListContainers(ctx, map[string]string{domain.LabelComponent: network.TraefikComponent})
	if err != nil {
		return nil, err
	}
	if len(cts) != 1 || cts[0].State != domain.StateRunning {
		return nil, errors.New("traefik is not running")
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	pr, pw := io.Pipe()
	var counts map[string]float64
	done := make(chan error, 1)
	go func() {
		var err error
		counts, err = parseRouterRequests(pr)
		pr.CloseWithError(err)
		done <- err
	}()
	err = dk.Exec(ctx, cts[0].ID, domain.ExecOptions{
		Cmd:    []string{"wget", "-qO-", "http://" + network.MetricsAddr + "/metrics"},
		Stdout: pw,
	})
	pw.CloseWithError(err)
	if perr := <-done; err == nil {
		err = perr
	}
	if err != nil {
		return nil, fmt.Errorf("read traefik metrics: %w", err)
	}
	return counts, nil
}

// parseRouterRequests reads Prometheus text, keeping only the request
// counters of the routers kipitiny names (kipitiny-<id>-<hash>@docker).
func parseRouterRequests(r io.Reader) (map[string]float64, error) {
	out := map[string]float64{}
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, routerRequests) {
			continue
		}
		_, rest, ok := strings.Cut(line, `router="kipitiny-`)
		if !ok {
			continue
		}
		router, rest, ok := strings.Cut(rest, `"`)
		if !ok || !strings.HasSuffix(router, "@docker") {
			continue // the pages' routers (@http) are not the app's traffic
		}
		id, _, ok := strings.Cut(router, "-")
		if !ok {
			continue
		}
		_, value, ok := strings.Cut(rest, "} ")
		if !ok {
			continue
		}
		fields := strings.Fields(value)
		if len(fields) == 0 {
			continue
		}
		v, err := strconv.ParseFloat(fields[0], 64)
		if err != nil {
			continue
		}
		out[id] += v
	}
	return out, sc.Err()
}

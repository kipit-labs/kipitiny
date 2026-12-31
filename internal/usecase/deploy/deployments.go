package deploy

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

func (c *Deployer) ListDeployments(ctx context.Context, serviceID string) ([]domain.Deployment, error) {
	if _, err := c.store.GetService(ctx, serviceID); err != nil {
		return nil, err
	}
	return c.store.ListDeployments(ctx, serviceID, 50)
}

// RecentDeployment is a deployment with the service it is of.
type RecentDeployment struct {
	domain.Deployment
	ServiceName string             `json:"serviceName"`
	ServiceKind domain.ServiceKind `json:"serviceKind"`
	ServiceIcon string             `json:"serviceIcon,omitempty"`
	ProjectID   string             `json:"projectId"`
	ProjectName string             `json:"projectName"`
}

// RecentDeployments are the newest deployments of the projects the caller can
// see, whatever their service.
func (c *Deployer) RecentDeployments(ctx context.Context) ([]RecentDeployment, error) {
	ds, err := c.store.RecentDeployments(ctx, identity.VisibleProjects(ctx), 200)
	if err != nil {
		return nil, err
	}
	svcs, err := c.store.ListAllServices(ctx)
	if err != nil {
		return nil, err
	}
	projects, err := c.store.ListProjects(ctx)
	if err != nil {
		return nil, err
	}
	services := make(map[string]domain.Service, len(svcs))
	for _, s := range svcs {
		services[s.ID] = s
	}
	names := make(map[string]string, len(projects))
	for _, p := range projects {
		names[p.ID] = p.Name
	}
	out := make([]RecentDeployment, 0, len(ds))
	for _, d := range ds {
		s, ok := services[d.ServiceID]
		if !ok {
			continue // deleted since
		}
		out = append(out, RecentDeployment{Deployment: d, ServiceName: s.Name, ServiceKind: s.Kind, ServiceIcon: s.Icon, ProjectID: s.ProjectID, ProjectName: names[s.ProjectID]})
	}
	return out, nil
}

func (c *Deployer) GetDeployment(ctx context.Context, id string) (domain.Deployment, error) {
	return c.store.GetDeployment(ctx, id)
}

// DeploymentLog opens the deployment's log file. Missing logs yield an empty reader.
func (c *Deployer) DeploymentLog(ctx context.Context, id string) (io.ReadCloser, error) {
	dep, err := c.store.GetDeployment(ctx, id)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(c.DeployLogPath(dep.ServiceID, dep.ID))
	if errors.Is(err, os.ErrNotExist) {
		return io.NopCloser(strings.NewReader("")), nil
	}
	return f, err
}

func (c *Deployer) deployLogDir(serviceID string) string {
	return filepath.Join(c.cfg.DataDir, "deploys", serviceID)
}

func (c *Deployer) DeployLogPath(serviceID, deployID string) string {
	return filepath.Join(c.deployLogDir(serviceID), deployID+".log")
}

func (c *Deployer) createDeployLog(serviceID, deployID string) (*os.File, error) {
	if err := os.MkdirAll(c.deployLogDir(serviceID), 0o700); err != nil {
		return nil, err
	}
	return os.Create(c.DeployLogPath(serviceID, deployID))
}

func (c *Deployer) RemoveDeployLogs(serviceID string) {
	if err := os.RemoveAll(c.deployLogDir(serviceID)); err != nil {
		c.log.Warn("cannot remove deploy logs", "service", serviceID, "err", err)
	}
}

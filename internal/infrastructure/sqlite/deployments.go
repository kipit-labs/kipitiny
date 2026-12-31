package sqlite

import (
	"context"

	"github.com/uptrace/bun"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/ids"
)

func (s *Store) CreateDeployment(ctx context.Context, d domain.Deployment) (domain.Deployment, error) {
	d.ID, d.CreatedAt = ids.New(), now()
	if _, err := s.db.NewInsert().Model(&d).Exec(ctx); err != nil {
		return domain.Deployment{}, mapErr(err)
	}
	return d, nil
}

func (s *Store) GetDeployment(ctx context.Context, id string) (domain.Deployment, error) {
	var d domain.Deployment
	err := s.db.NewSelect().Model(&d).Where("id = ?", id).Scan(ctx)
	return d, mapErr(err)
}

func (s *Store) ListDeployments(ctx context.Context, serviceID string, limit int) ([]domain.Deployment, error) {
	ds := []domain.Deployment{}
	err := s.db.NewSelect().Model(&ds).Where("service_id = ?", serviceID).
		Order("created_at DESC").Limit(limit).Scan(ctx)
	return ds, mapErr(err)
}

func (s *Store) LatestDeployments(ctx context.Context) (map[string]domain.Deployment, error) {
	var ds []domain.Deployment
	// IDs are ULIDs: the highest is the newest.
	err := s.db.NewSelect().Model(&ds).ExcludeColumn("config").
		Where("id IN (SELECT MAX(id) FROM deployments GROUP BY service_id)").Scan(ctx)
	out := make(map[string]domain.Deployment, len(ds))
	for _, d := range ds {
		out[d.ServiceID] = d
	}
	return out, mapErr(err)
}

func (s *Store) RecentDeployments(ctx context.Context, projectIn []string, limit int) ([]domain.Deployment, error) {
	ds := []domain.Deployment{}
	// IDs are ULIDs: their order is the deployments'.
	q := s.db.NewSelect().Model(&ds).ExcludeColumn("config").Order("id DESC").Limit(limit)
	if projectIn != nil {
		if len(projectIn) == 0 {
			return ds, nil
		}
		q = q.Where("service_id IN (SELECT id FROM services WHERE project_id IN (?))", bun.List(projectIn))
	}
	return ds, mapErr(q.Scan(ctx))
}

func (s *Store) DeleteDeployment(ctx context.Context, id string) error {
	return deleteByID(ctx, s.db, "deployments", id)
}

func (s *Store) FinishDeployment(ctx context.Context, id string, status domain.DeploymentStatus, errMsg string) error {
	res, err := s.db.NewUpdate().Model((*domain.Deployment)(nil)).
		Set("status = ?", status).Set("error = ?", errMsg).Set("finished_at = ?", now()).
		Where("id = ?", id).Exec(ctx)
	if err != nil {
		return mapErr(err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func (s *Store) FailRunningDeployments(ctx context.Context, errMsg string) (int, error) {
	res, err := s.db.NewUpdate().Model((*domain.Deployment)(nil)).
		Set("status = ?", domain.DeploymentFailed).Set("error = ?", errMsg).Set("finished_at = ?", now()).
		Where("status = ?", domain.DeploymentRunning).Exec(ctx)
	if err != nil {
		return 0, mapErr(err)
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

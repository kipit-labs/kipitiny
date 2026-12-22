package sqlite

import (
	"context"
	"time"

	"github.com/uptrace/bun"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/ids"
)

func (s *Store) ListUptimeDays(ctx context.Context, serviceIDs []string, since time.Time) ([]domain.UptimeDay, error) {
	ds := []domain.UptimeDay{}
	if len(serviceIDs) == 0 {
		return ds, nil
	}
	err := s.db.NewSelect().Model((*domain.UptimeHour)(nil)).
		ColumnExpr("service_id, substr(hour, 1, 10) AS day, SUM(checks) AS checks, SUM(failures) AS failures").
		Where("service_id IN (?)", bun.List(serviceIDs)).
		Where("hour >= ?", since.UTC().Truncate(24*time.Hour)).
		GroupExpr("service_id, day").Scan(ctx, &ds)
	return ds, mapErr(err)
}

func (s *Store) OpenIncident(ctx context.Context, serviceID string, at time.Time) error {
	i := domain.Incident{ID: ids.New(), ServiceID: serviceID, StartedAt: at.UTC().Truncate(time.Microsecond)}
	_, err := s.db.NewInsert().Model(&i).Exec(ctx)
	return mapErr(err)
}

func (s *Store) CloseIncidents(ctx context.Context, serviceID string, at time.Time) error {
	_, err := s.db.NewUpdate().Model((*domain.Incident)(nil)).Set("ended_at = ?", at.UTC().Truncate(time.Microsecond)).
		Where("service_id = ? AND ended_at IS NULL", serviceID).Exec(ctx)
	return mapErr(err)
}

func (s *Store) ListIncidents(ctx context.Context, serviceIDs []string, since time.Time, limit int) ([]domain.Incident, error) {
	is := []domain.Incident{}
	if len(serviceIDs) == 0 {
		return is, nil
	}
	err := s.db.NewSelect().Model(&is).Where("service_id IN (?)", bun.List(serviceIDs)).
		Where("ended_at IS NULL OR ended_at >= ?", since.UTC().Truncate(time.Microsecond)).
		Order("started_at DESC").Limit(limit).Scan(ctx)
	return is, mapErr(err)
}

func (s *Store) SetIncidentMessage(ctx context.Context, id, message string) error {
	res, err := s.db.NewUpdate().Model((*domain.Incident)(nil)).Set("message = ?", message).Where("id = ?", id).Exec(ctx)
	if err != nil {
		return mapErr(err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return domain.ErrNotFound
	}
	return nil
}

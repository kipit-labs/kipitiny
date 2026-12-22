package sqlite

import (
	"context"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/ids"
)

func (s *Store) ListRecoveries(ctx context.Context) ([]domain.Recovery, error) {
	rs := []domain.Recovery{}
	err := s.db.NewSelect().Model(&rs).Order("created_at").Scan(ctx)
	return rs, mapErr(err)
}

func (s *Store) GetRecovery(ctx context.Context, serviceID string) (domain.Recovery, error) {
	var r domain.Recovery
	err := s.db.NewSelect().Model(&r).Where("service_id = ?", serviceID).Scan(ctx)
	return r, mapErr(err)
}

func (s *Store) SaveRecovery(ctx context.Context, r domain.Recovery) error {
	r.CreatedAt = now()
	_, err := s.db.NewInsert().Model(&r).On("CONFLICT (service_id) DO UPDATE").
		Set("enabled = EXCLUDED.enabled").Set("target_id = EXCLUDED.target_id").Set("days = EXCLUDED.days").Exec(ctx)
	return mapErr(err)
}

func (s *Store) SetRecoveryState(ctx context.Context, r domain.Recovery) error {
	_, err := s.db.NewUpdate().Model(&r).
		Column("chain", "system_id", "timeline", "archived_to", "until", "xid", "pending_bytes", "error", "failing_since").
		WherePK().Exec(ctx)
	return mapErr(err)
}

func (s *Store) SetRecoveryBase(ctx context.Context, serviceID string, at time.Time, errMsg string) error {
	r := domain.Recovery{ServiceID: serviceID, BaseTriedAt: &at, BaseError: errMsg}
	_, err := s.db.NewUpdate().Model(&r).Column("base_tried_at", "base_error").WherePK().Exec(ctx)
	return mapErr(err)
}

func (s *Store) DeleteRecovery(ctx context.Context, serviceID string) error {
	_, err := s.db.NewDelete().Model((*domain.Recovery)(nil)).
		Where("service_id = ?", serviceID).
		Where("enabled = 0 OR service_id NOT IN (SELECT id FROM services)").Exec(ctx)
	return mapErr(err)
}

func (s *Store) ListRecoveryFiles(ctx context.Context, serviceID string) ([]domain.RecoveryFile, error) {
	fs := []domain.RecoveryFile{}
	err := s.db.NewSelect().Model(&fs).Where("service_id = ?", serviceID).Order("chain", "at", "id").Scan(ctx)
	return fs, mapErr(err)
}

func (s *Store) CreateRecoveryFile(ctx context.Context, f domain.RecoveryFile) (domain.RecoveryFile, error) {
	f.ID = ids.New()
	_, err := s.db.NewInsert().Model(&f).Exec(ctx)
	return f, mapErr(err)
}

func (s *Store) DeleteRecoveryFile(ctx context.Context, id string) error {
	return deleteByID(ctx, s.db, "recovery_files", id)
}

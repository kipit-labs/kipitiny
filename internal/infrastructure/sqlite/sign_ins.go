package sqlite

import (
	"context"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

func (s *Store) GetSignIn(ctx context.Context, serviceID string) (domain.SignIn, error) {
	var l domain.SignIn
	err := s.db.NewSelect().Model(&l).Where("service_id = ?", serviceID).Scan(ctx)
	return l, mapErr(err)
}

func (s *Store) ListSignIns(ctx context.Context, providerID string) ([]domain.SignIn, error) {
	ls := []domain.SignIn{}
	q := s.db.NewSelect().Model(&ls).Order("created_at")
	if providerID != "" {
		q = q.Where("provider_id = ?", providerID)
	}
	return ls, mapErr(q.Scan(ctx))
}

func (s *Store) CreateSignIn(ctx context.Context, l domain.SignIn) (domain.SignIn, error) {
	l.CreatedAt = now()
	if _, err := s.db.NewInsert().Model(&l).Exec(ctx); err != nil {
		return domain.SignIn{}, mapErr(err)
	}
	return l, nil
}

func (s *Store) DeleteSignIn(ctx context.Context, serviceID string) error {
	res, err := s.db.NewDelete().TableExpr("sign_ins").Where("service_id = ?", serviceID).Exec(ctx)
	if err != nil {
		return mapErr(err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return domain.ErrNotFound
	}
	return nil
}

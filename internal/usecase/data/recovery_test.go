package data

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/kipit-labs/kipitiny/internal/config"
	"github.com/kipit-labs/kipitiny/internal/domain"
)

func TestWALSegments(t *testing.T) {
	const mb16 = 16 << 20
	got := walSegments(1, mb16, 254*mb16, 257*mb16)
	want := []string{"0000000100000000000000FE", "0000000100000000000000FF", "000000010000000100000000"}
	if !slices.Equal(got, want) {
		t.Errorf("segments = %q", got)
	}
	if got := walSegments(1, mb16, mb16, mb16); len(got) != 0 {
		t.Errorf("nothing new = %q", got)
	}
}

func TestWALState(t *testing.T) {
	s, err := parseWALState("7|1|50331648|1000000|16777216|1GB|/d|10|10|t|33554432|reserved")
	if err != nil || s.pos != 48<<20 || s.slotPos != 32<<20 || !s.hasSlot || !s.idle(9) || s.idle(8) {
		t.Fatalf("state = %+v %v", s, err)
	}
	if _, err := parseWALState("7|1|x|1|1|1GB|/d|1|1|f|-1|"); err == nil {
		t.Error("a bad number passed")
	}
	r := domain.Recovery{Chain: 1, SystemID: "7", Timeline: 1, ArchivedTo: 32 << 20}
	if why := gap(r, s); why != "" {
		t.Errorf("gap = %q", why)
	}
	for name, change := range map[string]func(*domain.Recovery, *walState){
		"no slot":       func(_ *domain.Recovery, s *walState) { s.hasSlot = false },
		"lost":          func(_ *domain.Recovery, s *walState) { s.slotStatus = slotLost },
		"other cluster": func(_ *domain.Recovery, s *walState) { s.systemID = "8" },
		"timeline":      func(_ *domain.Recovery, s *walState) { s.timeline = 2 },
		"older copy":    func(r *domain.Recovery, _ *walState) { r.ArchivedTo = 64 << 20 },
		"slot ahead":    func(r *domain.Recovery, _ *walState) { r.ArchivedTo = 16 << 20 },
	} {
		r, s := r, s
		change(&r, &s)
		if gap(r, s) == "" {
			t.Errorf("%s: no gap", name)
		}
	}
}

func TestRecoveryPlan(t *testing.T) {
	now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	ago := func(h int) time.Time { return now.Add(-time.Duration(h) * time.Hour) }
	base := func(id string, chain, lsn, h int) domain.RecoveryFile {
		return domain.RecoveryFile{ID: id, Kind: domain.RecoveryBase, Chain: chain, StartLSN: int64(lsn), At: ago(h)}
	}
	log := func(id string, chain, from, to, h int) domain.RecoveryFile {
		return domain.RecoveryFile{ID: id, Kind: domain.RecoveryLog, Chain: chain, StartLSN: int64(from), EndLSN: int64(to), At: ago(h)}
	}
	files := []domain.RecoveryFile{
		base("b1", 1, 5, 100), log("l1", 1, 0, 10, 99), log("l2", 1, 10, 20, 80),
		// A gap, then a chain with two bases.
		base("b2", 2, 105, 60), log("l3", 2, 100, 110, 59), log("l4", 2, 110, 120, 40), base("b3", 2, 125, 30), log("l5", 2, 120, 130, 29), log("l6", 2, 130, 140, 10),
	}
	until := ago(1) // idle since l6
	r := domain.Recovery{Chain: 2, Days: 30, Until: &until}
	ids := func(fs []domain.RecoveryFile) []string {
		var s []string
		for _, f := range fs {
			s = append(s, f.ID)
		}
		return s
	}

	rs := recoveryRanges(r, files)
	if len(rs) != 2 || rs[0].From != ago(100) || rs[0].Until != ago(80) || rs[1].From != ago(60) || rs[1].Until != ago(1) {
		t.Fatalf("ranges = %+v", rs)
	}
	for _, tt := range []struct {
		at     time.Time
		base   string
		logs   []string
		target time.Time
	}{
		{ago(90), "b1", []string{"l1", "l2"}, ago(90)},
		{ago(59), "b2", []string{"l3"}, ago(59)},
		{ago(35), "b2", []string{"l3", "l4", "l5"}, ago(35)},
		{ago(20), "b3", []string{"l5", "l6"}, ago(20)},
		{ago(5), "b3", []string{"l5", "l6"}, ago(10)}, // nothing was written since
	} {
		b, logs, target, err := recoveryPlan(r, files, tt.at)
		if err != nil || b.ID != tt.base || !slices.Equal(ids(logs), tt.logs) || target != tt.target {
			t.Errorf("plan(%s) = %s %q %s %v", tt.at, b.ID, ids(logs), target, err)
		}
	}
	for _, at := range []time.Time{ago(101), ago(70), now} { // before, in the gap, after
		if _, _, _, err := recoveryPlan(r, files, at); err == nil {
			t.Errorf("plan(%s) passed", at)
		}
	}

	// Two days back: chain 1 goes; b2 still recovers to the cutoff.
	r.Days = 2
	if got := ids(expiredRecovery(r, files, now, false)); !slices.Equal(got, []string{"b1", "l1", "l2"}) {
		t.Errorf("expired(2) = %q", got)
	}
	r.Days = 1
	if got := ids(expiredRecovery(r, files, now, false)); !slices.Equal(got, []string{"b1", "l1", "l2", "b2", "l3", "l4"}) {
		t.Errorf("expired(1) = %q", got)
	}
	// Archiving failed for a year: the last base and its logs stay.
	if got := ids(expiredRecovery(r, files, now.AddDate(1, 0, 0), false)); slices.Contains(got, "b3") || slices.Contains(got, "l5") || slices.Contains(got, "l6") {
		t.Errorf("expired after a year = %q", got)
	}
	r.Chain = 3
	orphan := []domain.RecoveryFile{log("x", 3, 0, 10, 1)}
	if len(expiredRecovery(r, orphan, now, true)) != 0 || len(expiredRecovery(r, orphan, now, false)) != 1 {
		t.Error("logs without a base stay only while one is being made")
	}

	r.Chain = 2
	if !baseDue(r, files, now) || baseDue(r, files, ago(10)) {
		t.Error("a base is due after a day")
	}
	if baseDue(r, files[:8], now) {
		t.Error("nothing was written since the last base")
	}
	r.BaseError, r.BaseTriedAt = "boom", new(now.Add(-time.Minute))
	if baseDue(r, files, now) {
		t.Error("retried right away")
	}
}

// A deleted service's files go from the storage, then its recovery; the
// storage can't be deleted from under them.
func TestRecoveryServiceDeleted(t *testing.T) {
	ctx := context.Background()
	c := newTestData(t, config.Config{DataDir: t.TempDir()}, nil)
	target, err := c.store.CreateBackupTarget(ctx, domain.BackupTarget{Name: "x", Kind: domain.BackupTargetLocal})
	if err != nil {
		t.Fatal(err)
	}
	st, err := c.openStorage(target)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.SaveRecovery(ctx, domain.Recovery{ServiceID: "gone", Enabled: true, TargetID: target.ID, Days: 7}); err != nil {
		t.Fatal(err)
	}
	const key = "recovery/gone/a.wal.tar.gz"
	if err := st.Put(ctx, key, strings.NewReader("wal")); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.CreateRecoveryFile(ctx, domain.RecoveryFile{ServiceID: "gone", TargetID: target.ID, Kind: domain.RecoveryLog, Chain: 1, ObjectKey: key, At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if err := c.DeleteBackupTarget(ctx, target.ID); !errors.Is(err, domain.ErrConflict) {
		t.Errorf("deleted a storage in use: %v", err)
	}

	// Not while a recovery reads them.
	c.recoveryUse.RLock()
	c.recoveryRound()
	c.recoveryUse.RUnlock()
	if fs, _ := c.store.ListRecoveryFiles(ctx, "gone"); len(fs) != 1 {
		t.Fatal("deleted files being read")
	}
	c.recoveryRound()
	if _, err := c.store.GetRecovery(ctx, "gone"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("recovery kept: %v", err)
	}
	if _, err := os.Stat(filepath.Join(c.cfg.DataDir, "backups", key)); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("file kept: %v", err)
	}
	if err := c.DeleteBackupTarget(ctx, target.ID); err != nil {
		t.Error(err)
	}
}

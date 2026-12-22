package app

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/data"
	"github.com/kipit-labs/kipitiny/internal/usecase/deploy"
)

// recoveryDB is a real PostgreSQL with point-in-time recovery on and its
// first base backup stored.
type recoveryDB struct {
	t   *testing.T
	c   *App
	ctx context.Context
	svc domain.Service
	// exec runs a shell command in the database's container.
	exec func(string) string
}

func newRecoveryDB(t *testing.T, image string) recoveryDB {
	c, ctx, projectID := dumpTestCore(t)
	svc, exec := startTestDB(ctx, t, c, projectID, deploy.ServiceInput{Name: "db", Kind: domain.ServiceKindPostgres, Image: image})
	d := recoveryDB{t, c, ctx, svc, exec}
	d.sql("CREATE TABLE notes (id int PRIMARY KEY); INSERT INTO notes VALUES (1)")
	if err := c.StartRecovery(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Shutdown(context.Background()) })
	if _, err := c.SetRecovery(ctx, svc.ID, data.RecoveryInput{Enabled: true, TargetID: domain.LocalTargetID, Days: 7}); err != nil {
		t.Fatal(err)
	}
	d.wait("the first base backup", func(v data.RecoveryView) bool { return len(v.Ranges) == 1 })
	return d
}

func (d recoveryDB) sql(q string) string {
	d.t.Helper()
	return d.exec(fmt.Sprintf(`psql -U %s -d %s -v ON_ERROR_STOP=1 -tAqc "%s"`, d.svc.Env[data.PGUser], d.svc.Env[data.PGDatabase], q))
}

func (d recoveryDB) wait(what string, ok func(data.RecoveryView) bool) data.RecoveryView {
	d.t.Helper()
	deadline := time.Now().Add(3 * time.Minute)
	for {
		v, err := d.c.Recovery(d.ctx, d.svc.ID)
		if err != nil {
			d.t.Fatal(err)
		}
		if ok(v) {
			return v
		}
		if time.Now().After(deadline) {
			d.t.Fatalf("%s: still %+v", what, v)
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func (d recoveryDB) now() time.Time {
	d.t.Helper()
	at, err := time.Parse(time.RFC3339Nano, d.sql(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')`))
	if err != nil {
		d.t.Fatal(err)
	}
	return at
}

func (d recoveryDB) recover(at time.Time) domain.Backup {
	d.t.Helper()
	b, err := d.c.RecoverBackup(d.ctx, d.svc.ID, at, "")
	if err != nil {
		d.t.Fatal(err)
	}
	b = waitBackup(d.t, d.c, b.ID, func(b domain.Backup) bool { return b.Status != domain.OpRunning })
	if b.Status != domain.OpSucceeded || b.AsOf == nil || !b.AsOf.Equal(at) || !b.Encrypted {
		d.t.Fatalf("backup as of %s = %+v", at, b)
	}
	return b
}

func (d recoveryDB) restore(b domain.Backup) {
	d.t.Helper()
	r, err := d.c.RestoreBackup(d.ctx, b.ID, "", d.svc.Name)
	if err != nil {
		d.t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Minute)
	for {
		rs, err := d.c.ListRestores(d.ctx, d.svc.ID)
		if err != nil {
			d.t.Fatal(err)
		}
		if rs[0].ID == r.ID && rs[0].Status != domain.OpRunning {
			if rs[0].Status != domain.OpSucceeded {
				d.t.Fatalf("restore = %+v", rs[0])
			}
			return
		}
		if time.Now().After(deadline) {
			d.t.Fatal("restore did not finish")
		}
		time.Sleep(200 * time.Millisecond)
	}
}

const (
	recoveryNotes = "SELECT string_agg(id::text, ',' ORDER BY id) FROM notes"
	recoverySlot  = "SELECT count(*) FROM pg_replication_slots"
)

// TestRecoveryDocker recovers a dropped table to the moment before, on each
// supported major, beside ordinary backups and restores.
//
//	KIPITINY_TEST_DOCKER=1 go test ./internal/usecase/app/ -run RecoveryDocker
func TestRecoveryDocker(t *testing.T) {
	for _, image := range []string{"postgres:15-alpine", "postgres:16-alpine", "postgres:17", "postgres:18-alpine"} {
		t.Run(image, func(t *testing.T) {
			d := newRecoveryDB(t, image)
			d.sql("INSERT INTO notes VALUES (2)")
			before := d.now()
			d.sql("INSERT INTO notes VALUES (3)")
			ordinary, err := d.c.BackupService(d.ctx, d.svc.ID, "", "")
			if err != nil {
				t.Fatal(err)
			}
			ordinary = waitBackup(t, d.c, ordinary.ID, func(b domain.Backup) bool { return b.Status != domain.OpRunning })
			d.sql("DROP TABLE notes")
			dropped := d.now()

			// Later than any stored WAL: it is stored first.
			b := d.recover(before)
			// The live database is untouched until someone restores.
			if got := d.sql("SELECT to_regclass('notes') IS NULL"); got != "t" {
				t.Fatalf("the live database changed: %q", got)
			}
			if _, err := d.c.VerifyBackup(d.ctx, b.ID); err != nil {
				t.Fatal(err)
			}
			v := waitBackup(t, d.c, b.ID, func(b domain.Backup) bool { return b.VerifyStatus != domain.OpRunning })
			if v.VerifyStatus != domain.OpSucceeded || v.VerifyDetails.Tables != 1 || v.VerifyDetails.Rows != 2 {
				t.Fatalf("verification = %+v", v.Verification)
			}
			d.restore(b)
			if got := d.sql(recoveryNotes); got != "1,2" {
				t.Fatalf("restored to the moment before = %q", got)
			}

			// An ordinary backup made meanwhile restores as ever, and
			// recovery goes on across both restores.
			d.restore(ordinary)
			if got := d.sql(recoveryNotes); got != "1,2,3" {
				t.Fatalf("ordinary restore = %q", got)
			}
			d.sql("INSERT INTO notes VALUES (4)")
			after := d.now()
			d.sql("DELETE FROM notes")
			d.restore(d.recover(after))
			if got := d.sql(recoveryNotes); got != "1,2,3,4" {
				t.Fatalf("restored after a restore = %q", got)
			}
			// Between the drop and the first restore, the table is gone.
			gone := d.recover(dropped)
			if _, err := d.c.VerifyBackup(d.ctx, gone.ID); err != nil {
				t.Fatal(err)
			}
			v = waitBackup(t, d.c, gone.ID, func(b domain.Backup) bool { return b.VerifyStatus != domain.OpRunning })
			if v.VerifyStatus != domain.OpSucceeded || v.VerifyDetails.Tables != 0 {
				t.Fatalf("after the drop = %+v", v.Verification)
			}

			for _, at := range []time.Time{before.Add(-24 * time.Hour), time.Now().Add(time.Hour)} {
				if _, err := d.c.RecoverBackup(d.ctx, d.svc.ID, at, ""); err == nil {
					t.Errorf("recovered to %s", at)
				}
			}

			// Off: PostgreSQL holds nothing back, the storage is emptied, the
			// backups made stay.
			if _, err := d.c.SetRecovery(d.ctx, d.svc.ID, data.RecoveryInput{}); err != nil {
				t.Fatal(err)
			}
			d.wait("off", func(v data.RecoveryView) bool { return !v.TurningOff && v.SizeBytes == 0 })
			if got := d.sql(recoverySlot) + " " + d.sql("SHOW max_slot_wal_keep_size"); got != "0 -1" {
				t.Errorf("left on the server: %q", got)
			}
			if _, err := d.c.GetBackup(d.ctx, b.ID); err != nil {
				t.Error(err)
			}
		})
	}
}

// TestRecoveryDockerGap fails the storage while the database writes more than
// PostgreSQL may hold back: the disk stays bounded, the failure shows, and
// recovery starts over with the earlier moments still there.
func TestRecoveryDockerGap(t *testing.T) {
	d := newRecoveryDB(t, "postgres:18-alpine")
	d.sql("INSERT INTO notes VALUES (2)")
	early := d.now()
	d.sql("INSERT INTO notes VALUES (3)")
	d.recover(early) // stores it

	// Written faster than it can be stored: the failure shows first…
	dir := filepath.Join(d.c.cfg.DataDir, "backups", "recovery", d.svc.ID)
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	write := func() {
		for range 4 {
			d.sql("INSERT INTO big SELECT repeat(md5(random()::text), 30) FROM generate_series(1, 30000)")
		}
	}
	d.sql("CREATE TABLE big (x text)")
	write()
	v := d.wait("the failure", func(v data.RecoveryView) bool { return v.Error != "" })
	if v.FailingSince == nil || v.PendingBytes < 64<<20 {
		t.Errorf("failing = %+v", v)
	}
	// …then PostgreSQL gives up on the slot rather than on the disk.
	d.sql("ALTER SYSTEM SET max_slot_wal_keep_size = '64MB'")
	d.sql("SELECT pg_reload_conf()")
	write()
	d.sql("CHECKPOINT")
	if got := d.sql("SELECT wal_status FROM pg_replication_slots"); got != "lost" {
		t.Fatalf("slot = %q", got)
	}

	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	v = d.wait("another chain", func(v data.RecoveryView) bool { return len(v.Ranges) == 2 && v.Error == "" })
	if !v.Ranges[0].Until.Before(v.Ranges[1].From) {
		t.Errorf("ranges = %+v", v.Ranges)
	}
	hole := v.Ranges[0].Until.Add(v.Ranges[1].From.Sub(v.Ranges[0].Until) / 2)
	if _, err := d.c.RecoverBackup(d.ctx, d.svc.ID, hole, ""); err == nil || !strings.Contains(err.Error(), "can't be recovered") {
		t.Errorf("recovered into the gap: %v", err)
	}
	d.restore(d.recover(early))
	if got := d.sql(recoveryNotes); got != "1,2" {
		t.Errorf("before the gap = %q", got)
	}
}

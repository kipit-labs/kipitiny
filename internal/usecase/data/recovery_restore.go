package data

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

const (
	// In the image's data volume, removed with the container.
	recoveryDir = "/var/lib/postgresql/data/recovery"
	// recoverySpare is the free disk a recovery leaves the server, on top of
	// what it unpacks.
	recoverySpare = 2 << 30
)

// RecoverBackup makes a backup of a PostgreSQL database as it was at a past
// moment, in the background. It restores like any other backup.
func (c *Data) RecoverBackup(ctx context.Context, serviceID string, at time.Time, database string) (domain.Backup, error) {
	svc, err := c.recoverable(ctx, serviceID)
	if err != nil {
		return domain.Backup{}, err
	}
	r, err := c.store.GetRecovery(ctx, serviceID)
	if errors.Is(err, domain.ErrNotFound) || err == nil && !r.Enabled {
		return domain.Backup{}, fmt.Errorf("%w: point-in-time recovery is off for %s", ErrInvalid, svc.Name)
	}
	if err != nil {
		return domain.Backup{}, err
	}
	at = at.UTC().Truncate(time.Microsecond)
	files, err := c.store.ListRecoveryFiles(ctx, serviceID)
	if err != nil {
		return domain.Backup{}, err
	}
	if _, _, _, err := recoveryPlan(r, files, at); err != nil {
		// Later than what is stored, but past: the rest is stored first.
		rs := recoveryRanges(r, files)
		if len(rs) == 0 || rs[len(rs)-1].chain != r.Chain || !at.After(rs[len(rs)-1].Until) || at.After(time.Now()) {
			return domain.Backup{}, err
		}
	}
	project, err := c.store.GetProject(ctx, svc.ProjectID)
	if err != nil {
		return domain.Backup{}, err
	}
	target, err := c.store.GetBackupTarget(ctx, r.TargetID)
	if err != nil {
		return domain.Backup{}, err
	}
	st, err := c.openStorage(target)
	if err != nil {
		return domain.Backup{}, err
	}
	if database == "" {
		database = svc.Env[PGDatabase]
	}
	b, err := c.store.CreateBackup(ctx, domain.Backup{
		Kind:        domain.BackupKindPostgres,
		Image:       svc.Image,
		ServiceID:   svc.ID,
		ProjectID:   project.ID,
		ServiceName: svc.Name,
		ServiceKind: svc.Kind,
		ServiceIcon: IconHint(svc),
		ProjectName: project.Name,
		TargetID:    target.ID,
		Database:    database,
		AsOf:        &at,
		ObjectKey:   objectKey(fmt.Sprintf("%s/%s/", project.Name, svc.Name), time.Now().UTC(), ".dump", target),
		Status:      domain.OpRunning,
	})
	if err != nil {
		return domain.Backup{}, err
	}
	if err := c.mgr.GoBackground(func() { c.runBackup(svc, "", st, target, b) }); err != nil {
		b.Status, b.Error = domain.OpFailed, err.Error()
		_ = c.store.FinishBackup(ctx, b)
		return domain.Backup{}, err
	}
	return b, nil
}

// dumpAsOf recovers svc's cluster to b.AsOf in a throwaway server and dumps
// b.Database from there.
func (c *Data) dumpAsOf(ctx context.Context, svc domain.Service, st Storage, target domain.BackupTarget, b *domain.Backup) error {
	c.steps.Set(backupKey(b.ID), BackupRecover)
	// The files must stay while they are read.
	c.recoveryUse.RLock()
	defer c.recoveryUse.RUnlock()
	base, logs, at, err := c.recoveryFilesFor(ctx, svc, *b.AsOf)
	if err != nil {
		return err
	}
	// Like restore tests, one at a time.
	select {
	case c.verifySem <- struct{}{}:
		defer func() { <-c.verifySem }()
	case <-ctx.Done():
		return ctx.Err()
	}
	dk := c.mgr.DockerFor(svc.ServerID)
	id, err := dk.Run(ctx, domain.ContainerSpec{
		Name:       "kipitiny-recover-" + strings.ToLower(b.ID),
		Image:      svc.Image,
		Entrypoint: []string{"sleep"},
		Cmd:        []string{"infinity"},
		Labels:     map[string]string{domain.LabelManaged: "true", domain.LabelComponent: verifyComponent},
		// The image's own check wants the server its entrypoint starts.
		Healthcheck: &domain.HealthConfig{Test: []string{"NONE"}},
		NetworkMode: "none",
		Memory:      verifyMemoryMB << 20,
		ShmSize:     128 << 20,
		Log:         true,
	})
	if err != nil {
		return fmt.Errorf("throwaway server: %w", err)
	}
	defer c.removeScratch(ctx, dk, id)
	if err := c.unpackRecovery(ctx, dk, id, base, logs); err != nil {
		return err
	}
	if err := c.replay(ctx, svc, dk, id, at); err != nil {
		return err
	}
	if b.Database, err = c.pgDatabaseOf(ctx, svc, id, b.Database); err != nil {
		return err
	}
	return c.dump(ctx, svc, id, st, target, b)
}

// recoveryFilesFor is what recovering to at takes, storing the WAL up to now
// first when at is after the last log.
func (c *Data) recoveryFilesFor(ctx context.Context, svc domain.Service, at time.Time) (domain.RecoveryFile, []domain.RecoveryFile, time.Time, error) {
	c.recoveryMu.Lock()
	defer c.recoveryMu.Unlock()
	fail := func(err error) (domain.RecoveryFile, []domain.RecoveryFile, time.Time, error) {
		return domain.RecoveryFile{}, nil, at, err
	}
	r, err := c.store.GetRecovery(ctx, svc.ID)
	if err != nil {
		return fail(err)
	}
	if r.Until == nil || at.After(*r.Until) {
		ct, err := c.runningNow(ctx, svc)
		if err != nil {
			return fail(err)
		}
		if ct != "" {
			if err := c.storeWAL(ctx, svc, ct, &r, true); err != nil {
				return fail(err)
			}
			if err := c.store.SetRecoveryState(ctx, r); err != nil {
				return fail(err)
			}
		}
	}
	files, err := c.store.ListRecoveryFiles(ctx, svc.ID)
	if err != nil {
		return fail(err)
	}
	base, logs, target, err := recoveryPlan(r, files, at)
	return base, logs, target, err
}

// unpackRecovery puts the base's files and the logs in the container.
func (c *Data) unpackRecovery(ctx context.Context, dk domain.ContainerRuntime, id string, base domain.RecoveryFile, logs []domain.RecoveryFile) error {
	need := base.DataBytes + recoverySpare
	for _, l := range logs {
		need += l.SizeBytes
	}
	var out strings.Builder
	if err := dk.Exec(ctx, id, domain.ExecOptions{User: "0", Stdout: &out, Cmd: []string{"sh", "-ec",
		`mkdir -p "$0/data" "$0/logs" "$0/wal"; df -Pk "$0" | awk 'NR==2 {print $4}'`, recoveryDir}}); err != nil {
		return fmt.Errorf("throwaway server: %w", err)
	}
	free, err := strconv.ParseInt(strings.TrimSpace(out.String()), 10, 64)
	if err != nil {
		return fmt.Errorf("free disk: %w", err)
	}
	if free *= 1024; free < need {
		return fmt.Errorf("not enough disk on the server: recovering takes about %s, %s are free", humanSize(need), humanSize(free))
	}
	if err := c.feedRecovery(ctx, dk, id, base, []string{"tar", "-xzf", "-", "-C", recoveryDir + "/data"}); err != nil {
		return fmt.Errorf("unpack the base backup: %w", err)
	}
	for i, l := range logs {
		// Kept compressed: replay unpacks each when it gets there. in/<file>
		// tells which log holds a WAL file.
		script := `cat > "$0/logs/$1"; tar -tzf "$0/logs/$1" | while read -r f; do echo "$1" > "$0/logs/$f.in"; done`
		if err := c.feedRecovery(ctx, dk, id, l, []string{"sh", "-ec", script, recoveryDir, fmt.Sprintf("%06d", i)}); err != nil {
			return fmt.Errorf("unpack WAL: %w", err)
		}
	}
	return nil
}

func (c *Data) feedRecovery(ctx context.Context, dk domain.ContainerRuntime, id string, f domain.RecoveryFile, cmd []string) error {
	target, err := c.store.GetBackupTarget(ctx, f.TargetID)
	if err != nil {
		return err
	}
	st, err := c.openStorage(target)
	if err != nil {
		return err
	}
	rc, err := st.Get(ctx, f.ObjectKey)
	if err != nil {
		return err
	}
	defer rc.Close()
	return c.fromStorage(rc, target, domain.Backup{SHA256: f.SHA256, Encrypted: f.Encrypted}, func(r io.Reader) error {
		return dk.Exec(ctx, id, domain.ExecOptions{User: "0", Cmd: cmd, Stdin: r})
	})
}

// recoveryConf overrides the cluster's own settings: nothing it was tuned
// for, connected to or archived to applies to a throwaway copy.
func recoveryConf(at time.Time) string {
	return strings.Join([]string{
		"",
		"restore_command = 'cd " + recoveryDir + "/wal && { [ -f %f ] || tar -xzf \"../logs/$(cat ../logs/%f.in)\"; } && mv %f " + recoveryDir + "/data/%p'",
		"recovery_target = ''",
		"recovery_target_name = ''",
		"recovery_target_xid = ''",
		"recovery_target_lsn = ''",
		"recovery_target_time = '" + at.UTC().Format("2006-01-02 15:04:05.999999") + "+00'",
		"recovery_target_inclusive = on",
		"recovery_target_action = 'promote'",
		"recovery_target_timeline = 'latest'",
		"recovery_end_command = ''",
		"archive_cleanup_command = ''",
		"archive_mode = off",
		"primary_conninfo = ''",
		"synchronous_standby_names = ''",
		// Off, the primary's max_connections and such don't have to match.
		"hot_standby = off",
		"hba_file = '" + recoveryDir + "/hba.conf'",
		"listen_addresses = ''",
		"ssl = off",
		"logging_collector = off",
		"log_destination = 'stderr'",
		"shared_buffers = '128MB'",
		"huge_pages = off",
		"fsync = off",
		"",
	}, "\n")
}

// replay starts PostgreSQL on the unpacked files and waits until it reached
// at. PostgreSQL itself refuses to start when the WAL ends before.
func (c *Data) replay(ctx context.Context, svc domain.Service, dk domain.ContainerRuntime, id string, at time.Time) error {
	prepare := `cd "$0"; cat >> data/postgresql.auto.conf; echo "local all all trust" > hba.conf
rm -rf data/pg_replslot/* data/standby.signal data/postmaster.pid; touch data/recovery.signal
chown -R postgres "$0"; chmod 700 data`
	if err := dk.Exec(ctx, id, domain.ExecOptions{User: "0", Cmd: []string{"sh", "-ec", prepare, recoveryDir}, Stdin: strings.NewReader(recoveryConf(at))}); err != nil {
		return fmt.Errorf("prepare the recovery: %w", err)
	}
	ctl := func(args string) error {
		return dk.Exec(ctx, id, domain.ExecOptions{User: "postgres", Cmd: []string{"sh", "-c", "pg_ctl -D " + recoveryDir + "/data " + args + " >/dev/null"}})
	}
	failed := func(err error) error {
		var log strings.Builder
		_ = dk.Exec(ctx, id, domain.ExecOptions{User: "0", Cmd: []string{"tail", "-n", "15", recoveryDir + "/log"}, Stdout: &log})
		return fmt.Errorf("recovery failed: %w: %s", err, strings.TrimSpace(log.String()))
	}
	if err := ctl("-W -l " + recoveryDir + "/log start"); err != nil {
		return failed(err)
	}
	for {
		lines, err := c.pgLines(ctx, svc, id, "SELECT pg_is_in_recovery()")
		if err == nil && lines[0] == "f" {
			return nil
		}
		select {
		case <-time.After(time.Second):
		case <-ctx.Done():
			return ctx.Err()
		}
		if err := ctl("status"); err != nil {
			return failed(errors.New("PostgreSQL stopped"))
		}
	}
}

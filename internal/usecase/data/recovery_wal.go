package data

import (
	"context"
	"errors"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/ids"
)

const (
	recoverySlot = "kipitiny_pitr"
	// walLimit is the most WAL PostgreSQL holds back for the slot.
	walLimit      = "1GB"
	walLimitBytes = 1 << 30

	slotLost = "lost"
)

// walState is where a server's WAL stands. Positions are bytes since the
// start of the log, times the server's clock.
type walState struct {
	systemID   string
	timeline   int
	pos        int64
	now        time.Time
	segment    int64 // size of a WAL file
	limit      string
	dir        string
	xmin, xmax int64
	hasSlot    bool
	slotPos    int64 // -1 once PostgreSQL dropped WAL it held
	slotStatus string
}

// idle reports that no transaction ended since xid, the last one stored.
func (s walState) idle(xid int64) bool { return s.xmin == s.xmax && s.xmax == xid+1 }

const walStateQuery = `SELECT (pg_control_system()).system_identifier, (pg_control_checkpoint()).timeline_id,
 pg_current_wal_lsn() - '0/0', (extract(epoch from clock_timestamp()) * 1000000)::bigint,
 pg_size_bytes(current_setting('wal_segment_size')), current_setting('max_slot_wal_keep_size'), current_setting('data_directory'),
 pg_snapshot_xmin(s)::text, pg_snapshot_xmax(s)::text,
 r.slot_name IS NOT NULL, coalesce(r.restart_lsn - '0/0', -1), coalesce(r.wal_status, '')
 FROM pg_current_snapshot() s LEFT JOIN pg_replication_slots r ON r.slot_name = '` + recoverySlot + `'`

func parseWALState(line string) (walState, error) {
	f := strings.Split(line, "|")
	if len(f) != 12 {
		return walState{}, fmt.Errorf("unexpected WAL state %q", line)
	}
	s := walState{systemID: f[0], limit: f[5], dir: f[6], hasSlot: f[9] == "t", slotStatus: f[11]}
	var errs []error
	num := func(v string) int64 {
		n, err := strconv.ParseInt(v, 10, 64)
		errs = append(errs, err)
		return n
	}
	s.timeline, s.pos, s.now, s.segment = int(num(f[1])), num(f[2]), time.UnixMicro(num(f[3])).UTC(), num(f[4])
	s.xmin, s.xmax, s.slotPos = num(f[7]), num(f[8]), num(f[10])
	return s, errors.Join(errs...)
}

// walSegments names the WAL files of timeline from the one holding from to
// the one ending at to.
func walSegments(timeline int, size, from, to int64) []string {
	var names []string
	perLog := (int64(1) << 32) / size
	for n := from / size; n*size < to; n++ {
		names = append(names, fmt.Sprintf("%08X%08X%08X", timeline, n/perLog, n%perLog))
	}
	return names
}

// pgLines runs each query in its own transaction and returns the lines they
// print, columns separated by |.
func (c *Data) pgLines(ctx context.Context, svc domain.Service, ct string, queries ...string) ([]string, error) {
	cmd := []string{"psql", "-U", svc.Env[PGUser], "-d", svc.Env[PGDatabase], "-X", "-v", "ON_ERROR_STOP=1", "-tAq"}
	for _, q := range queries {
		cmd = append(cmd, "-c", q)
	}
	var out strings.Builder
	if err := c.mgr.DockerFor(svc.ServerID).Exec(ctx, ct, domain.ExecOptions{Cmd: cmd, Stdout: &out}); err != nil {
		return nil, fmt.Errorf("psql: %w", err)
	}
	return strings.Split(strings.TrimSpace(out.String()), "\n"), nil
}

func (c *Data) walState(ctx context.Context, svc domain.Service, ct string) (walState, error) {
	lines, err := c.pgLines(ctx, svc, ct, walStateQuery)
	if err != nil {
		return walState{}, err
	}
	return parseWALState(lines[0])
}

// storeWAL stores what was written since r.ArchivedTo, when it's time or
// force asks for it, and moves r along. It starts another chain when WAL is
// missing.
func (c *Data) storeWAL(ctx context.Context, svc domain.Service, ct string, r *domain.Recovery, force bool) error {
	ctx, cancel := context.WithTimeout(ctx, logTimeout)
	defer cancel()
	s, err := c.walState(ctx, svc, ct)
	if err != nil {
		return err
	}
	// Before anything else: without a limit, a slot can fill the disk.
	if s.limit == "-1" {
		if err := c.limitWAL(ctx, svc, ct); err != nil {
			return err
		}
	}
	if why := gap(*r, s); why != "" {
		if err := c.startChain(ctx, svc, ct, r, s, why); err != nil {
			return err
		}
	}
	r.PendingBytes = max(s.pos-r.ArchivedTo, 0)

	files, err := c.store.ListRecoveryFiles(ctx, svc.ID)
	if err != nil {
		return err
	}
	bases, logs := chainFiles(files, r.Chain)
	var last time.Time
	if len(logs) > 0 {
		last = logs[len(logs)-1].At
	}
	// A base is only usable once the WAL written while it was made is stored.
	open := len(bases) > 0 && bases[len(bases)-1].At.After(last)
	if !open && r.XID != 0 && s.idle(r.XID) {
		r.Until = &s.now
		return nil
	}
	if !force && !open && r.PendingBytes < logBytes && s.now.Sub(last) < logEvery {
		return nil
	}
	return c.storeLog(ctx, svc, ct, r, s)
}

// gap tells why r's chain can't go on from s, "" when it can.
func gap(r domain.Recovery, s walState) string {
	switch {
	case r.Chain == 0:
		return "turned on"
	case !s.hasSlot:
		return "its replication slot is gone"
	case s.slotStatus == slotLost || s.slotPos < 0:
		return "PostgreSQL dropped WAL that wasn't stored yet, over its limit of " + walLimit
	case s.systemID != r.SystemID || s.timeline != r.Timeline || s.pos < r.ArchivedTo:
		return "the database was replaced"
	case s.slotPos-s.slotPos%s.segment > r.ArchivedTo: // the slot points inside a file
		return "something else moved its replication slot"
	}
	return ""
}

// limitWAL bounds what a slot holds back. A finite limit already set is left
// alone; one given on the command line can't be changed, so it is checked.
func (c *Data) limitWAL(ctx context.Context, svc domain.Service, ct string) error {
	if _, err := c.pgLines(ctx, svc, ct, "ALTER SYSTEM SET max_slot_wal_keep_size = '"+walLimit+"'", "SELECT pg_reload_conf()"); err != nil {
		return err
	}
	for range 20 { // the reload is asynchronous
		lines, err := c.pgLines(ctx, svc, ct, "SHOW max_slot_wal_keep_size")
		if err != nil {
			return err
		}
		if lines[0] != "-1" {
			return nil
		}
		select {
		case <-time.After(250 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	// Keeping a slot there would risk the disk.
	return errors.Join(errors.New("PostgreSQL ignores the limit on the WAL it keeps (max_slot_wal_keep_size)"), c.dropSlot(ctx, svc, ct))
}

func (c *Data) startChain(ctx context.Context, svc domain.Service, ct string, r *domain.Recovery, s walState, why string) error {
	lines, err := c.pgLines(ctx, svc, ct,
		"SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = '"+recoverySlot+"'",
		"SELECT lsn - '0/0' FROM pg_create_physical_replication_slot('"+recoverySlot+"', true)")
	if err != nil {
		return fmt.Errorf("create the replication slot: %w", err)
	}
	pos, err := strconv.ParseInt(lines[len(lines)-1], 10, 64)
	if err != nil {
		return fmt.Errorf("create the replication slot: %w", err)
	}
	if r.Chain > 0 {
		c.log.Warn("point-in-time recovery has a gap", "service", svc.Name, "why", why)
		c.notifyRecovery(svc, "Point-in-time recovery has a gap for ",
			"It can't recover to moments from now until the next base backup ends: "+why+". Earlier moments still can be.", "")
	}
	r.Chain++
	r.SystemID, r.Timeline, r.ArchivedTo, r.Until, r.XID = s.systemID, s.timeline, pos-pos%s.segment, nil, 0
	// Saved now: a file must never land in a chain the row doesn't know.
	return c.store.SetRecoveryState(ctx, *r)
}

// storeLog closes the current WAL file and stores every one since
// r.ArchivedTo as one object.
func (c *Data) storeLog(ctx context.Context, svc domain.Service, ct string, r *domain.Recovery, s walState) error {
	// The clock is read before a transaction of ours: recovery stops at the
	// first one after its target, so there must be one.
	lines, err := c.pgLines(ctx, svc, ct,
		"SELECT (extract(epoch from clock_timestamp()) * 1000000)::bigint",
		"SELECT pg_snapshot_xmin(s)::text, pg_snapshot_xmax(s)::text, pg_current_xact_id()::text FROM pg_current_snapshot() s",
		"SELECT pg_switch_wal() - '0/0'")
	if err != nil {
		return err
	}
	if len(lines) != 3 {
		return fmt.Errorf("close the WAL file: unexpected output %q", lines)
	}
	at, err1 := strconv.ParseInt(lines[0], 10, 64)
	pos, err2 := strconv.ParseInt(lines[2], 10, 64)
	if err := errors.Join(err1, err2); err != nil {
		return fmt.Errorf("close the WAL file: %w", err)
	}
	// pos is just past the last record: the file holding pos-1 is complete.
	end := ((pos-1)/s.segment + 1) * s.segment
	if end <= r.ArchivedTo {
		return fmt.Errorf("close the WAL file: ended at %d, already stored up to %d", end, r.ArchivedTo)
	}
	target, err := c.store.GetBackupTarget(ctx, r.TargetID)
	if err != nil {
		return err
	}
	f := domain.RecoveryFile{Kind: domain.RecoveryLog, StartLSN: r.ArchivedTo, EndLSN: end, At: time.UnixMicro(at).UTC()}
	names := walSegments(s.timeline, s.segment, r.ArchivedTo, end)
	f, st, err := c.uploadRecovery(ctx, svc, target, r.Chain, f, ".wal.tar.gz", func(w io.Writer) error {
		return c.mgr.DockerFor(svc.ServerID).Exec(ctx, ct, domain.ExecOptions{
			Cmd: append([]string{"tar", "-C", path.Join(s.dir, "pg_wal"), "-czf", "-"}, names...), Stdout: w,
		})
	})
	if err != nil {
		return fmt.Errorf("store WAL: %w", err)
	}
	// PostgreSQL may have reused the files while they were read.
	after, err := c.walState(ctx, svc, ct)
	if err == nil {
		if why := gap(*r, after); why != "" {
			err = errors.New(why)
		}
	}
	if err == nil {
		_, err = c.store.CreateRecoveryFile(ctx, f)
	}
	if err != nil {
		_ = st.Delete(context.WithoutCancel(ctx), f.ObjectKey)
		return fmt.Errorf("store WAL: %w", err)
	}
	r.ArchivedTo, r.Until, r.PendingBytes, r.XID = end, &f.At, 0, 0
	if x := strings.Split(lines[1], "|"); len(x) == 3 && x[0] == x[1] && x[1] == x[2] {
		r.XID, _ = strconv.ParseInt(x[2], 10, 64)
	}
	// Before the slot moves: PostgreSQL may drop what it passed.
	if err := c.store.SetRecoveryState(ctx, *r); err != nil {
		return err
	}
	_, err = c.pgLines(ctx, svc, ct, fmt.Sprintf("SELECT pg_replication_slot_advance('%s', '0/0'::pg_lsn + %d)", recoverySlot, pos))
	return err
}

// uploadRecovery stores what produce writes as f, not yet recorded.
func (c *Data) uploadRecovery(ctx context.Context, svc domain.Service, target domain.BackupTarget, chain int, f domain.RecoveryFile, ext string, produce func(io.Writer) error) (domain.RecoveryFile, Storage, error) {
	st, err := c.openStorage(target)
	if err != nil {
		return f, nil, err
	}
	b := domain.Backup{ID: ids.New(), ObjectKey: objectKey("recovery/"+svc.ID+"/", time.Now().UTC(), ext, target)}
	defer c.steps.Done(backupKey(b.ID))
	if err := c.upload(ctx, st, target, &b, produce); err != nil {
		_ = st.Delete(context.WithoutCancel(ctx), b.ObjectKey)
		return f, nil, err
	}
	f.ServiceID, f.TargetID, f.Chain = svc.ID, target.ID, chain
	f.ObjectKey, f.SizeBytes, f.SHA256, f.Encrypted = b.ObjectKey, b.SizeBytes, b.SHA256, b.Encrypted
	return f, st, nil
}

// startBase makes a base backup in the background, one at a time.
func (c *Data) startBase(svc domain.Service, ct string, r domain.Recovery) {
	if !c.baseOf.CompareAndSwap("", svc.ID) {
		return
	}
	err := c.mgr.GoBackground(func() {
		defer c.baseOf.Store("")
		ctx, cancel := context.WithTimeout(c.bg, backupTimeout)
		defer cancel()
		msg := ""
		err := c.storeBase(ctx, svc, ct, r)
		if c.bg.Err() != nil {
			return // the manager stops: another one starts with it
		}
		if err != nil {
			msg = err.Error()
			c.log.Warn("base backup failed", "service", svc.Name, "err", err)
			c.notifyRecovery(svc, "Base backup failed for ", msg+". Point-in-time recovery tries again every 15 minutes.", "recovery-base/"+svc.ID)
		}
		if err := c.store.SetRecoveryBase(context.WithoutCancel(ctx), svc.ID, time.Now().UTC(), msg); err != nil {
			c.log.Error("cannot record base backup", "err", err)
		}
		c.kickRecovery() // it needs the WAL written meanwhile
	})
	if err != nil {
		c.baseOf.Store("")
	}
}

func (c *Data) storeBase(ctx context.Context, svc domain.Service, ct string, r domain.Recovery) error {
	s, err := c.walState(ctx, svc, ct)
	if err != nil {
		return err
	}
	size, err := c.pgLines(ctx, svc, ct, "SELECT sum(pg_database_size(oid))::bigint FROM pg_database")
	if err != nil {
		return err
	}
	target, err := c.store.GetBackupTarget(ctx, r.TargetID)
	if err != nil {
		return err
	}
	f := domain.RecoveryFile{Kind: domain.RecoveryBase, StartLSN: s.pos, EndLSN: s.pos}
	if f.DataBytes, err = strconv.ParseInt(size[0], 10, 64); err != nil {
		return err
	}
	f, st, err := c.uploadRecovery(ctx, svc, target, r.Chain, f, ".base.tar.gz", func(w io.Writer) error {
		return c.mgr.DockerFor(svc.ServerID).Exec(ctx, ct, domain.ExecOptions{
			// The logs hold the WAL it needs.
			Cmd: []string{"pg_basebackup", "-U", svc.Env[PGUser], "-w", "-D", "-", "-Ft", "-z", "-X", "none", "--checkpoint=fast"}, Stdout: w,
		})
	})
	if err != nil {
		return err
	}
	err = func() error {
		end, err := c.walState(ctx, svc, ct)
		if err != nil {
			return err
		}
		f.At = end.now
		// Turned off or a gap meanwhile: it belongs to nothing.
		now, err := c.store.GetRecovery(ctx, svc.ID)
		if err != nil {
			return err
		}
		if !now.Enabled || now.Chain != r.Chain || gap(now, end) != "" {
			return errors.New("the WAL written since it started has a gap")
		}
		_, err = c.store.CreateRecoveryFile(ctx, f)
		return err
	}()
	if err != nil {
		_ = st.Delete(context.WithoutCancel(ctx), f.ObjectKey)
	}
	return err
}

// dropSlot lets PostgreSQL reuse all its WAL again, and gives back the limit
// if it is ours.
func (c *Data) dropSlot(ctx context.Context, svc domain.Service, ct string) error {
	lines, err := c.pgLines(ctx, svc, ct,
		"SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = '"+recoverySlot+"'",
		"SHOW max_slot_wal_keep_size")
	if err != nil {
		return err
	}
	if lines[len(lines)-1] == walLimit {
		_, err = c.pgLines(ctx, svc, ct, "ALTER SYSTEM RESET max_slot_wal_keep_size", "SELECT pg_reload_conf()")
	}
	return err
}

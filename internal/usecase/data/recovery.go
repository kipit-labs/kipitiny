package data

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/domain/notify"
)

// Point-in-time recovery of a PostgreSQL service: a base backup a day and
// the write-ahead log (WAL) since, on a backup target. PostgreSQL holds the
// WAL back in a replication slot until the manager has stored it, up to
// walLimit: past it PostgreSQL drops the oldest, so archiving that fails
// never fills the disk. That is a gap, after which another chain starts.
//
// A recovery never touches the live database: a throwaway server replays to
// the moment asked and is dumped as an ordinary backup, restored like any.

const (
	minRecoveryMajor = 15
	maxRecoveryDays  = 30

	recoveryTick = time.Minute
	// logEvery is the most a crash of the server can lose; logBytes stores
	// sooner under heavy writes, well before walLimit.
	logEvery = 5 * time.Minute
	logBytes = 64 << 20
	// logTimeout keeps a stuck storage from holding up the other databases.
	logTimeout = 10 * time.Minute

	baseEvery      = 24 * time.Hour
	baseRetryEvery = 15 * time.Minute

	// A deploy or a restart makes a round fail: only tell people past this.
	recoveryNotifyAfter = 10 * time.Minute
)

type RecoveryInput struct {
	Enabled  bool   `json:"enabled"`
	TargetID string `json:"targetId"`
	// Days is how far back the database can be recovered.
	Days int `json:"days"`
}

type RecoveryRange struct {
	From  time.Time `json:"from"`
	Until time.Time `json:"until"`

	chain int
}

type RecoveryView struct {
	RecoveryInput
	// Supported is false for PostgreSQL older than 15.
	Supported bool `json:"supported"`
	// TurningOff: its files are being deleted.
	TurningOff bool `json:"turningOff,omitempty"`
	// Ranges are when it can be recovered to, oldest first; there are several
	// after a gap in the WAL.
	Ranges    []RecoveryRange `json:"ranges"`
	SizeBytes int64           `json:"sizeBytes"`
	// PendingBytes is the WAL kept on the server's disk until it is stored,
	// LimitBytes the most PostgreSQL keeps.
	PendingBytes int64      `json:"pendingBytes"`
	LimitBytes   int64      `json:"limitBytes"`
	BaseRunning  bool       `json:"baseRunning,omitempty"`
	Error        string     `json:"error,omitempty"`
	FailingSince *time.Time `json:"failingSince,omitempty"`
}

func (c *Data) recoverable(ctx context.Context, serviceID string) (domain.Service, error) {
	svc, err := c.store.GetService(ctx, serviceID)
	if err == nil && svc.Kind != domain.ServiceKindPostgres {
		err = fmt.Errorf("%w: only PostgreSQL services have point-in-time recovery", ErrInvalid)
	}
	return svc, err
}

// Recovery is where a service's point-in-time recovery stands.
func (c *Data) Recovery(ctx context.Context, serviceID string) (RecoveryView, error) {
	svc, err := c.recoverable(ctx, serviceID)
	if err != nil {
		return RecoveryView{}, err
	}
	v := RecoveryView{Supported: postgresMajor(svc.Image) >= minRecoveryMajor, Ranges: []RecoveryRange{}, LimitBytes: walLimitBytes}
	r, err := c.store.GetRecovery(ctx, serviceID)
	if errors.Is(err, domain.ErrNotFound) {
		return v, nil
	}
	if err != nil {
		return v, err
	}
	files, err := c.store.ListRecoveryFiles(ctx, serviceID)
	if err != nil {
		return v, err
	}
	v.RecoveryInput = RecoveryInput{Enabled: r.Enabled, TargetID: r.TargetID, Days: r.Days}
	v.TurningOff = !r.Enabled
	v.PendingBytes, v.Error, v.FailingSince = r.PendingBytes, r.Error, r.FailingSince
	if v.Error == "" && r.BaseError != "" {
		v.Error, v.FailingSince = "base backup: "+r.BaseError, r.BaseTriedAt
	}
	v.BaseRunning = c.baseOf.Load() == serviceID
	if r.Enabled {
		v.Ranges = recoveryRanges(r, files)
	}
	for _, f := range files {
		v.SizeBytes += f.SizeBytes
	}
	return v, nil
}

// SetRecovery turns point-in-time recovery on, changes it, or turns it off,
// which deletes what it stored.
func (c *Data) SetRecovery(ctx context.Context, serviceID string, in RecoveryInput) (RecoveryView, error) {
	svc, err := c.recoverable(ctx, serviceID)
	if err != nil {
		return RecoveryView{}, err
	}
	r := domain.Recovery{ServiceID: serviceID, Enabled: in.Enabled, TargetID: in.TargetID, Days: in.Days}
	if in.Enabled {
		if major := postgresMajor(svc.Image); major < minRecoveryMajor {
			return RecoveryView{}, fmt.Errorf("%w: point-in-time recovery needs PostgreSQL %d or later, %s runs %d", ErrInvalid, minRecoveryMajor, svc.Name, major)
		}
		if in.Days < 1 || in.Days > maxRecoveryDays {
			return RecoveryView{}, fmt.Errorf("%w: keep between 1 and %d days", ErrInvalid, maxRecoveryDays)
		}
		if _, err := c.store.GetBackupTarget(ctx, in.TargetID); errors.Is(err, domain.ErrNotFound) {
			return RecoveryView{}, fmt.Errorf("%w: unknown backup target", ErrInvalid)
		} else if err != nil {
			return RecoveryView{}, err
		}
	} else {
		old, err := c.store.GetRecovery(ctx, serviceID)
		if errors.Is(err, domain.ErrNotFound) {
			return c.Recovery(ctx, serviceID)
		}
		if err != nil {
			return RecoveryView{}, err
		}
		r.TargetID, r.Days = old.TargetID, old.Days
	}
	if err := c.store.SaveRecovery(ctx, r); err != nil {
		return RecoveryView{}, err
	}
	c.kickRecovery()
	return c.Recovery(ctx, serviceID)
}

// kickRecovery starts a round now.
func (c *Data) kickRecovery() {
	select {
	case c.recoveryKick <- struct{}{}:
	default: // one is due already
	}
}

// StartRecovery stores WAL and base backups until the manager stops.
func (c *Data) StartRecovery() error {
	return c.mgr.GoLoop(func() {
		tick := time.NewTicker(recoveryTick)
		defer tick.Stop()
		for {
			c.recoveryRound()
			select {
			case <-c.bg.Done():
				return
			case <-c.recoveryKick:
			case <-tick.C:
			}
		}
	})
}

func (c *Data) recoveryRound() {
	rs, err := c.store.ListRecoveries(c.bg)
	if err != nil {
		c.log.Error("point-in-time recovery", "err", err)
		return
	}
	for _, r := range rs {
		if c.bg.Err() != nil {
			return
		}
		c.recoveryService(r.ServiceID)
	}
}

// recoveryService does one service's round: store new WAL, start the base
// backup that is due, delete what is too old.
func (c *Data) recoveryService(serviceID string) {
	c.recoveryMu.Lock()
	defer c.recoveryMu.Unlock()
	ctx := c.bg
	log := c.log.With("service", serviceID)
	r, err := c.store.GetRecovery(ctx, serviceID)
	if err != nil {
		log.Error("point-in-time recovery", "err", err)
		return
	}
	svc, err := c.store.GetService(ctx, r.ServiceID)
	if err != nil && !errors.Is(err, domain.ErrNotFound) {
		log.Error("point-in-time recovery", "err", err)
		return
	}
	if err != nil || !r.Enabled {
		if err := c.endRecovery(ctx, r, svc); err != nil {
			c.recoveryFailed(svc, &r, fmt.Errorf("turn off: %w", err))
			_ = c.store.SetRecoveryState(ctx, r)
		}
		return
	}
	ct, err := c.runningNow(ctx, svc)
	if err == nil && ct == "" {
		return // stopped or asleep: it writes nothing
	}
	if err == nil {
		err = c.storeWAL(ctx, svc, ct, &r, false)
	}
	if ctx.Err() != nil {
		return // the manager stops: not a failure
	}
	c.recoveryFailed(svc, &r, err)
	if err := c.store.SetRecoveryState(ctx, r); err != nil {
		log.Error("point-in-time recovery", "err", err)
		return
	}
	files, err := c.store.ListRecoveryFiles(ctx, r.ServiceID)
	if err != nil {
		log.Error("point-in-time recovery", "err", err)
		return
	}
	if r.Error == "" && baseDue(r, files, time.Now()) {
		c.startBase(svc, ct, r)
	}
	if err := c.deleteRecoveryFiles(ctx, expiredRecovery(r, files, time.Now(), c.baseOf.Load() == r.ServiceID)); err != nil && !errors.Is(err, errRecoveryRead) {
		log.Warn("point-in-time recovery: cannot delete old files", "err", err)
	}
}

// recoveryFailed records err (nil: it works) on r, and tells people once it
// lasts.
func (c *Data) recoveryFailed(svc domain.Service, r *domain.Recovery, err error) {
	if err == nil {
		r.Error, r.FailingSince = "", nil
		return
	}
	now := time.Now()
	if r.FailingSince == nil {
		r.FailingSince = &now
	}
	if r.Error != err.Error() {
		c.log.Warn("point-in-time recovery failing", "service", r.ServiceID, "err", err)
	}
	r.Error = err.Error()
	if now.Sub(*r.FailingSince) >= recoveryNotifyAfter {
		c.notifyRecovery(svc, "Point-in-time recovery is failing for ", fmt.Sprintf("Since %s: %s. %s of WAL waits on the server's disk; past %s PostgreSQL drops the oldest and recovery has a gap.",
			r.FailingSince.UTC().Format("2006-01-02 15:04 UTC"), r.Error, humanSize(r.PendingBytes), humanSize(walLimitBytes)), "recovery/"+r.ServiceID)
	}
}

// notifyRecovery sends a failed backup's event: to whoever gets those,
// it is one.
func (c *Data) notifyRecovery(svc domain.Service, title, message, key string) {
	if svc.ID == "" {
		return // deleted
	}
	name := svc.Name
	if p, err := c.store.GetProject(c.bg, svc.ProjectID); err == nil {
		name = p.Name + "/" + name
	}
	c.mgr.Notify(notify.Event{Type: domain.EventBackupFailed, Level: notify.Error, Title: title + name, Message: message}, "/services/"+svc.ID, key)
}

// runningNow is svc's running container, "" when there is none. Unlike
// runningContainer, it leaves a sleeping service asleep.
func (c *Data) runningNow(ctx context.Context, svc domain.Service) (string, error) {
	cts, err := c.mgr.ServiceContainers(ctx, svc)
	if err != nil {
		return "", err
	}
	for _, ct := range cts {
		if ct.State == domain.StateRunning {
			return ct.ID, nil
		}
	}
	return "", nil
}

// endRecovery deletes everything a recovery left, then the recovery. A
// stopped database keeps its slot, bounded by walLimit, so the recovery
// waits for it to run again.
func (c *Data) endRecovery(ctx context.Context, r domain.Recovery, svc domain.Service) error {
	dropped := svc.ID == ""
	if !dropped {
		ct, err := c.runningNow(ctx, svc)
		if err != nil {
			return err
		}
		if ct != "" {
			if err := c.dropSlot(ctx, svc, ct); err != nil {
				return err
			}
			dropped = true
		}
	}
	files, err := c.store.ListRecoveryFiles(ctx, r.ServiceID)
	if err != nil {
		return err
	}
	if err := c.deleteRecoveryFiles(ctx, files); errors.Is(err, errRecoveryRead) {
		return nil // next round
	} else if err != nil || !dropped {
		return err
	}
	return c.store.DeleteRecovery(ctx, r.ServiceID)
}

// errRecoveryRead: a recovery is reading the files; they go at a later round.
var errRecoveryRead = errors.New("a recovery is reading the files")

func (c *Data) deleteRecoveryFiles(ctx context.Context, files []domain.RecoveryFile) error {
	if len(files) == 0 {
		return nil
	}
	if !c.recoveryUse.TryLock() {
		return errRecoveryRead
	}
	defer c.recoveryUse.Unlock()
	for _, f := range files {
		st, err := c.storageFor(ctx, f.TargetID)
		if err != nil {
			return err
		}
		if err := st.Delete(ctx, f.ObjectKey); err != nil {
			return fmt.Errorf("delete %s: %w", f.ObjectKey, err)
		}
		if err := c.store.DeleteRecoveryFile(ctx, f.ID); err != nil {
			return err
		}
	}
	return nil
}

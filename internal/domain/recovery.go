package domain

import (
	"context"
	"time"
)

// RecoveryRepository keeps PostgreSQL services' point-in-time recovery.
type RecoveryRepository interface {
	ListRecoveries(ctx context.Context) ([]Recovery, error)
	GetRecovery(ctx context.Context, serviceID string) (Recovery, error)
	// SaveRecovery creates or changes the settings only: Enabled, TargetID
	// and Days.
	SaveRecovery(ctx context.Context, r Recovery) error
	// SetRecoveryState saves where archiving stands.
	SetRecoveryState(ctx context.Context, r Recovery) error
	// SetRecoveryBase records the outcome of a base backup.
	SetRecoveryBase(ctx context.Context, serviceID string, at time.Time, errMsg string) error
	// DeleteRecovery deletes it, unless it was turned on again meanwhile.
	DeleteRecovery(ctx context.Context, serviceID string) error
	// ListRecoveryFiles lists a service's files, oldest first.
	ListRecoveryFiles(ctx context.Context, serviceID string) ([]RecoveryFile, error)
	CreateRecoveryFile(ctx context.Context, f RecoveryFile) (RecoveryFile, error)
	DeleteRecoveryFile(ctx context.Context, id string) error
}

// Recovery is a PostgreSQL service's point-in-time recovery: base backups
// and the write-ahead log (WAL) since, stored on a target.
type Recovery struct {
	ServiceID string `bun:"service_id,pk"`
	// Enabled false is being turned off: the files are deleted, then it is.
	Enabled   bool      `bun:"enabled"`
	TargetID  string    `bun:"target_id"`
	Days      int       `bun:"days"`
	CreatedAt time.Time `bun:"created_at"`

	// Chain numbers uninterrupted runs of WAL. A gap starts another one,
	// with its own base backup.
	Chain int `bun:"chain"`
	// SystemID and Timeline identify the cluster the chain belongs to.
	SystemID string `bun:"system_id"`
	Timeline int    `bun:"timeline"`
	// ArchivedTo is the WAL position up to which everything is stored.
	ArchivedTo int64 `bun:"archived_to"`
	// Until is the latest moment the database can be recovered to.
	Until *time.Time `bun:"until"`
	// XID is the last archived transaction, 0 when another was still open:
	// while it stays the last one, there is nothing to archive.
	XID int64 `bun:"xid"`
	// PendingBytes is the WAL PostgreSQL holds back for us.
	PendingBytes int64      `bun:"pending_bytes"`
	Error        string     `bun:"error"`
	FailingSince *time.Time `bun:"failing_since"`

	BaseTriedAt *time.Time `bun:"base_tried_at"`
	BaseError   string     `bun:"base_error"`
}

type RecoveryFileKind string

const (
	RecoveryBase RecoveryFileKind = "base"
	RecoveryLog  RecoveryFileKind = "log"
)

// RecoveryFile is a stored base backup, or a tar of consecutive WAL segments.
type RecoveryFile struct {
	ID        string           `bun:"id,pk"`
	ServiceID string           `bun:"service_id"`
	TargetID  string           `bun:"target_id"`
	Kind      RecoveryFileKind `bun:"kind"`
	Chain     int              `bun:"chain"`
	ObjectKey string           `bun:"object_key"`
	SizeBytes int64            `bun:"size_bytes"`
	SHA256    string           `bun:"sha256"`
	Encrypted bool             `bun:"encrypted"`
	// StartLSN is where the WAL a base needs, or a log holds, begins; EndLSN
	// where a log ends.
	StartLSN int64 `bun:"start_lsn"`
	EndLSN   int64 `bun:"end_lsn"`
	// At is, on the database's clock, when a base ended (the earliest moment
	// it recovers to) or the latest moment a log reaches.
	At time.Time `bun:"at"`
	// DataBytes is a base's size once unpacked.
	DataBytes int64 `bun:"data_bytes"`
}

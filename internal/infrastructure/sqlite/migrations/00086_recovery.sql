-- +goose Up
-- PostgreSQL point-in-time recovery. No cascade from services: the stored files are deleted before the rows.
CREATE TABLE recoveries (
    service_id    TEXT PRIMARY KEY,
    enabled       INTEGER NOT NULL,
    target_id     TEXT NOT NULL REFERENCES backup_targets (id),
    days          INTEGER NOT NULL,
    created_at    TEXT NOT NULL,
    chain         INTEGER NOT NULL DEFAULT 0,
    system_id     TEXT NOT NULL DEFAULT '',
    timeline      INTEGER NOT NULL DEFAULT 0,
    archived_to   INTEGER NOT NULL DEFAULT 0,
    until         TEXT,
    xid           INTEGER NOT NULL DEFAULT 0,
    pending_bytes INTEGER NOT NULL DEFAULT 0,
    error         TEXT NOT NULL DEFAULT '',
    failing_since TEXT,
    base_tried_at TEXT,
    base_error    TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE recovery_files (
    id         TEXT PRIMARY KEY,
    service_id TEXT NOT NULL,
    target_id  TEXT NOT NULL REFERENCES backup_targets (id),
    kind       TEXT NOT NULL,
    chain      INTEGER NOT NULL,
    object_key TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256     TEXT NOT NULL,
    encrypted  INTEGER NOT NULL,
    start_lsn  INTEGER NOT NULL,
    end_lsn    INTEGER NOT NULL,
    at         TEXT NOT NULL,
    data_bytes INTEGER NOT NULL
) STRICT;
CREATE INDEX recovery_files_service ON recovery_files (service_id, at);
-- The moment a backup made from recovery files shows, instead of when it was made.
ALTER TABLE backups ADD COLUMN as_of TEXT;

-- +goose Down
ALTER TABLE backups DROP COLUMN as_of;
DROP TABLE recovery_files;
DROP TABLE recoveries;

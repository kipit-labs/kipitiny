-- +goose Up
-- When an uptime check was down, for the status page; message is what an admin tells visitors about it.
CREATE TABLE status_incidents (
    id         TEXT PRIMARY KEY,
    service_id TEXT NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ended_at   TEXT,
    message    TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX status_incidents_service ON status_incidents (service_id, started_at);

-- +goose Down
DROP TABLE status_incidents;

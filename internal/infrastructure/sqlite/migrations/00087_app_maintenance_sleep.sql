-- +goose Up
-- An app's own maintenance mode (inherit, on, off), and what a project's sleep mode stops (all, apps).
ALTER TABLE services ADD COLUMN maintenance_mode TEXT NOT NULL DEFAULT 'inherit';
ALTER TABLE projects ADD COLUMN sleep_scope TEXT NOT NULL DEFAULT 'all';

-- +goose Down
ALTER TABLE projects DROP COLUMN sleep_scope;
ALTER TABLE services DROP COLUMN maintenance_mode;

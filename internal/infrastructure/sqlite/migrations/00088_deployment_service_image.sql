-- +goose Up
-- The image the service was set to when deployed: a rollback runs another one. '' for the deployments before it was kept.
ALTER TABLE deployments ADD COLUMN service_image TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE deployments DROP COLUMN service_image;

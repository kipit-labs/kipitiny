-- +goose Up
-- Who Cloudflare Access lets in to an app's domain, as JSON; {} is off.
ALTER TABLE services ADD COLUMN access TEXT NOT NULL DEFAULT '{}';

-- +goose Down
ALTER TABLE services DROP COLUMN access;

-- +goose Up
-- The env entry making the provider an app's only way in, as NAME=value, '' when the app has none.
ALTER TABLE sign_ins ADD COLUMN only_env TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE sign_ins DROP COLUMN only_env;

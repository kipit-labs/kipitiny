-- +goose Up
-- The AI agent a token was made for, whose logo it shows. '' for one made for anything else.
ALTER TABLE api_tokens ADD COLUMN agent TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE api_tokens DROP COLUMN agent;

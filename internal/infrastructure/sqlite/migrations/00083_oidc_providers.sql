-- +goose Up
-- Sign-in providers entered by hand: any OpenID Connect issuer, whose clients people make there themselves.
CREATE TABLE sign_in_providers (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE,
    issuer     TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;

-- provider_id is now a service or one of these, so it loses its foreign key; the trigger keeps what that did.
CREATE TABLE sign_ins_new (
    service_id    TEXT PRIMARY KEY REFERENCES services (id) ON DELETE CASCADE,
    provider_id   TEXT NOT NULL,
    client_id     TEXT NOT NULL,
    profile       TEXT NOT NULL CHECK (profile IN ('kipit', 'oidc')),
    issuer_env    TEXT NOT NULL,
    client_id_env TEXT NOT NULL,
    secret_env    TEXT NOT NULL,
    created_by    TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    only_env      TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO sign_ins_new (service_id, provider_id, client_id, profile, issuer_env, client_id_env, secret_env, created_by, created_at, only_env)
SELECT service_id, provider_id, client_id, profile, issuer_env, client_id_env, secret_env, created_by, created_at, only_env FROM sign_ins;
DROP TABLE sign_ins;
ALTER TABLE sign_ins_new RENAME TO sign_ins;
CREATE INDEX sign_ins_provider ON sign_ins (provider_id);
-- +goose StatementBegin
CREATE TRIGGER sign_ins_provider_deleted AFTER DELETE ON services
BEGIN
    DELETE FROM sign_ins WHERE provider_id = OLD.id;
END;
-- +goose StatementEnd

-- +goose Down
DROP TRIGGER sign_ins_provider_deleted;
CREATE TABLE sign_ins_old (
    service_id    TEXT PRIMARY KEY REFERENCES services (id) ON DELETE CASCADE,
    provider_id   TEXT NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    client_id     TEXT NOT NULL,
    profile       TEXT NOT NULL CHECK (profile IN ('kipit', 'oidc')),
    issuer_env    TEXT NOT NULL,
    client_id_env TEXT NOT NULL,
    secret_env    TEXT NOT NULL,
    created_by    TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    only_env      TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO sign_ins_old (service_id, provider_id, client_id, profile, issuer_env, client_id_env, secret_env, created_by, created_at, only_env)
SELECT service_id, provider_id, client_id, profile, issuer_env, client_id_env, secret_env, created_by, created_at, only_env FROM sign_ins
WHERE provider_id IN (SELECT id FROM services);
DROP TABLE sign_ins;
ALTER TABLE sign_ins_old RENAME TO sign_ins;
CREATE INDEX sign_ins_provider ON sign_ins (provider_id);
DROP TABLE sign_in_providers;

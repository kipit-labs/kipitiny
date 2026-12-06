-- +goose Up
-- Apps signing in with a sign-in provider the manager runs (kipitid): the client made there and the app's env entries
-- the link set. Deleting either service drops the link; the manager deletes the client first.
CREATE TABLE sign_ins (
    service_id    TEXT PRIMARY KEY REFERENCES services (id) ON DELETE CASCADE,
    provider_id   TEXT NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    client_id     TEXT NOT NULL,
    profile       TEXT NOT NULL CHECK (profile IN ('kipit', 'oidc')),
    issuer_env    TEXT NOT NULL,
    client_id_env TEXT NOT NULL,
    secret_env    TEXT NOT NULL,
    created_by    TEXT NOT NULL,
    created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX sign_ins_provider ON sign_ins (provider_id);

-- +goose Down
DROP TABLE sign_ins;

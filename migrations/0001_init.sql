-- Users. `id` is the WebAuthn user handle (base64url of 32 random bytes).
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  INTEGER NOT NULL
);

-- Passkeys. `status` = 'enabled' | 'disabled' (disabled = replaced during a refresh; cannot sign in).
CREATE TABLE passkeys (
  id            TEXT PRIMARY KEY,           -- credential ID (base64url)
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key    BLOB NOT NULL,              -- COSE public key
  alg           INTEGER NOT NULL,           -- COSE algorithm identifier
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT NOT NULL DEFAULT '[]', -- JSON array
  aaguid        TEXT NOT NULL,
  backed_up     INTEGER NOT NULL,           -- BE flag: 0 device-bound, 1 synced
  status        TEXT NOT NULL DEFAULT 'enabled',
  replaced_by   TEXT,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER
);
CREATE INDEX passkeys_user ON passkeys(user_id);
CREATE INDEX passkeys_created ON passkeys(created_at);

-- Cached passkey provider metadata (passkey-authenticator-aaguids/combined_aaguid.json).
CREATE TABLE aaguids (
  aaguid      TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  icon_light  TEXT,
  icon_dark   TEXT
);

CREATE TABLE meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- In-flight WebAuthn ceremonies (challenge + context), referenced by a short-lived cookie.
CREATE TABLE ceremonies (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,                -- register | auth | refresh | test | postcreate
  challenge   TEXT,
  user_id     TEXT,
  payload     TEXT NOT NULL DEFAULT '{}',
  expires_at  INTEGER NOT NULL
);

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

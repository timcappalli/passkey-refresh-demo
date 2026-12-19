-- A refresh now deletes the old passkey instead of disabling it, and records the replacement here.
CREATE TABLE audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event          TEXT NOT NULL,             -- passkey_replaced
  credential_id  TEXT,                      -- the passkey the event is about (the old one, for passkey_replaced)
  detail         TEXT NOT NULL DEFAULT '{}', -- JSON, e.g. { "replacedBy": "<new credential ID>" }
  created_at     INTEGER NOT NULL
);
CREATE INDEX audit_log_credential ON audit_log(credential_id);
CREATE INDEX audit_log_user ON audit_log(user_id);

-- Carry over existing replacements, then drop the disabled passkeys and the columns that tracked them.
INSERT INTO audit_log (user_id, event, credential_id, detail, created_at)
  SELECT user_id, 'passkey_replaced', id, json_object('replacedBy', replaced_by), created_at
  FROM passkeys WHERE status = 'disabled';
DELETE FROM passkeys WHERE status = 'disabled';
ALTER TABLE passkeys DROP COLUMN replaced_by;
ALTER TABLE passkeys DROP COLUMN status;

CREATE TABLE IF NOT EXISTS pilot_slots (
  id INTEGER PRIMARY KEY CHECK (id IN (1, 2)),
  invite_hash TEXT NOT NULL UNIQUE CHECK (length(invite_hash) = 64),
  owner TEXT UNIQUE,
  last_claim INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))
);

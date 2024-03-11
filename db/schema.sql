CREATE TABLE IF NOT EXISTS accounts (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, label TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('MEMBER','CASH')), owner_id TEXT,
 UNIQUE(id,group_id)
);
CREATE TABLE IF NOT EXISTS journals (
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, memo TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','POSTED')),
 actor_id TEXT NOT NULL, reversed_of TEXT UNIQUE REFERENCES journals(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(id,group_id),
 CHECK(reversed_of IS NULL OR reversed_of<>id)
);
CREATE TABLE IF NOT EXISTS legs (
 id TEXT PRIMARY KEY, journal_id TEXT NOT NULL, account_id TEXT NOT NULL,
 group_id TEXT NOT NULL, delta_rwf BIGINT NOT NULL CHECK(delta_rwf<>0 AND abs(delta_rwf)<=9000000000000),
 FOREIGN KEY(journal_id,group_id) REFERENCES journals(id,group_id),
 FOREIGN KEY(account_id,group_id) REFERENCES accounts(id,group_id)

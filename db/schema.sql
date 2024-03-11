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
);
CREATE INDEX IF NOT EXISTS legs_by_account ON legs(account_id);
CREATE INDEX IF NOT EXISTS legs_by_journal ON legs(journal_id);
CREATE OR REPLACE FUNCTION immutable_journal() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR OLD.state='POSTED' THEN RAISE EXCEPTION 'POSTED_JOURNAL_IMMUTABLE'; END IF;
 IF NEW.id<>OLD.id OR NEW.group_id<>OLD.group_id OR NEW.actor_id<>OLD.actor_id OR NEW.memo<>OLD.memo OR NEW.reversed_of IS DISTINCT FROM OLD.reversed_of OR NEW.created_at<>OLD.created_at THEN RAISE EXCEPTION 'JOURNAL_HEADER_IMMUTABLE';END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS journal_lock ON journals;
CREATE TRIGGER journal_lock BEFORE UPDATE OR DELETE ON journals FOR EACH ROW EXECUTE FUNCTION immutable_journal();
CREATE OR REPLACE FUNCTION guard_leg() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE s TEXT;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'JOURNAL_LEG_IMMUTABLE';END IF;
 SELECT state INTO s FROM journals WHERE id=NEW.journal_id FOR UPDATE;
 IF s<>'DRAFT' THEN RAISE EXCEPTION 'POSTED_JOURNAL_IMMUTABLE';END IF;

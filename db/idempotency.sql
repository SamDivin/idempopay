CREATE TABLE IF NOT EXISTS payment_requests(
 actor_id TEXT NOT NULL,key TEXT NOT NULL,digest TEXT NOT NULL,
 status INTEGER CHECK(status IN(201,409)),content_type TEXT,response_text TEXT,completed_at TIMESTAMPTZ,
 PRIMARY KEY(actor_id,key)
);
CREATE TABLE IF NOT EXISTS payments(
 id TEXT PRIMARY KEY,journal_id TEXT UNIQUE NOT NULL REFERENCES journals(id),actor_id TEXT NOT NULL,
 source TEXT NOT NULL REFERENCES accounts(id),destination TEXT NOT NULL REFERENCES accounts(id),
 amount_rwf BIGINT NOT NULL CHECK(amount_rwf>0),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),CHECK(source<>destination)
);
CREATE OR REPLACE FUNCTION frozen_payment() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'PAYMENT_IMMUTABLE';END $$;

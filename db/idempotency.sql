CREATE TABLE IF NOT EXISTS payment_requests(
 actor_id TEXT NOT NULL,key TEXT NOT NULL,digest TEXT NOT NULL,
 status INTEGER CHECK(status IN(201,409)),content_type TEXT,response_text TEXT,completed_at TIMESTAMPTZ,
 PRIMARY KEY(actor_id,key)
);

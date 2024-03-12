# IdempoPay: invariants and trust boundaries

- An actual **NestJS interceptor** wraps payment requests. `Idempotency-Key` is a UUID scoped to the authenticated payer; method, versioned route and canonical validated payload are SHA-256 bound. Valid but mismatched reuse returns **HTTP 422**.
- Redis SET NX PX leases coordinate in-flight requests, with owner-checked Lua renewal and release. Waiters read the winner's committed result; the wait budget is bounded and asks clients to retry the same key on timeout.
- A unique PostgreSQL `(actor_id,key)` claim is the durable correctness authority. Claim, balanced wallet journal, payment record, audit event and exact final response bytes commit in one serializable transaction. Redis response-cache loss or overlapping leases cannot authorize a second payment.
- Final status, Content-Type and **exact JSON text** are retained and replayed, including insufficient-funds declines. Correlation/Date/transport headers may differ; no claim of byte-identical full HTTP envelopes is made. Response-cache TTL is one day; durable receipts have no automatic expiry.
- Redis cache data is checked against the authoritative durable row before replay, so stale or poisoned cache contents are not trusted as payment evidence. New payments fail closed when coordination is unavailable; existing committed receipts can still replay from the database.
- Portable workbench mode uses an explicitly labelled in-process coordinator. Real Redis 8.0.2 plus PostgreSQL 17.12 is separately exercised, including overlapping-lock fault injection and two independent Nest runtimes/PG pools.
- Only internal, reversible-in-principle demo wallet money moves. No bank, card or mobile-money provider is called; this is not an end-to-end exactly-once external-charging guarantee.

## Data path

Next static export / Expo where provided → authenticated Nest routes → strict Zod validation → bound SQL → SERIALIZABLE transaction (real PostgreSQL) → deferred database checks → audit record and atomic commit. Portable PGlite serializes transaction callbacks; it is not a substitute for the separately executed real-PostgreSQL race tests.

The ledger substrate is copied into each standalone repository deliberately; no sibling-repository imports are needed for deployment. `src/server/ledger.ts` posts signed integer legs; `db/schema.sql` contains SQL constraints/triggers. `src/server/database.ts` retries serialization/deadlock failures up to five retries after the initial attempt, with jitter. Retried callbacks have DB-only side effects.

## Important limits

The SQL protections are not owner-proof. Sample service initialization owns/recreates schema objects, so a separately reviewed migration/runtime role split is a production prerequisite. Demo role strings are authenticated application assertions, not individual PostgreSQL users. No external financial provider, regulated-account guarantee, background task queue, multi-currency accounting, native-device security certification or independent load/security review is claimed.

IdempoPay uses Redis for coordination/cache, not correctness alone. A cache entry is verified against its durable database record before replay. Only final business outcomes (201 or insufficient-funds 409) are retained; authentication/validation/ownership/coordinator failures and unexpected transaction failures do not commit a claim. Transport/correlation headers are intentionally not part of replay identity.

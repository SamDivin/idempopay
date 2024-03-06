# IdempoPay

**Month 27 / 48 · Q1 2024 retrospective curriculum · verified local implementation**

Real **Next.js 16.4.6** App Router frontend and **NestJS 11.2.12** API; PostgreSQL 17.12 and portable PGlite adapters. The historical month is a curriculum label, not the date of implementation. No Year 3 remote publication is claimed.

## Delivered

- An actual **NestJS interceptor** wraps payment requests. `Idempotency-Key` is a UUID scoped to the authenticated payer; method, versioned route and canonical validated payload are SHA-256 bound. Valid but mismatched reuse returns **HTTP 422**.
- Redis SET NX PX leases coordinate in-flight requests, with owner-checked Lua renewal and release. Waiters read the winner's committed result; the wait budget is bounded and asks clients to retry the same key on timeout.
- A unique PostgreSQL `(actor_id,key)` claim is the durable correctness authority. Claim, balanced wallet journal, payment record, audit event and exact final response bytes commit in one serializable transaction. Redis response-cache loss or overlapping leases cannot authorize a second payment.
- Final status, Content-Type and **exact JSON text** are retained and replayed, including insufficient-funds declines. Correlation/Date/transport headers may differ; no claim of byte-identical full HTTP envelopes is made. Response-cache TTL is one day; durable receipts have no automatic expiry.
- Redis cache data is checked against the authoritative durable row before replay, so stale or poisoned cache contents are not trusted as payment evidence. New payments fail closed when coordination is unavailable; existing committed receipts can still replay from the database.
- Portable workbench mode uses an explicitly labelled in-process coordinator. Real Redis 8.0.2 plus PostgreSQL 17.12 is separately exercised, including overlapping-lock fault injection and two independent Nest runtimes/PG pools.
- Only internal, reversible-in-principle demo wallet money moves. No bank, card or mobile-money provider is called; this is not an end-to-end exactly-once external-charging guarantee.

## Run

Node 22.13+ recommended (required for IkiminaCore's Expo tools). Python is not needed for this quarter's domain code.

```sh
npm ci
npm run build
npm start
# http://localhost:4027/apps/idempopay/
```

The server binds `0.0.0.0` on PORT or `4027` and uses same-origin relative browser APIs. Without DATABASE_URL it starts an in-memory PGlite demo. DATABASE_PATH may point to a writable portable data directory. The shared Workbench holds only **two** heavy DB demos; LRU eviction resets in-memory records/sessions. Do not mistake that for durable hosting.

```sh
DATABASE_URL=postgresql://app:password@localhost:5432/idempopay npm start
DATABASE_URL=postgresql://app:password@localhost:5432/idempopay REDIS_URL=redis://localhost:6379 npm start

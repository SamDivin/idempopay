# IdempoPay: invariants and trust boundaries

- An actual **NestJS interceptor** wraps payment requests. `Idempotency-Key` is a UUID scoped to the authenticated payer; method, versioned route and canonical validated payload are SHA-256 bound. Valid but mismatched reuse returns **HTTP 422**.
- Redis SET NX PX leases coordinate in-flight requests, with owner-checked Lua renewal and release. Waiters read the winner's committed result; the wait budget is bounded and asks clients to retry the same key on timeout.
- A unique PostgreSQL `(actor_id,key)` claim is the durable correctness authority. Claim, balanced wallet journal, payment record, audit event and exact final response bytes commit in one serializable transaction. Redis response-cache loss or overlapping leases cannot authorize a second payment.

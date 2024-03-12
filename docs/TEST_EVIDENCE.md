# Executed verification

- 10 cases pass on portable PostgreSQL and actual PostgreSQL 17.12. Q1 aggregate: **27 per engine = 54 executions**.
- IdempoPay PostgreSQL run uses Redis 8.0.2; two-runtime/overlapping-lease verification has **3/3 checks**.
- Three Next.js 16.4.6 production builds and TypeScript checks pass.
- Chromium **13 checks**, zero page errors, zero CSP errors; all three 360px layouts fit. Assertions exercise real maker/checker confirmation, immutable reversing journals, actual concurrent requests/exact replay and visible 422 conflict without a duplicate payment.
- Root + 27 routes: **28 HTTP 200 checks**. Cross-quarter LRU/socket regression: **4/4**.
- Node advisory snapshots are point-in-time checks, not a security certification. IkiminaCore has a separate mobile advisory report and Expo dependency/override notes.

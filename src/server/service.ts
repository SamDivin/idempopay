import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase, type Database } from "./database.js";
import { runtime, audit, uid, type Principal, type Route } from "./runtime.js";
import { postJournal, accounts } from "./ledger.js";
import { coordinator, IdempotencyInterceptor } from "./idempotency.js";
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export const USERS: Principal[] = [
  { id: "sam", name: "Sam Divin", role: "PAYER" },
  { id: "ines", name: "Inès Keza", role: "PAYER" },
  { id: "leo", name: "Léo Mugisha", role: "AUDITOR" },
];
export async function createService(injected?: Database) {
  const db = injected ?? (await openDatabase());
  await db.exec(fs.readFileSync(path.join(ROOT, "db/schema.sql"), "utf8"));
  await db.exec(fs.readFileSync(path.join(ROOT, "db/idempotency.sql"), "utf8"));
  for (const [id, label, kind, owner] of [
    ["cash", "Settlement cash", "CASH", null],
    ["wallet-aline", "Aline Mukamana", "MEMBER", "sam"],
    ["wallet-bosco", "Bosco Niyonzima", "MEMBER", "ines"],
  ])
    await db.query(
      "INSERT INTO accounts(id,group_id,label,kind,owner_id) VALUES($1,'pay',$2,$3,$4) ON CONFLICT DO NOTHING",
      [id, label, kind, owner],
    );
  await db.transaction(async (tx) => {
    for (const [id, amount] of [
      ["wallet-aline", "120000"],
      ["wallet-bosco", "45000"],
    ])
      if (
        !(
          await tx.query("SELECT id FROM journals WHERE id=$1", [
            "opening-" + id,
          ])
        ).rows.length
      )
        await postJournal(tx, {
          id: "opening-" + id,
          groupId: "pay",
          memo: "Sandbox opening wallet",
          actorId: "system:bootstrap",
          legs: [
            { accountId: "cash", delta: amount },
            { accountId: id, delta: String(-BigInt(amount)) },
          ],
        });
  });
  const cache = await coordinator();
  const interceptor = new IdempotencyInterceptor(
    db,
    cache,
    async (tx, actor, body) => {
      const paymentId = uid("pay"),
        amount = BigInt(body.amountRwf),
        journalId = await postJournal(tx, {
          groupId: "pay",
          memo: "Idempotent wallet transfer",
          actorId: actor,
          legs: [
            { accountId: body.source, delta: String(amount) },
            { accountId: body.destination, delta: String(-amount) },
          ],
        });
      const payment = (
        await tx.query<any>(
          "INSERT INTO payments(id,journal_id,actor_id,source,destination,amount_rwf) VALUES($1,$2,$3,$4,$5,$6) RETURNING created_at",
          [
            paymentId,
            journalId,
            actor,
            body.source,
            body.destination,
            body.amountRwf,
          ],
        )
      ).rows[0];
      await audit(
        tx,
        { id: actor, name: actor, role: "PAYER" },
        "PAYMENT_POSTED",
        { paymentId, journalId },
      );
      return {
        paymentId,
        journalId,
        status: "SETTLED",
        source: body.source,
        destination: body.destination,
        currency: "RWF",
        amountRwf: String(body.amountRwf),
        settledAt: new Date(payment.created_at).toISOString(),
      };
    },
  );
  const routes: Route[] = [
    {
      method: "GET",
      path: "workspace",
      handle: async ({ user }) => {
        const a = await accounts(db, "pay");
        return {
          accounts: a.filter(
            (x) =>
              x.kind === "MEMBER" &&
              (user.role === "AUDITOR" || x.owner_id === user.id),
          ),
          recipients: a
            .filter((x) => x.kind === "MEMBER")
            .map(({ id, label, owner_id }) => ({ id, label, owner_id })),
          payments: (
            await db.query(
              "SELECT id,journal_id,source,destination,amount_rwf::text,created_at FROM payments WHERE ($1::boolean OR actor_id=$2) ORDER BY created_at DESC LIMIT 80",
              [user.role === "AUDITOR", user.id],
            )
          ).rows,
          requests: (
            await db.query(
              "SELECT key,digest,status,response_text,completed_at FROM payment_requests WHERE ($1::boolean OR actor_id=$2) ORDER BY completed_at DESC LIMIT 80",
              [user.role === "AUDITOR", user.id],
            )
          ).rows,
          policy: {
            coordinator: cache.mode,
            durableAuthority: "PostgreSQL",
            lockLeaseMs: 3000,
            waitBudgetMs: 10000,
            responseCacheTtlSeconds: 86400,
            keyRetention: "No automatic receipt expiry",
            payloadMismatchStatus: 422,
          },
        };
      },
    },
    {
      method: "POST",
      path: "payments",
      roles: ["PAYER"],
      interceptor,
      managedResponse: true,
      handle: async () => ({ guarded: true }),
    },
  ];
  const api = await runtime({
    db,
    root: ROOT,
    slug: "idempopay",
    users: USERS,
    routes,
  });
  return {
    ...api,
    db,
    cache,
    dispose: async () => {
      await cache.close();
      await api.dispose();
    },
  };
}

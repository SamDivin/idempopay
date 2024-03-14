import type { Tx } from "./database.js";
import { fail, uid } from "./runtime.js";
export const canonical = (v: any): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? "[" + v.map(canonical).join(",") + "]"
      : "{" +
        Object.keys(v)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
          .join(",") +
        "}";
export async function balance(tx: Tx, id: string) {
  const q = await tx.query<any>(
    "SELECT COALESCE(-sum(l.delta_rwf),0)::text AS balance FROM legs l JOIN journals j ON j.id=l.journal_id WHERE l.account_id=$1 AND j.state='POSTED'",
    [id],
  );
  return q.rows[0].balance as string;
}
export async function postJournal(
  tx: Tx,
  d: {
    id?: string;
    groupId: string;
    memo: string;
    actorId: string;
    reversedOf?: string;
    legs: { accountId: string; delta: string }[];
  },
) {
  const id = d.id ?? uid("jnl");
  if (
    d.legs.length < 2 ||
    d.legs.reduce((s, l) => s + BigInt(l.delta), 0n) !== 0n
  )
    fail(409, "UNBALANCED_JOURNAL");
  const ids = [...new Set(d.legs.map((l) => l.accountId))].sort();
  const locked = await tx.query<any>(
    "SELECT id,group_id FROM accounts WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE",
    [ids],
  );
  if (
    locked.rows.length !== ids.length ||
    locked.rows.some((a) => a.group_id !== d.groupId)
  )
    fail(400, "ACCOUNT_SCOPE_MISMATCH");
  await tx.query(
    "INSERT INTO journals(id,group_id,memo,actor_id,reversed_of) VALUES($1,$2,$3,$4,$5)",
    [id, d.groupId, d.memo, d.actorId, d.reversedOf ?? null],
  );
  for (const l of d.legs)
    await tx.query(
      "INSERT INTO legs(id,journal_id,account_id,group_id,delta_rwf) VALUES($1,$2,$3,$4,$5)",
      [uid("leg"), id, l.accountId, d.groupId, l.delta],
    );
  await tx.query("UPDATE journals SET state='POSTED' WHERE id=$1", [id]);
  // Validate before producing a response, not only at COMMIT.

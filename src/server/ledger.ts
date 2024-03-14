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
  await tx.exec("SET CONSTRAINTS journal_balanced,legs_balanced IMMEDIATE");
  await tx.exec("SET CONSTRAINTS journal_balanced,legs_balanced DEFERRED");
  return id;
}
export async function accounts(tx: Tx, groupId: string) {
  return (
    await tx.query<any>(
      "SELECT a.*,COALESCE(-sum(l.delta_rwf) FILTER(WHERE j.state='POSTED'),0)::text AS balance_rwf FROM accounts a LEFT JOIN legs l ON l.account_id=a.id LEFT JOIN journals j ON j.id=l.journal_id WHERE a.group_id=$1 GROUP BY a.id ORDER BY a.id",
      [groupId],
    )
  ).rows;
}
export async function journals(tx: Tx, groupId: string) {
  return (
    await tx.query<any>(
      "SELECT j.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('account_id',l.account_id,'delta_rwf',l.delta_rwf::text) ORDER BY l.id) FROM legs l WHERE l.journal_id=j.id),'[]') AS legs FROM journals j WHERE group_id=$1 AND state='POSTED' ORDER BY created_at DESC,id DESC LIMIT 80",
      [groupId],
    )
  ).rows;
}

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

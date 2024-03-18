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

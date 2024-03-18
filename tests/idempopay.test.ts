import { beforeAll, afterAll, it, expect } from "vitest";
import request from "supertest";
import express from "express";
import crypto from "node:crypto";
import http from "node:http";
import { createService } from "../src/server/service.js";
import { hash } from "../src/server/runtime.js";
let s: Awaited<ReturnType<typeof createService>>, app: express.Express;
const tokens: Record<string, string> = {},
  base = "/apps/idempopay/api",
  key = () => crypto.randomUUID();
const body = {
  source: "wallet-aline",
  destination: "wallet-bosco",
  amountRwf: 1000,
  currency: "RWF",
};
const pay = (k: string, d: any = body, u = "sam") =>
  request(app)
    .post(base + "/payments")
    .set("Authorization", "Bearer " + tokens[u])
    .set("Idempotency-Key", k)
    .send(d);
const workspace = (u = "sam") =>
  request(app)
    .get(base + "/workspace")
    .set("Authorization", "Bearer " + tokens[u]);
let firstKey: string, receiptText: string;
beforeAll(async () => {
  s = await createService();
  app = express();
  app.use("/apps/idempopay", s.app);
  for (const userId of ["sam", "ines", "leo"])
    tokens[userId] = (
      await request(app)
        .post(base + "/session")
        .set("X-Requested-With", "progression")
        .send({ userId, password: "demo-progress2023", channel: "mobile" })
    ).body.token;
}, 30000);
afterAll(async () => {
  await s?.dispose();
});
it("concurrent identical requests wait and return byte-identical status/content-type/body with one payment", async () => {
  firstKey = key();
  const r = await Promise.all(Array.from({ length: 16 }, () => pay(firstKey)));
  expect(r.every((x) => x.status === 201)).toBe(true);
  expect(new Set(r.map((x) => x.text)).size).toBe(1);
  expect(new Set(r.map((x) => x.headers["content-type"])).size).toBe(1);
  receiptText = r[0].text;
  expect((await s.db.query("SELECT * FROM payments")).rows).toHaveLength(1);
  expect((await workspace()).body.accounts[0].balance_rwf).toBe("119000");
}, 20000);
it("canonical payload order replays exactly; conflicting body returns 422 before another debit", async () => {
  expect(
    (
      await pay(firstKey, {
        currency: "RWF",
        amountRwf: 1000,
        destination: "wallet-bosco",
        source: "wallet-aline",
      })
    ).text,
  ).toBe(receiptText);
  expect((await pay(firstKey, { ...body, amountRwf: 1001 })).status).toBe(422);
  expect((await s.db.query("SELECT * FROM payments")).rows).toHaveLength(1);
});
it("Redis/portable response-cache loss cannot lose the stored receipt or permit a second charge", async () => {
  await s.cache.clearResponses();
  const replay = await pay(firstKey);
  expect(replay.status).toBe(201);
  expect(replay.text).toBe(receiptText);
  expect((await s.db.query("SELECT * FROM payments")).rows).toHaveLength(1);
});
it("durable unique claim remains safe even if coordinator leases overlap or Redis locks are lost", async () => {
  const acquire = s.cache.acquire;
  s.cache.acquire = async () => true;
  try {
    const k = key(),
      r = await Promise.all(Array.from({ length: 8 }, () => pay(k)));
    expect(r.every((x) => x.status === 201)).toBe(true);
    expect(new Set(r.map((x) => x.text)).size).toBe(1);
    expect((await s.db.query("SELECT * FROM payments")).rows).toHaveLength(2);
  } finally {
    s.cache.acquire = acquire;
  }
}, 20000);
it("actual HTTP receipt acknowledgement loss replays the already committed exact response", async () => {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port,
    k = key(),
    payload = JSON.stringify(body);
  try {
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port,
          path: base + "/payments",
          method: "POST",
          headers: {
            Authorization: "Bearer " + tokens.sam,
            "Idempotency-Key": k,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
        },
        (res) => {
          res.destroy();
          resolve();
        },
      );
      req.on("error", (e) => {
        if ((e as any).code !== "ECONNRESET") reject(e);
      });
      req.end(payload);
    });
    await s.cache.clearResponses();
    const r = await pay(k),
      stored = (
        await s.db.query<any>(
          "SELECT * FROM payment_requests WHERE actor_id=$1 AND key=$2",
          ["sam", k],
        )
      ).rows[0];
    expect(r.status).toBe(201);
    expect(r.text).toBe(stored.response_text);
    expect((await s.db.query("SELECT * FROM payments")).rows).toHaveLength(3);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}, 15000);
it("stores declines too and replays them after a later top-up; scope is per authenticated payer", async () => {
  const k = key(),
    d = { ...body, amountRwf: 999999 },
    a = await pay(k, d);
  expect(a.status).toBe(409);
  const b = await pay(k, d);
  expect(b.status).toBe(409);
  expect(b.text).toBe(a.text);
  expect(
    (
      await pay(
        k,
        { ...body, source: "wallet-bosco", destination: "wallet-aline" },
        "ines",
      )
    ).status,
  ).toBe(201);
  expect((await pay(k, d)).text).toBe(a.text);
  expect((await pay(k, { ...d, amountRwf: 1 })).status).toBe(422);
});
it("concurrent distinct withdrawals cannot overdraw and losing request stores a stable decline", async () => {
  const current = BigInt((await workspace()).body.accounts[0].balance_rwf),
    amount = Number((current * 3n) / 4n),
    a = key(),
    b = key(),
    r = await Promise.all([
      pay(a, { ...body, amountRwf: amount }),
      pay(b, { ...body, amountRwf: amount }),
    ]);
  expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
  const remaining = BigInt((await workspace()).body.accounts[0].balance_rwf);
  expect(remaining).toBe(current - BigInt(amount));
  const idx = r.findIndex((x) => x.status === 409);
  expect(
    (await pay(idx === 0 ? a : b, { ...body, amountRwf: amount })).text,
  ).toBe(r[idx].text);
});
it("rejects wallet impersonation, auditor writes, malformed keys/money and receipt tampering", async () => {
  expect(
    (
      await pay(key(), {
        ...body,
        source: "wallet-bosco",
        destination: "wallet-aline",
      })
    ).status,
  ).toBe(403);
  expect((await pay(key(), body, "leo")).status).toBe(403);
  expect((await pay("bad-key")).status).toBe(400);
  expect((await pay(key(), { ...body, amountRwf: 1.5 })).status).toBe(400);
  await expect(
    s.db.query("UPDATE payment_requests SET response_text='forged'"),
  ).rejects.toThrow(/RECEIPT_IMMUTABLE/);
  await expect(s.db.query("DELETE FROM payments")).rejects.toThrow(
    /PAYMENT_IMMUTABLE/,
  );
  expect(
    (
      await request(app)
        .post(base + "/payments")
        .set("Idempotency-Key", key())
        .send(body)
    ).status,
  ).toBe(403);
});
it("expired abandoned coordinator lease recovers without creating an incomplete receipt", async () => {
  const k = key(),
    lk = hash("sam:" + k);
  expect(await s.cache.acquire(lk, "crashed-worker")).toBe(true);
  await new Promise((r) => setTimeout(r, 3100));
  const r = await pay(k);
  expect(r.status).toBe(201);
  expect(
    (
      await s.db.query(
        "SELECT * FROM payment_requests WHERE response_text IS NULL",
      )
    ).rows,
  ).toHaveLength(0);
  if (process.env.REDIS_URL)
    expect((await workspace()).body.policy.coordinator).toContain("Redis");
}, 15000);

it("new requests fail closed during coordinator outage while committed receipts still replay, ignoring poisoned cache content", async () => {
  const k = key(),
    original = s.cache.acquire;
  s.cache.acquire = async () => {
    throw Error("Redis disconnected");
  };
  try {
    expect((await pay(k)).status).toBe(503);
    expect(
      (await s.db.query("SELECT * FROM payment_requests WHERE key=$1", [k]))
        .rows,
    ).toHaveLength(0);
    expect((await pay(firstKey)).text).toBe(receiptText);
  } finally {
    s.cache.acquire = original;
  }
  await s.cache.put(hash("sam:" + firstKey), {
    digest: "forged",
    status: 201,
    content_type: "application/json; charset=utf-8",
    response_text: '{"forged":true}',
  });
  expect((await pay(firstKey)).text).toBe(receiptText);
});

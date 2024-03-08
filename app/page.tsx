"use client";
import { useEffect, useState } from "react";
import { useStudio, Header, Login, Notice as Note, money } from "./ui";
const people = [
  { id: "sam", name: "Sam Divin", role: "PAYER" },
  { id: "ines", name: "Inès Keza", role: "PAYER" },
  { id: "leo", name: "Léo Mugisha", role: "AUDITOR" },
];
type Attempt = {
  status: number;
  text: string;
  ms: number;
  contentType: string;
};
export default function Page() {
  const s = useStudio("idempopay"),
    [data, setData] = useState<any>(null),
    [tab, setTab] = useState("Payment lab"),
    [key, setKey] = useState(""),
    [amount, setAmount] = useState("1500"),
    [recipient, setRecipient] = useState("wallet-bosco"),
    [attempts, setAttempts] = useState<Attempt[]>([]);
  async function load() {
    setData(await s.api("workspace"));
  }
  useEffect(() => {
    setKey(crypto.randomUUID());
  }, []);
  useEffect(() => {
    setAttempts([]);
    setKey(crypto.randomUUID());
    if (s.user) void s.action(load);
    else setData(null);
  }, [s.user?.id]);
  const source = data?.accounts.find((a: any) => a.owner_id === s.user?.id),
    destination =
      data?.recipients.find(
        (r: any) => r.id !== source?.id && r.id === recipient,
      )?.id ?? data?.recipients.find((r: any) => r.id !== source?.id)?.id;
  async function send(count: number) {
    await s.action(async () => {
      const body = {
          source: source.id,
          destination,
          amountRwf: Number(amount),
          currency: "RWF",
        },
        responses = await Promise.all(
          Array.from({ length: count }, async () => {
            const start = performance.now(),
              r = await fetch("/apps/idempopay/api/payments", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Requested-With": "progression",
                  "Idempotency-Key": key,
                },
                body: JSON.stringify(body),
              });
            return {
              status: r.status,
              text: await r.text(),
              ms: Math.round(performance.now() - start),
              contentType: r.headers.get("content-type") ?? "",
            };
          }),
        );
      setAttempts(responses);
      await load();
      const first = responses[0];
      s.setMessage(
        first.status === 201
          ? count > 1
            ? "Concurrent requests returned " +
              new Set(responses.map((r) => r.text)).size +
              " distinct receipt body."
            : "Receipt received. Retry this key to retrieve the same stored bytes."
          : first.status +
              " · " +
              JSON.parse(first.text).error.replaceAll("_", " ").toLowerCase(),
      );
    });
  }
  const identical =
      attempts.length > 0 &&
      new Set(
        attempts.map((a) => a.status + "|" + a.contentType + "|" + a.text),
      ).size === 1,
    selected = data?.requests.find((r: any) => r.key === key),
    payments = data?.payments ?? [];
  return (
    <div className="shell">
      <Header
        name="idempo / pay"
        caption="A retry is not another payment."
        user={s.user}
        tabs={["Payment lab", "Stored receipts", "How it holds"]}
        tab={tab}
        setTab={setTab}
        logout={() => void s.logout()}
      />
      <Note message={s.message} dismiss={() => s.setMessage("")} />
      {!s.user ? (
        <Login
          title="Retry freely. Pay once."
          subtitle="A payment reliability lab with durable receipts, payload-bound keys and real concurrent requests."
          people={people}
          onLogin={s.login}
          busy={s.busy}
        />
      ) : data ? (
        <>
          <section className="hero">
            <div>
              <span className="eyebrow">
                PAYMENT RELIABILITY / A CELLULAR WORLD
              </span>
              <h1>
                The network can waver.
                <br />
                <em>Your receipt shouldn’t.</em>
              </h1>
            </div>
            <div className="hero-copy">
              <span className="pill">● ONE KEY. ONE DURABLE OUTCOME.</span>
              <p>
                When a connection drops, certainty shouldn’t. Identical retries
                return the original receipt.
              </p>
              <small>{data.policy.coordinator}</small>
            </div>
          </section>

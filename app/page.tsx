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
          <div className="stats">
            <div className="stat">
              <span className="eyebrow">
                {source ? "YOUR WALLET / RWF" : "WALLETS IN AUDITOR VIEW"}
              </span>
              <strong>
                {source ? money(source.balance_rwf) : data.accounts.length}
              </strong>
              <small>
                {source
                  ? source.label
                  : "Read-only inspection. No payment permission."}
              </small>
            </div>
            <div className="stat">
              <span className="eyebrow">SETTLED IN THE LATEST WINDOW</span>
              <strong>{String(payments.length).padStart(2, "0")}</strong>
              <small>Payments, not HTTP attempts. Latest 80.</small>
            </div>
            <div className="stat">
              <span className="eyebrow">PAYLOAD CONFLICT RESPONSE</span>
              <strong>
                422<span className="stat-symbol">↩</span>
              </strong>
              <small>Same key + different payload ≠ another debit.</small>
            </div>
          </div>
          <div className="finance-layout">
            <aside>
              <section className="circle-card">
                <span className="eyebrow">SAME REQUEST. SAME RECEIPT.</span>
                <svg viewBox="0 0 240 185" aria-hidden="true">
                  <path
                    d="M38 45h60q22 0 22 35v35q0 25 28 25h48M38 92h60M38 140h60q22 0 22-25"
                    fill="none"
                    stroke="#bdc5f1"
                    strokeWidth="2"
                    strokeDasharray="4 4"
                  />
                  {[45, 92, 140].map((y, i) => (
                    <g key={y}>
                      <circle cx="38" cy={y} r="17" fill="#ffffff20" />
                      <text
                        x="38"
                        y={y + 4}
                        textAnchor="middle"
                        fill="white"
                        fontSize="12"
                      >
                        {i + 1}
                      </text>
                    </g>
                  ))}
                  <rect
                    x="150"
                    y="68"
                    width="65"
                    height="83"
                    rx="12"
                    fill="#dce2ff"
                  />
                  <path d="M165 87h33m-33 10h24m-24 10h33" stroke="#7c83ab" />
                  <path
                    d="m171 126 6 6 12-15"
                    stroke="#4f5f9d"
                    fill="none"
                    strokeWidth="3"
                  />
                </svg>
                <h2>
                  Many attempts.
                  <br />
                  One movement.
                </h2>
                <p>
                  A renewable Redis lease coordinates work. A PostgreSQL unique
                  claim and stored response remain the final authority.
                </p>
                <div className="dark-rule">
                  <span>STATUS + TYPE + BODY</span>
                  <span>REPLAYED EXACTLY</span>
                </div>
                <small>
                  Request correlation headers may differ. The receipt never
                  does.
                </small>
              </section>
              <section className="card space">
                <span className="eyebrow">THE IMPORTANT DISTINCTION</span>
                <h2>
                  Redis can forget.
                  <br />
                  The receipt cannot.
                </h2>
                <p className="muted">
                  Response-cache loss, expired leases or duplicate workers do
                  not authorize a second ledger posting. The database remembers.
                </p>
              </section>
            </aside>
            <main className="main-stack">
              {tab === "How it holds" ? (
                <section className="card">
                  <span className="eyebrow">
                    REAL COORDINATION, CLEAR BOUNDARIES
                  </span>
                  <h2>A lock is helpful. A durable claim is essential.</h2>
                  {[
                    [
                      "01",
                      "Authenticate & canonicalize",
                      "The key is scoped to the authenticated payer. Method, route and canonical body are SHA-256 bound. A mismatched reuse returns 422.",
                    ],
                    [
                      "02",
                      "Wait for the winner",
                      "Redis uses SET NX PX, owner-checked renewal and release. Waiters read the committed receipt; they do not execute another payment.",
                    ],
                    [
                      "03",
                      "Commit everything together",
                      "The request claim, balanced journal, payment row, audit event and exact response bytes commit in one serializable transaction.",
                    ],
                    [
                      "04",
                      "Replay, even after cache loss",
                      "Redis is a TTL cache, not the source of truth. Durable responses do not automatically expire. Declines are stored outcomes too.",
                    ],
                  ].map(([n, title, copy]) => (
                    <article className="entry" key={n}>
                      <span className="pill">{n}</span>
                      <h3>{title}</h3>
                      <p className="muted">{copy}</p>
                    </article>
                  ))}
                  <p className="fine">
                    This service settles internal demo wallet transfers only. It
                    does not charge a bank, card or mobile-money provider. No
                    end-to-end exactly-once external payment claim is made.
                  </p>
                </section>
              ) : tab === "Stored receipts" ? (
                <section className="card">
                  <div className="card-head">
                    <div>
                      <span className="eyebrow">
                        THE DURABLE RESPONSE REGISTER
                      </span>
                      <h2>Not remembered. Recorded.</h2>
                    </div>
                    <button
                      className="chip"
                      onClick={() => void s.action(load)}
                    >
                      Refresh ↻
                    </button>
                  </div>
                  {data.requests.length ? (
                    data.requests.map((r: any) => (
                      <article className="entry" key={r.key}>
                        <div className="row">
                          <span
                            className={
                              "pill " + (r.status === 201 ? "ok" : "warn")
                            }
                          >
                            HTTP {r.status}
                          </span>
                          <button
                            className="chip"
                            onClick={() => {
                              setKey(r.key);
                              setTab("Payment lab");
                            }}
                          >
                            Inspect key ↗
                          </button>
                        </div>
                        <code>{r.key}</code>
                        <pre>
                          {JSON.stringify(JSON.parse(r.response_text), null, 2)}
                        </pre>
                        <small>Payload SHA-256</small>
                        <code>{r.digest}</code>
                      </article>
                    ))
                  ) : (
                    <div className="empty">
                      The first payment outcome will appear here, once
                      committed.
                    </div>
                  )}
                </section>
              ) : (
                <>
                  <section className="card">
                    <div className="card-head">
                      <div>
                        <span className="eyebrow">THE RESPONSE INSPECTOR</span>
                        <h2>Same bytes. Not just a similar story.</h2>
                      </div>
                      <span className={"pill " + (identical ? "ok" : "")}>
                        {identical ? "IDENTICAL ✓" : "READY TO VERIFY"}
                      </span>
                    </div>
                    <div className="request-key">
                      <span className="eyebrow">IDEMPOTENCY-KEY</span>
                      <code>{key}</code>
                      <small>
                        Kept on retry. Change the key only for an intentional
                        new payment.
                      </small>
                    </div>
                    {attempts.length ? (
                      <>
                        <div className="attempts">
                          {attempts.map((a, i) => (
                            <div className="attempt" key={i}>
                              <span>
                                REQUEST {String(i + 1).padStart(2, "0")}
                              </span>
                              <strong>{a.status}</strong>
                              <small>{a.ms}ms · actual round trip</small>
                              <span className="pill">
                                {identical ? "Same bytes" : "Inspect response"}
                              </span>
                            </div>
                          ))}
                        </div>
                        <h3>The actual HTTP body</h3>
                        <pre className="response-code">{attempts[0].text}</pre>
                        <p className="fine">
                          Content-Type: {attempts[0].contentType}. No synthetic
                          timings or fake transactions.
                        </p>
                      </>
                    ) : selected ? (
                      <>
                        <h3>Previously stored outcome</h3>
                        <pre className="response-code">
                          {selected.response_text}
                        </pre>
                        <span className="pill">HTTP {selected.status}</span>
                      </>
                    ) : (
                      <div className="empty">
                        <span>↻</span>
                        <h3>A retry should feel uneventful.</h3>
                        <p>
                          Send four identical requests at once. Inspect the
                          exact response body returned to each one.
                        </p>
                      </div>
                    )}
                  </section>
                  <section className="card">
                    <span className="eyebrow">SETTLED MOVEMENTS</span>
                    <h2>Payments, not requests.</h2>
                    {payments.length ? (
                      payments.map((p: any) => (
                        <div className="entry" key={p.id}>
                          <div className="row">
                            <b>{money(p.amount_rwf)} RWF</b>
                            <span className="pill ok">SETTLED</span>
                          </div>
                          <p className="muted">
                            {p.source.replace("wallet-", "")} →{" "}
                            {p.destination.replace("wallet-", "")}
                          </p>
                          <code>{p.id}</code>
                        </div>
                      ))
                    ) : (
                      <div className="empty">
                        No transfers have been settled in this view.
                      </div>
                    )}
                  </section>
                </>
              )}
            </main>
            <aside>
              {source ? (
                <section className="card">
                  <span className="eyebrow">THE PAYMENT LAB</span>
                  <h2>
                    Try again.
                    <br />
                    Not twice.
                  </h2>
                  <label className="field">
                    From wallet
                    <input value={source.label} readOnly />
                  </label>
                  <label className="field">
                    Recipient
                    <select
                      value={destination}
                      onChange={(e) => setRecipient(e.target.value)}
                    >
                      {data.recipients
                        .filter((r: any) => r.id !== source.id)
                        .map((r: any) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="field">
                    Payment amount · RWF
                    <input
                      type="number"
                      min="1"
                      max="1000000000"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <button
                    className="cta"
                    disabled={s.busy || !key}
                    onClick={() => void send(1)}
                  >
                    Send / retry this payment <span className="circle">↗</span>
                  </button>
                  <button
                    className="cta light"
                    disabled={s.busy || !key}
                    onClick={() => void send(4)}
                  >
                    Send 4 identical requests <span className="circle">↻</span>
                  </button>
                  <button
                    className="new-key"
                    disabled={s.busy}
                    onClick={() => {
                      setKey(crypto.randomUUID());
                      setAttempts([]);
                      s.setMessage(
                        "New key created. The next send is a new payment, not a retry.",
                      );
                    }}
                  >
                    Start an intentional new payment
                  </button>
                  <p className="fine">
                    To test a conflict, change the amount but keep the key after
                    settlement. The server will return 422 without charging
                    again.
                  </p>
                </section>
              ) : (
                <section className="card">
                  <h2>
                    Follow the outcome.
                    <br />
                    Not the noise.
                  </h2>
                  <p className="muted">
                    Auditors can inspect stored responses and payments. Payment
                    actions require a payer and a wallet owned by that identity.
                  </p>
                </section>
              )}
              <section className="card warm space">
                <span className="eyebrow">HONEST DEMO MODE</span>
                <h2>
                  {data.policy.coordinator.startsWith("Redis")
                    ? "Connected to Redis."
                    : "Portable, explicitly."}
                </h2>
                <p className="muted">
                  {data.policy.coordinator.startsWith("Redis")
                    ? "A real Redis connection coordinates this running service. Durable receipts remain in PostgreSQL."
                    : "This shared workbench uses in-process coordination. Real Redis was tested separately with PostgreSQL; set REDIS_URL to run that mode."}
                </p>
                <small>
                  No external money moves. Do not enter real account or customer
                  details.
                </small>
              </section>
            </aside>
          </div>
          <footer className="footer">
            <span>IDEMPO / PAY ONCE. RETRY FREELY.</span>
            <span>27 / 48 · NEST + POSTGRESQL + REDIS</span>
            <span>INTERNAL DEMO WALLET · NOT A PAYMENT PROCESSOR</span>
          </footer>
        </>
      ) : (
        <div className="empty">Opening the reliability lab…</div>
      )}
    </div>
  );
}

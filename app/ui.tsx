"use client";
import { useEffect, useState } from "react";
export type User = { id: string; name: string; role: string };
export function useStudio(slug: string) {
  const [user, setUser] = useState<User | null>(null),
    [ready, setReady] = useState(false),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const base = "/apps/" + slug + "/api";
  async function api<T = any>(
    path: string,
    body?: unknown,
    method?: string,
    headers?: Record<string, string>,
  ): Promise<T> {
    const res = await fetch(base + "/" + path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "progression",
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value = await res.json();
    if (!res.ok) {
      if (res.status === 401) setUser(null);
      throw Error(
        `${res.status} · ${String(value.error ?? "Request failed")
          .replaceAll("_", " ")
          .toLowerCase()}`,
      );
    }
    return value;
  }
  useEffect(() => {
    api("me")
      .then((r) => setUser(r.user))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  async function login(userId: string, password: string) {
    await action(async () => {
      const data = await api("session", { userId, password });
      setUser(data.user);
      setMessage("");
    });
  }
  async function logout() {
    await action(async () => {
      await api("session", undefined, "DELETE");
      setUser(null);
    });
  }
  return { user, ready, message, setMessage, busy, api, action, login, logout };
}
export function Login({
  title,
  subtitle,
  people,
  onLogin,
  busy,
}: {
  title: string;
  subtitle: string;
  people: { id: string; name: string; role: string }[];
  onLogin: (id: string, password: string) => void;
  busy: boolean;
}) {
  const [id, setId] = useState(people[0].id),
    [password, setPassword] = useState("demo-progress2023");
  return (
    <section className="card login">
      <span className="eyebrow">PROGRESSION / AUTHENTICATED SANDBOX</span>
      <h1>{title}</h1>
      <p className="muted">{subtitle}</p>
      <label className="field">
        Demo identity
        <select value={id} onChange={(e) => setId(e.target.value)}>
          {people.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name} · {p.role}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Sandbox password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button
        className="cta"
        disabled={busy}
        onClick={() => onLogin(id, password)}
      >
        Enter workspace
        <Arrow />
      </button>
      <p className="disclaimer">
        Seeded demo accounts only. Passwords are scrypt-hashed; opaque sessions
        expire after one hour. This is not an external identity service.
      </p>
    </section>
  );
}
export function Arrow() {
  return (
    <span className="circle" aria-hidden="true">
      ↗
    </span>
  );
}
export function Notice({
  message,
  dismiss,
}: {
  message: string;
  dismiss: () => void;
}) {
  return message ? (
    <div
      role="status"
      className={"notice " + (/^\d{3}/.test(message) ? "error" : "")}
    >
      {message}
      <button onClick={dismiss} aria-label="Dismiss notification">
        ×
      </button>
    </div>
  ) : null;
}
export const money = (v: string | number) =>
  new Intl.NumberFormat("en-RW", { maximumFractionDigits: 0 }).format(
    BigInt(v),
  );
export function Header({
  name,
  caption,
  user,
  tabs,
  tab,
  setTab,
  logout,
}: {
  name: string;
  caption: string;
  user: User | null;
  tabs: string[];
  tab: string;
  setTab: (s: string) => void;
  logout: () => void;
}) {
  return (
    <header className="header">
      <div className="brand">
        <span className="avatar">↗</span>
        <div>
          <b>{name}</b>
          <small>{caption}</small>
        </div>
      </div>
      <nav className="dock" aria-label="Workspace sections">
        {tabs.map((x) => (
          <button
            key={x}
            onClick={() => setTab(x)}
            className={tab === x ? "active" : ""}
          >
            {x}
          </button>
        ))}
      </nav>
      <div className="profile">
        <small>
          {user?.name ?? "Secure workspace"}
          <br />
          {user?.role ?? "NestJS · Next.js"}
        </small>
        {user && (
          <button className="chip" onClick={logout}>
            Sign out
          </button>
        )}
      </div>
    </header>
  );
}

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

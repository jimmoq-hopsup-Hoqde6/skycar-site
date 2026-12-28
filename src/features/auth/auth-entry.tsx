"use client";

import Link from "next/link";
import { useState } from "react";
import { openDoorThen } from "@/features/opening/door";
import "./auth-entry.css";

type AuthEnvelope = {
  data?: Record<string, unknown>;
  error?: { message?: unknown };
};

export async function authCall(path: string, method: "GET" | "POST" | "PUT", body?: object): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
  let envelope: AuthEnvelope;
  try { envelope = await response.json() as AuthEnvelope; }
  catch { throw new Error("Skycar returned an unreadable response. Please try again."); }
  if (!response.ok) {
    const message = typeof envelope.error?.message === "string" ? envelope.error.message : "Unable to complete this request. Please try again.";
    throw Object.assign(new Error(message), { status: response.status });
  }
  return envelope.data ?? {};
}

export async function postAuth(path: string, body: object): Promise<string> {
  const { redirectTo } = await authCall(path, "POST", body);
  if (typeof redirectTo !== "string") throw new Error("Skycar returned an unreadable response. Please try again.");
  return redirectTo;
}

export async function requestAuthEmail(path: string, body: object): Promise<void> {
  if ((await authCall(path, "POST", body)).emailSent !== true) throw new Error("Skycar returned an unreadable response. Please try again.");
}

// Keeps the page the person was heading for while they move between account screens.
export function withNext(path: string, next?: string | string[]) {
  return typeof next === "string" && next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

export function SignInForm({ nextPath, accountsOpen = false }: { nextPath?: string | string[]; accountsOpen?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const redirectTo = await postAuth("/api/v1/auth/sign-in", { email, password, next: nextPath });
      setPassword("");
      openDoorThen(() => window.location.assign(redirectTo));
    } catch (error) {
      setPassword("");
      setMessage(error instanceof Error ? error.message : "Unable to sign in. Please try again.");
      setBusy(false);
    }
  }

  return <form className="auth-form" onSubmit={submit}>
    <label htmlFor="skycar-email">Email
      <input id="skycar-email" name="email" type="email" autoComplete="username" inputMode="email"
        required maxLength={320} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} />
    </label>
    <label htmlFor="skycar-password">Password
      <input id="skycar-password" name="password" type="password" autoComplete="current-password"
        required maxLength={1024} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} />
    </label>
    {message && <p className="auth-error" role="alert">{message}</p>}
    <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in securely"}</button>
    {accountsOpen ? <>
      <p className="auth-links"><Link href={withNext("/auth/forgot-password", nextPath)}>Forgot your password?</Link><Link href={withNext("/auth/sign-up", nextPath)}>Create an account</Link></p>
      <p className="auth-help">Repair or clean cars for a living? <Link href="/technician/apply">Apply to work with Skycar</Link>.</p>
    </> : <p className="auth-help">Garage sign-in is available to invited testers. Use your test account details.</p>}
    <p className="auth-help"><Link href="/care/request">Request a repair or cleaning service without an account</Link>.</p>
  </form>;
}

export function SignOutForm() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function signOut() {
    if (busy) return;
    setBusy(true); setMessage("");
    try { window.location.assign(await postAuth("/api/v1/auth/sign-out", {})); }
    catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to sign out. Please try again.");
      setBusy(false);
    }
  }

  return <div className="auth-form">
    {message && <p className="auth-error" role="alert">{message}</p>}
    <button type="button" onClick={signOut} disabled={busy}>{busy ? "Signing out…" : "Sign out on this device"}</button>
    <Link href="/garage">Return to Garage</Link>
  </div>;
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { postAuth, requestAuthEmail, withNext } from "./auth-entry";

type Next = string | string[] | undefined;
type Flow = "signup" | "recovery";
const problem = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Please try again.";

export function EmailLinkForm({ flow, nextPath }: { flow: Flow; nextPath: Next }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const signingUp = flow === "signup";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      await requestAuthEmail(signingUp ? "/api/v1/auth/sign-up" : "/api/v1/auth/password-reset", { email, next: nextPath });
      setSent(true);
    } catch (error) { setMessage(problem(error)); }
    setBusy(false);
  }

  if (sent) return <div className="auth-form" role="status">
    <h2>Check your email</h2>
    <p>{signingUp
      ? <>We’ve sent a link to <strong>{email}</strong>. Open it to choose your password and finish.</>
      : <>If <strong>{email}</strong> has a Skycar account, a link to choose a new password is on its way.</>}</p>
    <p className="auth-help">Nothing after a few minutes? Check your junk folder.{signingUp && <> If you already have an account, <Link href={withNext("/auth/sign-in", nextPath)}>sign in</Link> or <Link href={withNext("/auth/forgot-password", nextPath)}>reset your password</Link>.</>}</p>
    <button type="button" onClick={() => setSent(false)}>Use a different email</button>
  </div>;

  return <form className="auth-form" onSubmit={submit}>
    <label htmlFor="skycar-email">Email
      <input id="skycar-email" name="email" type="email" autoComplete="email" inputMode="email"
        required maxLength={320} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} />
    </label>
    {signingUp && <p className="auth-help">By creating an account you agree to Skycar’s <Link href="/terms">terms</Link> and <Link href="/privacy">privacy policy</Link>.</p>}
    {message && <p className="auth-error" role="alert">{message}</p>}
    <button type="submit" disabled={busy}>{busy ? "Sending…" : signingUp ? "Email me a link" : "Email me a reset link"}</button>
    <p className="auth-help"><Link href={withNext("/auth/sign-in", nextPath)}>{signingUp ? "Already have an account? Sign in" : "Back to sign in"}</Link></p>
  </form>;
}

export function ConfirmLinkForm({ flow, tokenHash, code, nextPath }: { flow: Flow; tokenHash?: string; code?: string; nextPath: Next }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function confirm() {
    if (busy) return;
    setBusy(true); setMessage("");
    try { window.location.replace(await postAuth("/api/v1/auth/confirm", { flow, ...(tokenHash ? { token_hash: tokenHash } : { code }), next: nextPath })); }
    catch (error) { setMessage(problem(error)); setBusy(false); }
  }

  return <div className="auth-form">
    {message && <p className="auth-error" role="alert">{message}</p>}
    <button type="button" onClick={confirm} disabled={busy}>{busy ? "Checking your link…" : "Continue"}</button>
    {message && <Link href={withNext("/auth/forgot-password", nextPath)}>Email me a new link</Link>}
  </div>;
}

export function PasswordForm({ nextPath }: { nextPath: Next }) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage("");
    try { window.location.replace(await postAuth("/api/v1/auth/password", { password, next: nextPath })); }
    catch (error) { setMessage(problem(error)); setBusy(false); }
  }

  return <form className="auth-form" onSubmit={submit}>
    <label htmlFor="skycar-new-password">New password
      <input id="skycar-new-password" name="new-password" type={visible ? "text" : "password"} autoComplete="new-password"
        aria-describedby="skycar-password-hint" required minLength={10} maxLength={72} value={password}
        onChange={event => setPassword(event.target.value)} disabled={busy} />
    </label>
    <p className="auth-help" id="skycar-password-hint">At least 10 characters. A few random words work well.</p>
    <button className="auth-secondary" type="button" aria-pressed={visible} onClick={() => setVisible(value => !value)}>{visible ? "Hide password" : "Show password"}</button>
    {message && <p className="auth-error" role="alert">{message}</p>}
    <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save password and continue"}</button>
    <p className="auth-help"><Link href={withNext("/auth/forgot-password", nextPath)}>Email me a new link</Link></p>
  </form>;
}

"use client";
// The second step of a technician's sign-in: a code we text them (docs/TECHNICIAN_PHONES.md).
import { useEffect, useState } from "react";
import { authCall } from "./auth-entry";

type Waiting = { phone: string; practice: boolean; request: { status: string; note: string | null } | null };
const PATH = "/api/v1/auth/text-code";

export function TextCodeForm({ flow, nextPath }: { flow?: string; nextPath?: string | string[] }) {
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [sent, setSent] = useState(false);
  const [practice, setPractice] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setMessage("");
    try { await action(); } catch (error) { setMessage(error instanceof Error ? error.message : "Something went wrong. Please try again."); }
    setBusy(false);
  }
  const show = (answer: Record<string, unknown>) => {
    if (answer.step === "done") { window.location.reload(); return; }
    if (answer.step !== "code" || typeof answer.phone !== "string") throw new Error("Skycar returned an unreadable response. Please try again.");
    setWaiting(answer as unknown as Waiting);
  };
  const load = async () => show(await authCall(PATH, "GET"));
  useEffect(() => { queueMicrotask(() => void run(load)); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the page opens

  const send = () => run(async () => {
    const { practice_code } = await authCall(PATH, "POST", { action: "send" });
    setPractice(typeof practice_code === "string" ? practice_code : ""); setCode(""); setSent(true);
  });
  const check = () => run(async () => {
    const { redirectTo } = await authCall(PATH, "PUT", { code, remember, flow, next: nextPath });
    if (typeof redirectTo !== "string") throw new Error("Skycar returned an unreadable response. Please try again.");
    window.location.replace(redirectTo);
  });
  const ask = (phone: string) => run(async () => { show(await authCall(PATH, "POST", { action: "new-number", phone })); setLost(false); });

  const alert = message && <p className="auth-error" role="alert">{message}</p>;
  if (!waiting) return <div className="auth-form">{message ? <>{alert}<button type="button" onClick={() => void run(load)}>Try again</button></> : <p role="status">Checking your sign-in…</p>}</div>;
  if (lost) return <form className="auth-form" onSubmit={event => { event.preventDefault(); void ask(String(new FormData(event.currentTarget).get("phone"))); }}>
    <h2>Use a new number</h2>
    <p>Tell us your new mobile number. Skycar checks with you that it’s really yours, then you can sign in with it.</p>
    <label>New mobile number<input name="phone" type="tel" autoComplete="tel" required maxLength={20} disabled={busy} /></label>
    {alert}
    <button type="submit" disabled={busy}>{busy ? "Sending…" : "Ask Skycar to change it"}</button>
    <button type="button" className="auth-secondary" onClick={() => { setLost(false); setMessage(""); }}>Back</button>
  </form>;
  return <form className="auth-form" onSubmit={event => { event.preventDefault(); void (sent ? check() : send()); }}>
    {waiting.request?.status === "pending" && <p role="status"><strong>Skycar is checking your new number.</strong> Once it’s changed, sign in again and we’ll text the code there.</p>}
    {waiting.request?.status === "declined" && <p role="status"><strong>We couldn’t change your number.</strong> {waiting.request.note}</p>}
    <p>{sent && !practice ? "We’ve texted" : "We’ll text"} a code to <strong>{waiting.phone}</strong>.</p>
    {sent && <>
      {practice && <p className="auth-practice" role="status">Practice only, no text was sent. Your code is <strong>{practice}</strong></p>}
      <label htmlFor="skycar-text-code">6-digit code
        <input id="skycar-text-code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={7} value={code} onChange={event => setCode(event.target.value)} disabled={busy} />
      </label>
      <label className="auth-check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={busy} /> Remember this phone, so next time the password is enough</label>
    </>}
    {alert}
    <button type="submit" disabled={busy}>{sent ? busy ? "Checking…" : "Continue" : busy ? "Sending…" : "Text me a code"}</button>
    {sent && <button type="button" className="auth-secondary" onClick={() => void send()} disabled={busy}>Send a new code</button>}
    <button type="button" className="auth-text-button" onClick={() => { setLost(true); setMessage(""); }} disabled={busy}>I don’t have this number any more</button>
  </form>;
}

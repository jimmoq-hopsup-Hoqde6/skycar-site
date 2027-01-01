"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { authCall, withNext } from "./auth-entry";
import { TextCodeForm } from "./text-code";

type Step = "loading" | "text" | "code" | "setup" | "email" | "signed-out" | "failed";
type Phone = { factor: string; secret: string; link: string; picture: string };

const problem = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Please try again.";

export function TwoStepForm({ flow, nextPath }: { flow?: string; nextPath?: string | string[] }) {
  const [step, setStep] = useState<Step>("loading");
  const [phone, setPhone] = useState<Phone | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const { step: now } = await authCall("/api/v1/auth/two-step", "GET");
      if (now === "done") { window.location.replace(typeof nextPath === "string" && /^\/(?:operations|technician)\//.test(nextPath) ? nextPath : "/operations/care"); return; }
      setMessage(""); setStep(now === "text" || now === "code" || now === "setup" || now === "email" ? now : "failed");
    } catch (error) {
      const status = (error as { status?: number }).status;
      setMessage(problem(error)); setStep(status === 401 || status === 403 ? "signed-out" : "failed");
    }
  }, [nextPath]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  async function start() {
    if (busy) return;
    setBusy(true); setMessage("");
    try { setPhone(await authCall("/api/v1/auth/two-step", "POST", {}) as Phone); }
    catch (error) { setMessage(problem(error)); }
    setBusy(false);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const { redirectTo } = await authCall("/api/v1/auth/two-step", "PUT", { code, factor: phone?.factor, flow, next: nextPath });
      if (typeof redirectTo !== "string") throw new Error("Skycar returned an unreadable response. Please try again.");
      window.location.replace(redirectTo);
    } catch (error) { setCode(""); setMessage(problem(error)); setBusy(false); }
  }

  const alert = message && <p className="auth-error" role="alert">{message}</p>;
  if (step === "loading") return <div className="auth-form"><p role="status">Checking your sign-in…</p></div>;
  if (step === "signed-out") return <div className="auth-form">{alert}<Link href={withNext("/auth/sign-in", nextPath)}>Sign in</Link></div>;
  if (step === "failed") return <div className="auth-form">{alert}<button type="button" onClick={() => void load()}>Try again</button></div>;
  if (step === "text") return <TextCodeForm flow={flow} nextPath={nextPath} />;
  if (step === "email") return <div className="auth-form">
    <h2>First, show it’s you</h2>
    <p>We’ll email you a link. Open it, choose a new password, and you’ll come back here to set up your phone.</p>
    <Link href={withNext("/auth/forgot-password", "/auth/two-step")}>Email me a link</Link>
  </div>;
  if (step === "setup" && !phone) return <div className="auth-form">
    <h2>Set up your phone</h2>
    <p>You need an app that makes sign-in codes, such as Passwords on iPhone or Google Authenticator.</p>
    {alert}
    <button type="button" onClick={() => void start()} disabled={busy}>{busy ? "Getting ready…" : "Set up my phone"}</button>
  </div>;
  return <form className="auth-form" onSubmit={submit}>
    {phone && <>
      <h2>Add Skycar to your codes app</h2>
      <p>On this phone, <a href={phone.link}>open your codes app</a>. Or scan this picture with another phone.</p>
      <Image className="auth-code-picture" src={phone.picture} alt="Picture to scan with your codes app" width={200} height={200} unoptimized />
      <p>If neither works, type this key into the app: <strong>{phone.secret}</strong></p>
      <p className="auth-help">Keep this key private. Skycar won’t show it again.</p>
    </>}
    <label htmlFor="skycar-phone-code">6-digit code from your codes app
      <input id="skycar-phone-code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={7}
        value={code} onChange={event => setCode(event.target.value)} disabled={busy} />
    </label>
    {alert}
    <button type="submit" disabled={busy}>{busy ? "Checking…" : "Continue"}</button>
    {!phone && <p className="auth-help">Lost your phone? Whoever looks after Skycar’s database can remove the old one, so you can set up a new one.</p>}
  </form>;
}

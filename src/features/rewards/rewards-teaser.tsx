"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { EARLY_ACCESS_WORDING, TEASER_LINE } from "@/domain/rewards/teaser.mjs";
import "./rewards-teaser.css";

const FAILED = "We couldn’t save your email. Check your connection and try again.";

/** "Rewards coming soon" on the first page. It says nothing about what the rewards are, because that isn't decided. */
export function RewardsTeaser() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [joined, setJoined] = useState(false);
  const done = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (joined) done.current?.focus(); }, [joined]);

  async function join(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setProblem("");
    try {
      // Safe to send again: an email is only kept once.
      const reply = await fetch("/api/v1/early-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }), signal: AbortSignal.timeout(20000) });
      if (reply.ok) setJoined(true);
      else setProblem((await reply.json().catch(() => null))?.error?.message ?? FAILED);
    } catch { setProblem(FAILED); }
    setBusy(false);
  }

  return <section className="rewards-teaser" aria-labelledby="rewards-title">
    <div><p className="eyebrow">REWARDS COMING SOON</p><h2 id="rewards-title">{TEASER_LINE}</h2>
      <p>We’re working on rewards for Skycar customers. Leave your email and you’ll be the first to know.</p></div>
    {joined ? <p className="rewards-joined" role="status" tabIndex={-1} ref={done}><strong>You’re on the list.</strong> We’ll email you when rewards start.</p>
      : <form onSubmit={join}>
        <label htmlFor="rewards-email">Email</label>
        <div><input id="rewards-email" name="email" type="email" autoComplete="email" inputMode="email" required maxLength={320}
          aria-describedby="rewards-consent" value={email} onChange={event => setEmail(event.target.value)} disabled={busy}/>
          <button type="submit" disabled={busy}>{busy ? "Saving…" : "Tell me first"}</button></div>
        {problem && <p className="rewards-problem" role="alert">{problem}</p>}
        <p id="rewards-consent" className="rewards-consent">{EARLY_ACCESS_WORDING} <Link href="/privacy">Privacy</Link></p>
      </form>}
  </section>;
}

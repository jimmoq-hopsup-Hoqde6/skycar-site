"use client";
// The technician's Pay page (docs/TECHNICIAN_PAY.md): money on its way and money sent, job by job, then the bank account.
// Setup (#54, D-013): a Stripe account is paid automatically once the customer confirms the work. Stripe collects ID and bank
// details; Skycar never sees them.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppIcon } from "@/components/app-icon";
import { payOverview, type PaidJob } from "@/domain/technician/pay.mjs";
import { api, date, JourneyApiError } from "@/features/care/journey/types";
import { TechnicianNav } from "./nav";
import { InstantPayout } from "./instant-payout";
import { Reserve } from "./reserve";
import { dollars, usePay } from "./use-pay";
import "./inbox.css";
import "./jobs-home.css";

type Status = { state: "not_started" } | { state: "in_progress" | "ready"; gst_registered: boolean };
function readStatus(value: unknown): Status {
  const s = value as Record<string, unknown> | null;
  if (s && s.state === "not_started") return { state: "not_started" };
  if (s && (s.state === "in_progress" || s.state === "ready") && typeof s.gst_registered === "boolean") return { state: s.state, gst_registered: s.gst_registered };
  throw new Error("We could not verify your payout setup.");
}

export function TechnicianPayouts() {
  const [status, setStatus] = useState<Status | null>(null);
  const [gst, setGst] = useState<"yes" | "no" | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const load = useCallback(async () => {
    try { const next = readStatus((await api("/api/v1/technician/payouts")).data); setStatus(next); if (next.state !== "not_started") setGst(next.gst_registered ? "yes" : "no"); setError(""); setSignedOut(false); }
    catch (caught) { setSignedOut(caught instanceof JourneyApiError && [401, 403].includes(caught.status)); setError(caught instanceof Error ? caught.message : "We could not load your payout setup."); }
  }, []);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("setup")) { url.searchParams.delete("setup"); window.history.replaceState(null, "", url.pathname + url.search); }
    queueMicrotask(() => void load());
  }, [load]);

  async function start(event: React.FormEvent) {
    event.preventDefault(); if (!gst) return;
    setBusy(true); setError("");
    try {
      const { data } = await api("/api/v1/technician/payouts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gst_registered: gst === "yes" }) });
      if (typeof data?.url !== "string" || !data.url.startsWith("https://connect.stripe.com/")) throw new Error("We could not open Stripe. Please try again.");
      window.location.assign(data.url);
    } catch (caught) { setBusy(false); setError(caught instanceof JourneyApiError || caught instanceof Error ? caught.message : "We could not open Stripe. Please try again."); }
  }

  // Stripe keeps the bank details, so they can only be changed there.
  async function openStripe() {
    setBusy(true); setError("");
    try {
      const { data } = await api("/api/v1/technician/payouts/instant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ open: "stripe" }) });
      if (typeof data?.url !== "string" || !data.url.startsWith("https://connect.stripe.com/")) throw new Error("We could not open Stripe. Please try again.");
      window.location.assign(data.url);
    } catch (caught) { setBusy(false); setError(caught instanceof Error ? caught.message : "We could not open Stripe. Please try again."); }
  }

  const ready = status?.state === "ready";
  const setup = status && <>
      <p>Customers pay Skycar when their booking is confirmed, and Skycar holds the money. Once you’ve recorded the work and the job is finished, Skycar pays you automatically: your full quoted price, plus GST if you’re GST-registered.</p>
      {ready ? <><p>Payouts go to the bank account you gave Stripe. {status.gst_registered ? "You’re paid GST on your price." : "You’re paid your price without GST."} To change your GST answer, contact Skycar.</p>
        <button type="button" disabled={busy} onClick={() => void openStripe()}>{busy ? "Opening Stripe…" : "Change my bank details"}</button><p className="technician-note">This opens your own page at Stripe. Skycar never sees your bank details.</p></>
      : <form onSubmit={start}>
        <fieldset disabled={busy}>
          <legend>Are you registered for GST?</legend>
          <label className="technician-check"><input type="radio" name="gst" value="yes" checked={gst === "yes"} onChange={() => setGst("yes")} required /> Yes, I’m registered for GST</label>
          <label className="technician-check"><input type="radio" name="gst" value="no" checked={gst === "no"} onChange={() => setGst("no")} /> No, I’m not registered for GST</label>
          <p className="technician-note">Next, Stripe asks for your ID and the bank account for your payouts. Skycar never sees these details.</p>
          <button type="submit" disabled={!gst || busy}>{busy ? "Opening Stripe…" : status.state === "in_progress" ? "Continue payout setup with Stripe" : "Set up payouts with Stripe"}</button>
        </fieldset>
      </form>}</>;
  return <main className="technician-shell is-work">
    <TechnicianNav current="/technician/payouts" />
    <header className="work-bar"><h1>Your pay</h1></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{signedOut && <Link href="/auth/sign-in?next=%2Ftechnician%2Fpayouts">Sign in as a technician</Link>}</section>}
    {!status && !error && <p role="status">Opening your pay…</p>}
    {status && !ready && <section className="technician-panel"><h2>Get set up to be paid</h2>{setup}</section>}
    {!signedOut && (status || error) && <Money />}
    {ready && <InstantPayout />}
    {ready && <details className="pay-setup"><summary>Bank account and GST</summary><div>{setup}</div></details>}
    <Reserve />
  </main>;
}

const SHOWN = 10;
/** What Skycar holds for them, the jobs it comes from and what has been sent. An unpaid booking is never counted as money on its way. */
function Money() {
  const { pay, failed, retry } = usePay(null);
  const [all, setAll] = useState(false);
  if (!pay) return failed ? <section className="technician-error" role="alert"><p>Your jobs and amounts couldn’t be loaded just now.</p><button type="button" onClick={retry}>Try again</button></section> : <p role="status">Adding up your jobs…</p>;
  const { held_cents, held, coming, sent } = payOverview(pay);
  const each = [pay.gst ? "GST included" : "", pay.reserve_percent ? `after the ${pay.reserve_percent}% kept for your warranty reserve` : ""].filter(Boolean).join(", ");
  return <>
    <section className={`pay-card ${held ? "" : "is-empty"}`} aria-label="On its way to you">{held
      ? <><p>On its way to you</p><strong>{dollars(held_cents)}</strong><small>{held === 1 ? "1 job is" : `${held} jobs are`} paid for{each && ` (${each})`}. Skycar holds the money and sends it once the customer signs off the finished job.</small></>
      : <p>No money on its way right now. When a customer books you and pays, you see it here.</p>}</section>
    {coming.length > 0 && <section aria-labelledby="coming-title"><h2 id="coming-title" className="home-title">Coming up</h2><ul className="home-list">{coming.map(job => <Job key={job.id} job={job} note={job.paid === "waiting" ? "Not paid by the customer yet" : job.kind === "done" ? "Finished, waiting for the customer’s sign-off" : job.kind === "started" ? "Work started" : ""} />)}</ul></section>}
    {sent.length > 0 && <section aria-labelledby="sent-title"><h2 id="sent-title" className="home-title">Sent to you</h2><ul className="home-list">{(all ? sent : sent.slice(0, SHOWN)).map(job => <Job key={job.id} job={job} note="" sent />)}</ul>
      {!all && sent.length > SHOWN && <p><button type="button" onClick={() => setAll(true)}>Show earlier jobs</button></p>}
      <p className="pay-note">It usually reaches your bank a couple of business days after the customer’s sign-off.</p></section>}
  </>;
}

const Job = ({ job, note, sent }: { job: PaidJob; note: string; sent?: boolean }) => <li><Link href={`/technician/jobs/${job.id}`}><span className="home-lead"><AppIcon name={sent ? "check" : "calendar"} /></span>
  <span className="home-what"><strong>{job.vehicle ?? "Skycar job"}</strong><span>{date(job.starts_at).split(', ')[0]}{job.place && ` · ${job.place}`}</span>{note && <span className="home-labels">{note}</span>}</span>
  <strong className="home-amount">{dollars(job.pay_cents)}</strong><i aria-hidden="true">›</i></Link></li>;

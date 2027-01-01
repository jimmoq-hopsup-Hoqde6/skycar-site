"use client";
// Technician payout setup (#54, D-013): connect a Stripe account to be paid automatically once the
// customer confirms the work. Stripe collects ID and bank details; Skycar never sees them.
import { useCallback, useEffect, useState } from "react";
import { api, JourneyApiError } from "@/features/care/journey/types";
import { TechnicianNav } from "./nav";
import { InstantPayout } from "./instant-payout";
import { Reserve } from "./reserve";
import "./inbox.css";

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
  const load = useCallback(async () => {
    try { const next = readStatus((await api("/api/v1/technician/payouts")).data); setStatus(next); if (next.state !== "not_started") setGst(next.gst_registered ? "yes" : "no"); setError(""); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "We could not load your payout setup."); }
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

  return <main className="technician-shell">
    <TechnicianNav current="/technician/payouts" />
    <section className="technician-panel">
      <p className="technician-eyebrow">PAYOUTS</p>
      <h1>{status?.state === "ready" ? "You’re set up to get paid" : "Get paid for your Skycar jobs"}</h1>
      <p>Customers pay Skycar when their booking is confirmed, and Skycar holds the money. Once you’ve recorded the work and the job is finished, Skycar pays you automatically: your full quoted price, plus GST if you’re GST-registered.</p>
      {error && <p className="technician-error" role="alert">{error}</p>}
      {!status && !error && <p role="status">Checking your payout setup…</p>}
      {status?.state === "ready" && <p className="technician-note">Payouts go to the bank account you gave Stripe. {status.gst_registered ? "You’re paid GST on your price." : "You’re paid your price without GST."} To change your GST answer, contact Skycar.</p>}
      {status?.state === "ready" && <><button type="button" disabled={busy} onClick={() => void openStripe()}>{busy ? "Opening Stripe…" : "Change my bank details"}</button><p className="technician-note">This opens your own page at Stripe. Skycar never sees your bank details.</p></>}
      {status && status.state !== "ready" && <form onSubmit={start}>
        <fieldset disabled={busy}>
          <legend>Are you registered for GST?</legend>
          <label className="technician-check"><input type="radio" name="gst" value="yes" checked={gst === "yes"} onChange={() => setGst("yes")} required /> Yes, I’m registered for GST</label>
          <label className="technician-check"><input type="radio" name="gst" value="no" checked={gst === "no"} onChange={() => setGst("no")} /> No, I’m not registered for GST</label>
          <p className="technician-note">Next, Stripe asks for your ID and the bank account for your payouts. Skycar never sees these details.</p>
          <button type="submit" disabled={!gst || busy}>{busy ? "Opening Stripe…" : status.state === "in_progress" ? "Continue payout setup with Stripe" : "Set up payouts with Stripe"}</button>
        </fieldset>
      </form>}
    </section>
    {status?.state === "ready" && <InstantPayout />}
    <Reserve />
  </main>;
}

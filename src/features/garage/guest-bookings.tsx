"use client";

// Bookings sent without an account, for the signed-in person whose confirmed email is on them (docs/GUEST_GARAGE.md).
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { date } from "@/domain/care/when.mjs";
import { readSent } from "@/features/care/sent-requests";
import { api, JourneyApiError } from "@/features/care/journey/types";
import { requestAuthEmail, withNext } from "@/features/auth/auth-entry";
import { AddScannedCar } from "./add-scanned-car";
import "./guest-bookings.css";

type Waiting = { id: string; vehicle: string; service: "repair" | "cleaning"; created_at: string };
export type AddedBooking = Waiting & { vehicle_id: string | null; journey_state: string; completion_review_state: string | null; payment_due: boolean; new_messages: boolean };
type Bookings = { waiting: Waiting[]; added: AddedBooking[] };
const PATH = "/api/v1/garage/guest-bookings";

async function load(signal?: AbortSignal): Promise<Bookings & { account: string }> {
  const { data, account } = await api(PATH, { signal });
  if (!account || !Array.isArray(data?.waiting) || !Array.isArray(data.added)) throw new Error("Unsupported bookings response");
  return { ...data, account };
}
const post = (path: string, body: unknown) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const answer = (id: string, mine: boolean, account: string, phone?: string) => post(PATH, { id, mine, account, phone });

/**
 * A booking sent from this phone goes in by itself. One from another phone needs the phone number on it too, because anyone can mistype an email.
 * `onLoaded` runs after each answer, also when there is none: the page can then show the rest.
 */
export function GuestBookings({ onLoaded, onAdded }: { onLoaded?: (added: AddedBooking[]) => void; onAdded?: () => void }) {
  const [state, setState] = useState<Awaited<ReturnType<typeof load>> | null>(null);
  const [done, setDone] = useState<{ booking: Waiting; mine: boolean; here?: boolean }[]>([]);
  const [asking, setAsking] = useState(""), [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(""), [problem, setProblem] = useState("");
  const tell = useRef({ onLoaded, onAdded });
  useEffect(() => { tell.current = { onLoaded, onAdded }; });

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const found = await load(signal);
    if (!signal?.aborted) { setState(found); tell.current.onLoaded?.(found.added); }
    return found;
  }, []);
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    void (async () => {
      try {
        const found = await load(signal), here = new Set(readSent().map(item => item.id));
        const own = found.waiting.filter(item => here.has(item.id));
        let added = false;
        for (const booking of own) {
          if (signal.aborted) return;
          // If it fails, it stays on the list with its button.
          try { await post(`/api/v1/care/journey/${booking.id}/garage`, { account: found.account }); added = true; if (!signal.aborted) setDone(current => [...current, { booking, mine: true, here: true }]); } catch { /* asked below */ }
        }
        if (signal.aborted) return;
        if (added) { await refresh(signal); if (!signal.aborted) tell.current.onAdded?.(); }
        else { setState(found); tell.current.onLoaded?.(found.added); }
      } catch { if (!signal.aborted) tell.current.onLoaded?.([]); }
    })();
    return () => controller.abort();
  }, [refresh]);

  const ask = (id: string) => { setAsking(id); setPhone(""); setProblem(""); };
  async function choose(booking: Waiting, mine: boolean) {
    if (!state || busy) return;
    setBusy(booking.id); setProblem("");
    try {
      await answer(booking.id, mine, state.account, mine ? phone : undefined);
      setAsking(""); setPhone("");
      setDone(current => [...current.filter(item => item.booking.id !== booking.id), { booking, mine }]);
      setState(current => current && { ...current, waiting: current.waiting.filter(item => item.id !== booking.id) });
      if (mine) { await refresh().catch(() => { /* the page's own refresh follows */ }); tell.current.onAdded?.(); }
    } catch (error) {
      setProblem(error instanceof JourneyApiError && error.status === 404 ? "This booking isn’t available any more. Refresh the page." : error instanceof JourneyApiError && error.status === 409 ? error.message : "We couldn’t save that. Please try again.");
    } finally { setBusy(""); }
  }

  const waiting = state?.waiting ?? [];
  if (!waiting.length && !done.length) return null;
  return <section className="guest-bookings" aria-labelledby={waiting.length ? "guest-bookings" : undefined} aria-label={waiting.length ? undefined : "Your booking"}>
    {/* Sent from this phone: the page already has a link to it. */}
    {done.map(({ booking, mine, here }) => <p key={booking.id} role="status">{here ? <>✓ Your booking for {booking.vehicle} is in your Garage.</> : mine
      ? <>✓ Your booking for {booking.vehicle} is in your Garage. <Link href={`/care/journey/${encodeURIComponent(booking.id)}`}>Open booking</Link></>
      : <>We won’t show that booking again. <button type="button" disabled={!!busy} onClick={() => { setDone(current => current.filter(item => item.booking.id !== booking.id)); setState(current => current && { ...current, waiting: [booking, ...current.waiting] }); ask(booking.id); }}>It is mine</button></>}</p>)}
    {waiting.length > 0 && <>
      <h2 id="guest-bookings">{waiting.length > 1 ? "Are these yours?" : "Is this yours?"}</h2>
      <p>Booked with your email, without signing in.</p>
      <ul>{waiting.map(booking => <li key={booking.id}>
        <span><strong>{booking.vehicle}</strong><small>{booking.service === "cleaning" ? "Cleaning" : "Repair"} · sent {date(booking.created_at)}</small></span>
        <span className="guest-bookings-choice"><button type="button" className="primary-button" disabled={!!busy} aria-label={`Add ${booking.vehicle} to my Garage`} aria-expanded={asking === booking.id} onClick={() => ask(booking.id)}>Add to my Garage</button>
          <button type="button" className="secondary-button" disabled={!!busy} aria-label={`${booking.vehicle} is not mine`} onClick={() => void choose(booking, false)}>Not mine</button></span>
        {asking === booking.id && <form onSubmit={event => { event.preventDefault(); void choose(booking, true); }}>
          <label>The phone number you booked with<input type="tel" inputMode="tel" autoComplete="tel" required minLength={8} maxLength={24} autoFocus value={phone} disabled={!!busy} onChange={event => setPhone(event.target.value)}/></label>
          <small>So nobody else can open your booking.</small>
          <button type="submit" className="primary-button" disabled={!!busy}>{busy === booking.id ? "Saving…" : "Confirm"}</button>
        </form>}
      </li>)}</ul></>}
    {problem && <p role="alert">{problem}</p>}
  </section>;
}

/** After a booking is sent without a Garage car: where it is kept, and how to open it. */
export function KeepInGarage({ id, email, accountsOpen, className }: { id: string; email: string; accountsOpen: boolean; className?: string }) {
  const [who, setWho] = useState<"checking" | "added" | "signed_in" | "signed_out">("checking");
  const [link, setLink] = useState<"idle" | "sending" | "sent">("idle");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(found => { if (!controller.signal.aborted) setWho(found.added.some(item => item.id === id) ? "added" : "signed_in"); })
      .catch(error => { if (!controller.signal.aborted) setWho(error instanceof JourneyApiError && error.status === 401 ? "signed_out" : "signed_in"); });
    return () => controller.abort();
  }, [id]);
  if (who === "checking") return null;
  if (who === "added") return <section className="garage-offer"><strong>It’s in your Garage</strong><p>Your car and this booking are together there. Your invoice joins them after the job.</p><Link className={className} href="/garage">Open my Garage</Link></section>;
  // Signed in, but another email was typed: the car can still be added on its own.
  if (who === "signed_in" || !accountsOpen || !email) return <AddScannedCar accountsOpen={accountsOpen} className={className}/>;
  async function send() {
    setLink("sending"); setProblem("");
    try { await requestAuthEmail("/api/v1/auth/sign-up", { email, next: "/garage" }); setLink("sent"); }
    catch (error) { setProblem(error instanceof Error ? error.message : "We couldn’t send your email just now. Please try again shortly."); setLink("idle"); }
  }
  if (link === "sent") return <section className="garage-offer" role="status"><strong>Check your email</strong><p>We’ve sent a link to {email}. Open it, choose a password, and your Garage is there. Nothing after a few minutes? Check your junk folder.</p></section>;
  return <section className="garage-offer"><strong>Keep it all in your Garage</strong>
    <p>We’ve kept this booking for you. Confirm your email to open it on any phone, with your car, your technician and your invoice in one place.</p>
    <button type="button" className={className} disabled={link === "sending"} onClick={() => void send()}>{link === "sending" ? "Sending…" : "Email me a link to my Garage"}</button>
    {problem && <p role="alert">{problem}</p>}
    <p>Have an account? <Link href={withNext("/auth/sign-in", "/garage")}>Sign in</Link></p></section>;
}

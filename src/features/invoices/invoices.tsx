"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { invoiceDate, invoiceTitle, type InvoiceSummary } from "@/domain/care/invoice.mjs";
import { api, JourneyApiError, money } from "@/features/care/journey/types";
import "./invoices.css";

function InvoiceList({ invoices, href }: { invoices: InvoiceSummary[]; href: (invoice: InvoiceSummary) => string }) {
  return <ul className="invoice-list">{invoices.map(invoice => {
    const name = `${invoiceTitle(invoice.kind, invoice.gst)} ${invoice.number}`;
    return <li key={invoice.id}>
      <span>{name}<small>{invoiceDate(invoice.issued_at)} · {invoice.kind === "adjustment" ? `${money(invoice.total_cents)} refunded` : money(invoice.total_cents)}</small></span>
      <a href={href(invoice)} aria-label={`Download ${name} as a PDF`}>Download PDF</a>
    </li>;
  })}</ul>;
}

/** On the booking. A guest who is signed in can keep the invoice in their Garage. */
export function BookingInvoices({ id, account, invoices, guest, focus = false, onSaved }: { id: string; account: string; invoices: InvoiceSummary[]; guest: boolean; focus?: boolean; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [signIn, setSignIn] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  // Straight after the customer signs off the work, bring the invoice to them (D-023).
  useEffect(() => {
    if (!focus) return;
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [focus]);
  async function save() {
    setBusy(true); setError(""); setSignIn(false);
    try {
      const result = await api(`/api/v1/care/journey/${id}/invoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (result.account === account) await onSaved();
    } catch (caught) {
      if (caught instanceof JourneyApiError && caught.status === 401) setSignIn(true);
      else setError(caught instanceof JourneyApiError && caught.status === 409 ? "This invoice is already in another Garage."
        : caught instanceof JourneyApiError && caught.status === 403 ? "Use a customer account to keep this invoice in a Garage." : "We couldn’t save it. Please try again.");
    } finally { setBusy(false); }
  }
  return <section className="journey-panel" aria-labelledby="booking-invoices">
    <h2 id="booking-invoices" ref={title} tabIndex={-1}>{invoices.length > 1 ? "Your invoices" : "Your invoice"}</h2>
    <InvoiceList invoices={invoices} href={invoice => `/api/v1/care/journey/${id}/invoice?invoice=${invoice.id}`}/>
    {guest && (invoices.every(invoice => invoice.saved) ? <p className="care-help">Saved in your <Link href="/garage">Garage</Link>.</p>
      : <button className="journey-text-button" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save to my Garage"}</button>)}
    {signIn && <p role="status">To keep it in your Garage, <Link href={`/auth/sign-in?next=${encodeURIComponent(`/care/journey/${id}`)}`}>sign in</Link> first, then save it here.</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

/** The Garage's Invoices section, newest first for each car. Mounted once per verified account. */
export function GarageInvoices({ accountId }: { accountId: string }) {
  const [state, setState] = useState<{ on: boolean; invoices: InvoiceSummary[] } | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api("/api/v1/garage/invoices", { signal: controller.signal }).then(({ data, account }) => {
      if (controller.signal.aborted) return;
      setState(data.on || data.invoices.length ? (account === accountId ? data : "failed") : null);
    }).catch(() => { if (!controller.signal.aborted) setState("failed"); });
    return () => controller.abort();
  }, [accountId, attempt]);
  if (!state) return null;
  const byCar = new Map<string, InvoiceSummary[]>();
  if (state !== "failed") for (const invoice of state.invoices) {
    const car = invoice.vehicle_id ?? invoice.vehicle ?? "";
    byCar.set(car, [...byCar.get(car) ?? [], invoice]);
  }
  const cars = [...byCar];
  return <section className="garage-invoices" aria-labelledby="garage-invoices">
    <h2 id="garage-invoices">Invoices</h2>
    {state === "failed" ? <p role="alert">We couldn’t load your invoices. <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Try again</button></p>
      : !cars.length ? <p>When you sign off a job, its invoice appears here.</p>
      : cars.map(([car, invoices]) => <div key={car}><h3>{invoices[0].vehicle ?? "Other"}</h3><InvoiceList invoices={invoices} href={invoice => `/api/v1/garage/invoices/${invoice.id}`}/></div>)}
  </section>;
}

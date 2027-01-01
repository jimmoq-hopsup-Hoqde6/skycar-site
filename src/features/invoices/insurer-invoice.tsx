"use client";
// The itemised invoice a customer gives to their insurer, or whoever pays them back (docs/INVOICES.md).
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { invoiceDate } from "@/domain/care/invoice.mjs";
import { readInsurerInvoice, type InsurerInvoice } from "@/domain/care/insurer-invoice.mjs";
import { api, JourneyApiError } from "@/features/care/journey/types";
import "./invoices.css";

export function InsurerInvoicePanel({ id, account, revision, staff }: { id: string; account: string; revision: number; staff: boolean }) {
  const url = `/api/v1/care/journey/${id}/insurer-invoice`;
  const [view, setView] = useState<InsurerInvoice | null>(null);
  const [failed, setFailed] = useState(false), [busy, setBusy] = useState(""), [message, setMessage] = useState({ at: "", text: "", failed: false }), [editing, setEditing] = useState(false);
  // One email per press: a repeated try to the same address keeps its key, so it never arrives twice.
  const attempt = useRef({ email: "", key: "" });
  const show = useCallback((result: { data: unknown; account: string | null }) => {
    if (result.account !== account) throw new JourneyApiError("Your account changed. Refresh before continuing.", 403, false);
    setView(readInsurerInvoice(result.data)); setFailed(false);
  }, [account]);
  const load = useCallback((signal?: AbortSignal) => api(url, { signal }).then(result => { if (!signal?.aborted) show(result); }).catch(() => { if (!signal?.aborted) setFailed(true); }), [url, show]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, revision]);

  async function send(name: string, body: Record<string, unknown>, done: string) {
    setBusy(name); setMessage({ at: "", text: "", failed: false });
    try {
      show(await api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      setMessage({ at: name, text: done, failed: false });
      return true;
    } catch (caught) { setMessage({ at: name, text: caught instanceof Error ? caught.message : "We’re not sure that went through. Please try again.", failed: true }); return false; }
    finally { setBusy(""); }
  }
  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await send("details", { action: "details", claim_number: form.get("claim_number"), registration: form.get("registration") }, "Saved. It’s on your itemised invoice now.")) setEditing(false);
  }
  async function email(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, to = String(new FormData(form).get("email")).trim().toLowerCase();
    if (attempt.current.email !== to) attempt.current = { email: to, key: crypto.randomUUID() };
    if (await send("send", { action: "send", id: attempt.current.key, email: to }, `Sent to ${to}.`)) { attempt.current = { email: "", key: "" }; form.reset(); }
  }

  if (!view) return failed ? <section className="journey-panel"><h2>Claiming this back?</h2><p role="alert">We couldn’t load your itemised invoice. <button className="journey-text-button" type="button" onClick={() => void load()}>Try again</button></p></section> : null;
  const details = [view.claim_number && `Claim number ${view.claim_number}`, view.registration && `Number plate ${view.registration}`].filter(Boolean).join(" · ");
  // Beside the button that was pressed, where the customer is looking.
  const answer = (at: string) => message.at === at && message.text && <p role={message.failed ? "alert" : "status"}><strong>{message.text}</strong></p>;
  const sent = view.sends.filter(item => item.status === "sent");
  return <section className="journey-panel insurer-invoice" id="insurer-invoice" aria-labelledby="insurer-invoice-title">
    <h2 id="insurer-invoice-title">Claiming this back?</h2>
    <p>Get an itemised invoice with your before and after photos, for your insurer or the person who is paying you back.</p>
    <a className="care-entry-button" href={`${url}?download`}>Download itemised invoice</a>

    <h3>Labour, paint and parts</h3>
    {view.split_at ? <p>{view.technician} split the price on {invoiceDate(view.split_at)}. It’s on your itemised invoice.</p>
      : view.split_asked_at ? <p>We asked {view.technician} on {invoiceDate(view.split_asked_at)}. It appears on your itemised invoice once they answer. You can use the invoice as it is until then.</p>
      : view.can_split ? <><p>Insurers often want these shown separately. {view.technician} can add them.</p>
        {!staff && <button className="journey-text-button" type="button" disabled={!!busy} onClick={() => void send("ask", { action: "ask_split" }, "")}>{busy === "ask" ? "Asking…" : "Ask for the price split"}</button>}</>
      : <p>This job has one price for everything. If your insurer needs it split up, contact Skycar.</p>}
    {answer("ask")}

    <h3>Claim details</h3>
    {editing ? <form onSubmit={event => void saveDetails(event)}><fieldset disabled={!!busy}>
      <label className="care-field">Claim number<input name="claim_number" maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9 \/._\-]*" defaultValue={view.claim_number ?? ""} autoComplete="off" /></label>
      <label className="care-field">Number plate<input name="registration" maxLength={16} pattern="[A-Za-z0-9][A-Za-z0-9 \-]*" defaultValue={view.registration ?? ""} autoComplete="off" autoCapitalize="characters" /></label>
      <p className="care-help">Both are optional and only go on your itemised invoice. Your technician doesn’t see them.</p>
      <button className="care-entry-button" type="submit">{busy === "details" ? "Saving…" : "Save"}</button>
    </fieldset></form> : <><p>{details || "Add your claim number and number plate, so your insurer can match the invoice to your claim."}</p>
      {!staff && <button className="journey-text-button" type="button" onClick={() => { setMessage({ at: "", text: "", failed: false }); setEditing(true); }}>{details ? "Change" : "Add claim details"}</button>}</>}
    {answer("details")}

    {view.can_send && <><h3>Email it from Skycar</h3>
      <form onSubmit={event => void email(event)}><fieldset disabled={!!busy}>
        <label className="care-field">Their email address<input name="email" type="email" required maxLength={254} autoComplete="off" placeholder="claims@insurer.com.au" /></label>
        <p className="care-help">They get your itemised invoice with photos and your original invoice. These show your name, your car and what you paid. Replies go to you at {view.reply_to}.</p>
        <button className="care-entry-button" type="submit">{busy === "send" ? "Sending…" : "Send the invoice"}</button>
      </fieldset></form>{answer("send")}</>}
    {!!sent.length && <ul className="invoice-list">{sent.map((item, index) => <li key={index}><span>{item.email}<small>Sent {invoiceDate(item.created_at)}</small></span></li>)}</ul>}
  </section>;
}

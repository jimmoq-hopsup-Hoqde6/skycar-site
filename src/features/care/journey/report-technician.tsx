"use client";
// The customer tells Skycar about their technician's behaviour (D-065). Nothing of it shows on the technician's side, and the booking
// doesn't show later that a report was made.
import { useRef, useState, type FormEvent } from 'react';
import { DETAILS_MAX, REPORT_REASONS } from '@/domain/care/technician-report.mjs';
import { api, JourneyApiError, type Quote } from './types';
import './report-technician.css';

type Props = { id: string; account: string; quotes: Quote[]; selected: string | null };

export function ReportTechnician({ id, account, quotes, selected }: Props) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The answer got lost: only the very same report may be sent again.
  const [uncertain, setUncertain] = useState(false);
  const [sent, setSent] = useState(false);
  const attempt = useRef<{ key: string; body: string } | null>(null);
  const locked = useRef(false);
  // The chosen technician first. Anyone else who sent a price could have written in the chat too.
  const people = [...new Map(quotes.filter(quote => quote.expert_id).map(quote => [quote.expert_id!, quote.expert_name]))]
    .sort(([a], [b]) => Number(b === selected) - Number(a === selected));
  if (!people.length) return null;

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const form = new FormData(event.currentTarget);
    attempt.current ??= { key: crypto.randomUUID(), body: JSON.stringify({ expert_id: form.get('expert') ?? people[0][0], reason: form.get('reason'), details: String(form.get('details')).trim() }) };
    locked.current = true; setBusy(true); setError('');
    try {
      const result = await api(`/api/v1/care/journey/${id}/report-technician`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key }, body: attempt.current.body });
      if (result.account !== account) throw new JourneyApiError('Your account changed. Refresh before continuing.', 403, false);
      attempt.current = null; setUncertain(false); setSent(true);
    } catch (caught) {
      const retry = caught instanceof JourneyApiError ? caught.retryable : true;
      if (!retry) attempt.current = null;
      setUncertain(retry);
      setError(caught instanceof Error ? caught.message : 'We’re not sure that went through. Please try again.');
    } finally { locked.current = false; setBusy(false); }
  }

  const danger = <p className="report-danger"><strong>In danger?</strong> Call <a href="tel:000">000</a> now.</p>;
  if (sent) return <section className="journey-panel" aria-label="Report your technician"><h2>Skycar has your report</h2>
    <p role="status">Thank you for telling us. Skycar will read it and may contact you with the details on this booking.</p>
    <p>Only Skycar can see it. When you leave this page, it no longer shows here.</p>{danger}</section>;
  return <section className="journey-panel report-technician" aria-label="Report your technician"><details>
    <summary>Report your technician</summary>
    {danger}
    <p>Tell Skycar if a technician made you feel unsafe or uncomfortable, or asked for payment outside Skycar. Only Skycar sees this. Your technician isn’t told.</p>
    <form onSubmit={send}><fieldset disabled={busy || uncertain}>
      {people.length > 1 && <label className="care-field">Who is it about?<select name="expert" required defaultValue={selected ?? ''}>
        <option value="" disabled>Choose a technician</option>{people.map(([expert, name]) => <option key={expert} value={expert}>{name}</option>)}</select></label>}
      <label className="care-field">What happened?<select name="reason" required value={reason} onChange={event => setReason(event.target.value)}>
        <option value="" disabled>Choose one</option>{Object.entries(REPORT_REASONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
      <label className="care-field">{reason === 'other' ? 'Tell us what happened' : 'Anything you want to add (optional)'}<textarea name="details" rows={4} maxLength={DETAILS_MAX} minLength={reason === 'other' ? 3 : undefined} required={reason === 'other'} /></label>
    </fieldset>
      <p className="care-help">This doesn’t cancel your booking or change your payment.</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="care-entry-button" disabled={busy}>{busy ? 'Sending…' : uncertain ? 'Send again' : 'Send to Skycar'}</button>
    </form>
  </details></section>;
}

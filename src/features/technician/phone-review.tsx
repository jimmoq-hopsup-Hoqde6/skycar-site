"use client";
import { useState } from 'react';
import { date } from '@/features/care/journey/types';
import { showMobile } from '@/domain/technician/phone.mjs';
import { applicationApi } from './application-api';

type Request = { user_id: string; name: string; phone: string; proven: boolean; submitted_at: string; current: string | null; used_by: string | null };
export type PhoneQueue = { requests: Request[]; unchecked: { name: string; phone: string | null }[]; same_abn: Record<string, string[]> };
export async function loadPhoneQueue(): Promise<PhoneQueue> {
  const queue = await applicationApi('/api/v1/operations/technician-phones') as PhoneQueue | null;
  if (!queue || !Array.isArray(queue.requests) || queue.requests.some(item => typeof item?.user_id !== 'string' || typeof item.phone !== 'string') || !Array.isArray(queue.unchecked) || !queue.same_abn) throw new Error('The mobile numbers could not be loaded.');
  return queue;
}

/** Numbers two accounts want, and new numbers that wait for a call (D-062). */
export function PhoneReview({ queue, reload }: { queue: PhoneQueue; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function decide(item: Request, choice: object) {
    if (busy) return;
    setBusy(true); setError('');
    try { await applicationApi('/api/v1/operations/technician-phones', { user_id: item.user_id, phone: item.phone, ...choice }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    await reload(); setBusy(false);
  }
  if (!queue.requests.length && !queue.unchecked.length && !error) return null;
  return <section aria-labelledby="phone-review"><h2 id="phone-review">Mobile numbers</h2>
    {error && <p className="technician-error" role="alert">{error}</p>}
    {queue.requests.map(item => <article className="technician-panel" key={`${item.user_id}:${item.phone}`} aria-label={`Number from ${item.name}`}>
      <p className="technician-eyebrow">SENT {date(item.submitted_at)}</p><h3>{item.name}</h3>
      <dl className="application-details"><dt>New number</dt><dd><a href={`tel:${item.phone}`}>{showMobile(item.phone)}</a>{item.proven && ', confirmed with a code'}</dd>
        {item.current && <><dt>Number now</dt><dd>{showMobile(item.current)}</dd></>}
        {item.used_by && <><dt>Already used by</dt><dd><strong>{item.used_by}</strong></dd></>}</dl>
      <p>{item.used_by ? 'Is this the same person opening a second account? Then decline. Phone companies also give old numbers to new people: in that case, move the number here.' : 'Call the new number. Ask for something only the technician knows, such as their last Skycar job. If you’re not sure, decline.'}</p>
      <form onSubmit={event => { event.preventDefault(); void decide(item, { decision: 'approved', checked: true, move: !!item.used_by }); }}>
        <label className="technician-check"><input type="checkbox" required disabled={busy}/> {item.used_by ? `I checked that the number now belongs to ${item.name}. It’s taken away from ${item.used_by}.` : 'I called the number and it’s really this technician.'}</label>
        <button type="submit" className="application-submit" disabled={busy}>{item.used_by ? 'Move the number' : 'Approve number'}</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); void decide(item, { decision: 'declined', note: String(new FormData(event.currentTarget).get('note')) }); }}>
        <label>Reason, shown to them<textarea name="note" rows={2} minLength={10} maxLength={500} required disabled={busy}/></label>
        <button type="submit" className="application-secondary" disabled={busy}>Decline number</button>
      </form>
    </article>)}
    {queue.unchecked.length > 0 && <section className="technician-panel"><h3>Not confirmed yet</h3><p>These technicians haven’t confirmed their number with a code.</p>
      <ul>{queue.unchecked.map(item => <li key={item.name}>{item.name}: {item.phone ? showMobile(item.phone) : 'no mobile number of their own. Ask them for one.'}</li>)}</ul></section>}
  </section>;
}

"use client";
// The customer and the technician agree to cancel a paid job (D-028). Shown on the booking, the technician's job and to staff.
import { useRef, useState, type FormEvent } from 'react';
import { CANCEL_REASONS, type readCancelView } from '@/domain/care/cancel-together.mjs';
import { api, JourneyApiError } from './types';

type Props = { role: 'customer' | 'technician' | 'staff'; id: string; account: string; view: ReturnType<typeof readCancelView>; state: string; onChanged: () => void };

export function CancelTogether({ role, id, account, view, state, onChanged }: Props) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  // Kept until the question is saved, so a repeated send asks once.
  const draft = useRef('');
  if (!view) return null;
  const { offer, possible } = view, technician = role === 'technician', other = technician ? 'customer' : 'technician';

  async function send(command: { action: 'offer' | 'agree' | 'end'; id: string; reason?: string }) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      const url = technician ? `/api/v1/technician/jobs/${id}/cancel-together` : `/api/v1/care/journey/${id}/cancel-together`;
      const result = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
      if (result.account !== account) throw new JourneyApiError('Your account changed. Refresh before continuing.', 403, false);
      draft.current = '';
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'We could not confirm this. Please try again.');
    } finally { locked.current = false; setBusy(false); onChanged(); }
  }

  const main = technician ? undefined : 'care-entry-button', quiet = technician ? undefined : 'journey-text-button';
  const effect = technician ? 'the customer gets a full refund straight away, and you aren’t paid for this job.' : 'the job stops, and Skycar refunds everything you paid straight away.';
  const panel = (title: string, children: React.ReactNode) => <section className={`${technician ? 'technician-panel' : 'journey-panel'} journey-problem`} aria-label="Cancel together">
    {!technician && <p className="eyebrow">CANCELLING</p>}<h2>{title}</h2>{children}{error && <p role="alert">{error}</p>}</section>;

  if (role === 'staff') {
    if (!offer) return null;
    const who = offer.by === 'customer' ? 'The customer' : 'The technician';
    return panel(offer.status === 'agreed' ? 'They agreed to cancel' : 'Cancelling was suggested', <p>{who} asked: “{CANCEL_REASONS[offer.reason]}.” {
      { open: 'Waiting for the other person’s answer.', agreed: 'The other person agreed, so the full refund starts by itself. If it doesn’t show below within an hour, refund the customer here.', declined: 'The other person said no.', withdrawn: 'They took it back.', closed: 'It ended without an answer.' }[offer.status]}</p>);
  }
  if (offer?.status === 'agreed') return panel('You both agreed to cancel', <p>{technician ? 'Don’t do any more work on this job. The customer gets a full refund.' : 'Skycar refunds everything you paid. Banks usually show it within 5–10 business days.'}</p>);
  if (!possible) return null;
  if (offer?.status === 'open') {
    const asked = <blockquote>{CANCEL_REASONS[offer.reason]}</blockquote>;
    return offer.by === role
      ? panel(`Waiting for the ${other}’s answer`, <>{asked}<p>You asked to cancel this job. Nothing changes until the {other} agrees. This page updates by itself.</p>
        <button type="button" className={quiet} disabled={busy} onClick={() => void send({ action: 'end', id: offer.id })}>Keep the job</button></>)
      : panel(`The ${other} asks to cancel this job`, <>{asked}<p>If you agree, {effect} This can’t be undone.</p>
        <button type="button" className={main} disabled={busy} onClick={() => void send({ action: 'agree', id: offer.id })}>{busy ? 'One moment…' : technician ? 'Agree to cancel' : 'Agree and get a full refund'}</button>{' '}
        <button type="button" className={quiet} disabled={busy} onClick={() => void send({ action: 'end', id: offer.id })}>No, keep the job</button></>);
  }
  return panel('Need to cancel this job?', <>
    {offer?.status === 'declined' && offer.by === role && <p role="status">The {other} said no, so the job goes ahead as booked.</p>}
    <details className="journey-finish-problem"><summary>Ask the {other} to cancel</summary>
      <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); draft.current ||= crypto.randomUUID(); void send({ action: 'offer', id: draft.current, reason: String(new FormData(event.currentTarget).get('reason')) }); }}><fieldset disabled={busy}>
        <p>If the {other} agrees, {effect}</p>
        <label className={technician ? undefined : 'care-field'}>Why?<select name="reason" required defaultValue=""><option value="" disabled>Choose a reason</option>{Object.entries(CANCEL_REASONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
        <button type="submit" className={quiet}>Ask to cancel</button>
      </fieldset></form></details>
    {!technician && state === 'scheduled' && <p className="care-help">No answer? Until the work starts, you can also ask Skycar to cancel, at the bottom of this page.</p>}
  </>);
}

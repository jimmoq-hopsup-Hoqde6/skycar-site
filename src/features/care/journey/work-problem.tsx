"use client";
// The part of a finished job where a reported problem gets put right (#183): the same technician first, then Skycar
// support. Shown on the customer's booking, the technician's job and the operations page.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { quoteInstant } from '@/domain/technician/commands.mjs';
import { readProblemView } from '@/domain/care/work-problem.mjs';
import { QuoteTimeField } from '@/features/technician/quote-time-field';
import { FixPhotoStep, FixVisitPhotos } from './fix-photos';
import { api, date, JourneyApiError } from './types';

type View = ReturnType<typeof readProblemView>;
type Role = 'customer' | 'technician' | 'staff';
type Props = { role: Role; id: string; account: string; revision: number; onChanged: () => void;
  /** Only the technician's page needs it: may this visit be finished without before and after photos (D-019)? */
  photosRequired?: boolean;
  /** The technician's way back to the customer's photos of the damage. */
  children?: ReactNode };

export function WorkProblem({ role, id, account, revision, onChanged, photosRequired = true, children }: Props) {
  const url = role === 'technician' ? `/api/v1/technician/jobs/${id}/problem` : `/api/v1/care/journey/${id}/problem`;
  const [view, setView] = useState<View | null>(null);
  const [checkedAt, setCheckedAt] = useState(0);
  // The technician's chosen photos for a return visit. Kept here so they survive a failed check.
  const [files, setFiles] = useState<File[]>([]), [holding, setHolding] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  // An unconfirmed action is only ever repeated exactly, with the same key.
  const attempt = useRef<{ key: string; body: string } | null>(null);
  const locked = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    api(url, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (result.account !== account) throw new Error();
      setView(readProblemView(result.data)); setCheckedAt(Date.now()); setFailed(false);
    }).catch(() => { if (!controller.signal.aborted) { setView(null); setFailed(true); } });
    return () => controller.abort();
  }, [url, account, revision]);

  async function send(action?: string, payload: Record<string, string> = {}) {
    if (locked.current) return;
    if (!attempt.current) { if (!action) return; attempt.current = { key: crypto.randomUUID(), body: JSON.stringify({ action, payload }) }; }
    locked.current = true; setBusy(true); setError('');
    try {
      const result = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key }, body: attempt.current.body });
      if (result.account !== account) throw new JourneyApiError('Your account changed. Refresh before continuing.', 403, false);
      attempt.current = null; setUncertain(false); onChanged();
    } catch (caught) {
      const retry = caught instanceof JourneyApiError ? caught.retryable : true;
      if (!retry) attempt.current = null;
      setUncertain(retry);
      setError(caught instanceof Error ? caught.message : 'We could not confirm this. Please try again.');
    } finally { locked.current = false; setBusy(false); }
  }

  const panel = role === 'technician' ? 'technician-panel' : 'journey-panel';
  const main = role === 'technician' ? undefined : 'care-entry-button';
  const field = role === 'technician' ? undefined : 'care-field';
  const quiet = role === 'technician' ? undefined : 'journey-text-button';
  const box = (title: string, children: ReactNode) => <section className={`${panel} journey-problem`} aria-label="Reported problem">
    {role !== 'technician' && <p className="eyebrow">PUTTING IT RIGHT</p>}<h2>{title}</h2>
    {children}
    {error && <p role="alert">{error}</p>}
    {uncertain && <button type="button" className={main} disabled={busy} onClick={() => void send()}>Try again</button>}
  </section>;

  if (failed) return box('Reported problem', <p role="status">We couldn’t check the reported problem. Refresh to try again.</p>);
  if (!view || (!view.open && !view.last)) return null;
  // The customer and staff find these photos with the job's other photos.
  const photos = role === 'technician' && <FixVisitPhotos key={revision} base={`/api/v1/technician/jobs/${id}`} id={id} account={account} visits={view.visits} technician />;
  const { open, last, confirmed_before: paid } = view, off = busy || uncertain;
  const did = last?.note && <><p>{last.outcome === 'fixed' ? 'What the technician did' : 'What Skycar support did'} last time:</p><blockquote>{last.note}</blockquote></>;
  if (!open) return last?.note ? box(last.outcome === 'fixed' ? 'The fix is finished' : 'Skycar support has finished', <>{did}
    <p>{role === 'customer' ? 'Please check the work, then sign it off or tell us if it still isn’t right.' : 'The customer has been asked to check the work again.'}</p>{photos}</>) : null;

  const visit = open.starts_at && open.ends_at ? <p><strong>{date(open.starts_at)}</strong><br />until {date(open.ends_at)}</p> : null;
  const noteForm = (action: string, label: string, placeholder: string, button: string, ready = true) => <form onSubmit={(event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); void send(action, { note: String(new FormData(event.currentTarget).get('note')).trim() });
  }}><fieldset disabled={off || !ready}><label className={field}>{label}<textarea name="note" required minLength={10} maxLength={1000} placeholder={placeholder} /></label><button type="submit" className={main}>{button}</button></fieldset></form>;
  const report = role !== 'customer' && <><p>What the customer reported:</p><blockquote>{open.details}</blockquote></>;

  if (role === 'customer') {
    const withdraw = <button type="button" className={quiet} disabled={off} onClick={() => void send('withdraw_issue')}>It’s fine after all</button>;
    if (open.status === 'support') return box('Skycar support is looking after this', <><p>We’ll contact you to sort it out.{!paid && ' Your technician isn’t paid while this is open.'}</p>{withdraw}</>);
    if (open.status === 'needs_time') return box('Your technician will offer a time to fix it', <><p>You’ll see the time here and can accept it or ask for another.{!paid && ' Your technician isn’t paid while this is open.'}</p>{withdraw}</>);
    if (open.status === 'booked') return box('Your fix visit is booked', <>{visit}<p>Once it’s done, you check the work again{!paid && ' before anyone is paid'}.</p>{withdraw}</>);
    return box('Your technician can come back to fix it', <>{visit}<p>Does this time suit you?</p>
      <button type="button" className={main} disabled={off} onClick={() => void send('accept_time', { starts_at: open.starts_at! })}>Accept this time</button>
      <button type="button" className={quiet} disabled={off} onClick={() => void send('decline_time', { starts_at: open.starts_at! })}>Ask for another time</button>{withdraw}</>);
  }

  if (role === 'staff') {
    const title = { needs_time: 'Waiting for the technician to offer a fix time', time_offered: 'Waiting for the customer to accept a fix time', booked: 'Fix visit booked', support: 'This problem needs Skycar support' }[open.status];
    return box(title, <>{report}{did}{visit}
      {open.status === 'support' ? <>
        <p>Sort it out with the customer and the technician. If the customer should get their money back, use the refund below instead. Otherwise, say what was agreed: the customer is then asked to check the work again, and only their confirmation pays the technician.</p>
        {paid && <p>The customer had already confirmed this job, so the technician may have been paid. If so, reverse their transfer in Stripe before refunding.</p>}
        {noteForm('settle_support', 'What was agreed (the customer sees this)', 'For example: we met at the car and the technician polished the edge.', 'Ask the customer to check again')}
      </> : <><p>The same technician gets the first chance to fix it. Take over if that isn’t working.</p>
        <button type="button" className={main} disabled={off} onClick={() => void send('open_support')}>Take over as Skycar support</button></>}</>);
  }

  if (open.status === 'support') return box('Skycar support is looking after this', <>{report}<p>Skycar will contact you.{!paid && ' The payout stays on hold until the customer confirms the work.'}</p></>);
  const offer = <form onSubmit={(event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    try {
      const at = (name: string) => quoteInstant(String(form.get(name)), String(form.get(`${name}_occurrence`) ?? ''));
      void send('offer_time', { starts_at: at('fix_starts_at'), ends_at: at('fix_ends_at') });
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Check the times.'); }
  }}><fieldset disabled={off}><QuoteTimeField name="fix_starts_at" label="You can start" /><QuoteTimeField name="fix_ends_at" label="Finished by" /><button type="submit">{open.status === 'time_offered' ? 'Offer a different time' : 'Offer this time'}</button></fieldset></form>;
  if (open.status === 'booked') {
    const saved = view.visits.find(item => item.round === open.round) ?? { before: 0, after: 0 }, started = Date.parse(open.starts_at!) <= checkedAt;
    const missing = photosRequired && !(saved.before && saved.after), unsaved = !missing && !saved.after && (files.length > 0 || holding);
    return box('Fix visit booked', <>{report}{visit}{children}{photos}
      <FixPhotoStep id={id} account={account} startsAt={open.starts_at!} now={checkedAt} saved={saved} required={photosRequired} disabled={off} files={files} onFiles={setFiles} onHolding={setHolding} onSaved={onChanged} />
      {started && <><h3>Finish the fix</h3>{(missing || unsaved) && <p>{missing ? 'Save your before and after photos first.' : 'Save or remove the photos you chose first.'}</p>}
        {noteForm('finish_fix', 'What you did (the customer sees this)', 'For example: repainted and polished the edge of the guard.', 'The fix is finished', !missing && !unsaved)}</>}</>);
  }
  return box(open.status === 'time_offered' ? 'Waiting for the customer to accept your time' : 'The customer reported a problem', <>{report}{visit}{children}
    <p>Offer a time to come back and fix it at no extra cost.{!paid && ' The payout stays on hold until the customer confirms the work.'}</p>{offer}</>);
}

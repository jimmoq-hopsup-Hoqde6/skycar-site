"use client";
// The drive to a confirmed booking: directions, and telling the customer. No location is shared.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { directionsUrl, DRIVE_MINUTES, isToday, jobSchedule, readTripView, tripWindow } from '@/domain/care/trip.mjs';
import { api, JourneyApiError } from '@/features/care/journey/types';
import './trip.css';

type Appointment = { starts_at: string; ends_at: string };
type Contact = Record<string, string> | null;
type ScheduledJob = { id: string; vehicle: string; postcode: string; state: string; access: string; appointment: Appointment | null };
const adelaide = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', ...options });
const clock = (value: string) => adelaide({ hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value));

export function TechnicianSchedule({ jobs }: { jobs: ScheduledJob[] }) {
  const days = jobSchedule(jobs) as { day: string; jobs: (ScheduledJob & { appointment: Appointment })[] }[];
  return <section className="technician-panel technician-schedule" aria-label="Your schedule"><h2>Your schedule</h2>
    {!days.length && <p>No confirmed bookings yet. They appear here once a customer’s booking is confirmed.</p>}
    {days.map(({ day, jobs: list }) => <div key={day}>
      <h3>{isToday(day) ? 'Today' : adelaide({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(list[0].appointment.starts_at))}</h3>
      <ul>{list.map(job => <li key={job.id}><Link href={`/technician/jobs/${job.id}`}>
        <strong>{clock(job.appointment.starts_at)}</strong><span>{job.vehicle}<br />Postcode {job.postcode}{job.state === 'in_progress' ? ' · Work started' : ''}</span><span aria-hidden="true">→</span>
      </Link></li>)}</ul>
    </div>)}
  </section>;
}

export function ContactAddress({ contact }: { contact: Record<string, string> }) {
  const url = directionsUrl(contact), lines = <>{contact.address}<br />{contact.suburb} {contact.postcode}</>;
  return <address>{contact.name}<br />{contact.phone ? <a href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}>{contact.phone}</a> : <a href="#messages">Send them a message</a>}<br />
    {url ? <a href={url} target="_blank" rel="noreferrer" aria-label={`Directions to ${contact.address}, ${contact.suburb}`}>{lines}</a> : lines}</address>;
}

export function TechnicianTripPanel({ id, account, contact, appointment, revision }: { id: string; account: string; contact: Contact; appointment: Appointment; revision: number }) {
  const path = `/api/v1/technician/jobs/${id}/trip`, url = directionsUrl(contact);
  const [view, setView] = useState<ReturnType<typeof readTripView> | null>(null);
  const [readAt, setReadAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [minutes, setMinutes] = useState('');
  const [saves, setSaves] = useState(0);
  // An unconfirmed action is only ever repeated exactly, with the same key.
  const attempt = useRef<{ key: string; body: string } | null>(null);
  const locked = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    api(path, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (result.account !== account) throw new Error();
      setView(readTripView(result.data)); setReadAt(Date.now()); setFailed(false);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [path, account, revision, saves]);

  async function send(action?: string, payload: { eta_minutes?: number | null } = {}) {
    if (locked.current) return;
    if (!attempt.current) { if (!action) return; attempt.current = { key: crypto.randomUUID(), body: JSON.stringify({ action, payload }) }; }
    locked.current = true; setBusy(true); setError('');
    try {
      // keepalive: Google Maps comes to the front straight after the tap, and this still has to arrive.
      const result = await api(path, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key }, body: attempt.current.body });
      if (result.account !== account) throw new JourneyApiError('Your account changed. Refresh before continuing.', 403, false);
      attempt.current = null; setUncertain(false); setMinutes('');
    } catch (caught) {
      const retry = caught instanceof JourneyApiError ? caught.retryable : true;
      if (!retry) attempt.current = null;
      setUncertain(retry);
      setError(caught instanceof Error ? caught.message : 'We could not confirm this. Please try again.');
    } finally { locked.current = false; setBusy(false); setSaves(count => count + 1); }
  }

  const off = busy || uncertain, eta = { eta_minutes: minutes ? Number(minutes) : null };
  const directions = url && <a className="technician-trip-secondary" href={url} target="_blank" rel="noreferrer">Open directions</a>;
  const drive = <label>How long is the drive? (optional)<select value={minutes} disabled={off} onChange={event => setMinutes(event.currentTarget.value)}><option value="">Not sure</option>{DRIVE_MINUTES.map(value => <option key={value} value={value}>About {value} minutes</option>)}</select></label>;
  // One tap does both: the link opens Google Maps while the customer is told.
  const go = (label: string, action: string) => off || !url
    ? <button type="button" className="technician-trip-go" disabled={off} onClick={() => void send(action, eta)}>{label}</button>
    : <a className="technician-trip-go" href={url} target="_blank" rel="noreferrer" onClick={() => void send(action, eta)}>{label}</a>;
  const button = (label: string, action: string) => <button type="button" disabled={off} onClick={() => void send(action)}>{label}</button>;

  let body;
  if (!view) body = failed ? <><p role="status">We couldn’t check this trip. Refresh jobs to try again.</p>{directions}</> : <p role="status">Checking this trip…</p>;
  else if (view.trip?.status === 'driving') body = <>
    <p role="status">The customer can see you’re on the way{view.trip.expected_at ? `, expected around ${clock(view.trip.expected_at)}` : ''}. Tap “I’ve arrived” when you get there.</p>
    <div className="technician-trip-actions">{button('I’ve arrived', 'arrive')}{button('Pause', 'pause')}{directions}</div>
    <p className="technician-note">Making another stop? Pause, and the customer only sees that updates are paused.</p></>;
  else if (view.trip?.status === 'paused') body = <>
    <p role="status">Paused. The customer sees that updates are paused, not why. It stays paused until you carry on.</p>
    {drive}<div className="technician-trip-actions">{go('Carry on driving', 'resume')}{button('I’ve arrived', 'arrive')}</div></>;
  else if (view.trip?.status === 'arrived') body = <p role="status">You’ve arrived, and the customer can see it.</p>;
  else {
    const when = tripWindow(appointment.starts_at, appointment.ends_at, readAt);
    if (!view.paid) body = <><p>The customer hasn’t paid yet, so don’t set off. You can start driving once Skycar holds their payment.</p>{directions}</>;
    else if (when !== 'ready') body = <><p>{when === 'too_early' ? 'You can tap “Start driving” here on the day of the booking.' : 'This booking’s time has passed.'}</p>{directions}</>;
    else body = <><p>Opens Google Maps with the customer’s address and tells them you’re on the way.</p>{drive}<div className="technician-trip-actions">{go('Start driving', 'set_off')}</div>
      <p className="technician-note">Your location isn’t shared.</p></>;
  }
  return <section className="technician-panel technician-trip" aria-label="Drive to the customer"><h2>Drive to the customer</h2>{body}
    {error && <p role="alert">{error}</p>}
    {uncertain && <button type="button" disabled={busy} onClick={() => void send()}>Try the same action again</button>}
  </section>;
}

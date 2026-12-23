"use client";
// "Your technician is on the way", on the customer's booking. It keeps itself up to date while the page is open.
import { useEffect, useEffectEvent, useState } from 'react';
import { readTripView, tripWindow } from '@/domain/care/trip.mjs';
import { api } from './types';

type Trip = ReturnType<typeof readTripView>['trip'];
const REFRESH_MS = 30_000;
const clock = (value: string) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value));

export function TechnicianTrip({ id, account, name, appointment, onStarted }: { id: string; account: string; name: string; appointment: { starts_at: string; ends_at: string }; onStarted: () => void }) {
  const [trip, setTrip] = useState<Trip>(null);
  const [checked, setChecked] = useState(true);
  const started = useEffectEvent(onStarted);
  const { starts_at, ends_at } = appointment;

  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      if (document.visibilityState !== 'visible' || tripWindow(starts_at, ends_at) === 'too_early') return;
      try {
        const result = await api(`/api/v1/care/journey/${id}/trip`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.account !== account) throw new Error();
        const view = readTripView(result.data);
        setTrip(view.trip); setChecked(true);
        if (view.state !== 'scheduled') { window.clearInterval(timer); started(); }
      } catch { if (!controller.signal.aborted) setChecked(false); }
    };
    const timer = window.setInterval(check, REFRESH_MS);
    document.addEventListener('visibilitychange', check);
    void check();
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [id, account, starts_at, ends_at]);

  if (!trip) return null;
  const text = {
    driving: { title: `${name} is on the way`, detail: trip.expected_at ? `Expected around ${clock(trip.expected_at)}.` : `They set off at ${clock(trip.set_off_at)}.` },
    paused: { title: 'Trip updates are paused', detail: `${name} will share a new arrival time soon. Your booking hasn’t changed.` },
    arrived: { title: `${name} has arrived`, detail: trip.arrived_at ? `They arrived at ${clock(trip.arrived_at)}.` : '' },
  }[trip.status];
  return <section className="journey-panel journey-trip" data-status={trip.status} role="status" aria-label="Your technician’s trip">
    <p className="eyebrow">TODAY’S VISIT</p><h2>{text.title}</h2><p>{text.detail}</p>
    {!checked && <p>We couldn’t check for an update just now. We’ll keep trying.</p>}
  </section>;
}

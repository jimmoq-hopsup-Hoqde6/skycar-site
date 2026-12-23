"use client";
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/features/care/journey/types';
import { readGoogleCalendar, type GoogleCalendar as Google } from '@/domain/technician/google-calendar.mjs';

const outcomes: Record<string, string> = {
  connected: 'Your Google Calendar is connected.',
  cancelled: 'You didn’t give permission, so nothing was connected.',
  partial: 'Skycar needs both permissions. Connect again and leave both boxes ticked.',
  failed: 'Google Calendar couldn’t be connected. Please try again.',
};
const time = new Intl.DateTimeFormat('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Adelaide' });

/** Shown only where Skycar has Google Calendar switched on. `onChange` refreshes the calendar next to it. */
export function GoogleCalendar({ onChange }: { onChange: () => void }) {
  const [google, setGoogle] = useState<Google | null>(null);
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try { const result = await api('/api/v1/technician/google-calendar'); setGoogle(readGoogleCalendar(result.data)); setAccount(result.account ?? ''); }
    catch { setGoogle(null); /* optional: the calendar works without it */ }
  }, []);
  useEffect(() => {
    const url = new URL(window.location.href), outcome = url.searchParams.get('google');
    if (outcome) { url.searchParams.delete('google'); window.history.replaceState(null, '', url.pathname + url.search); }
    queueMicrotask(() => { if (outcome) setNotice(outcomes[outcome] ?? ''); void load(); });
  }, [load]);

  async function change(action: 'connect' | 'check' | 'disconnect', done: string) {
    if (busy) return;
    if (action === 'disconnect' && !window.confirm('Disconnect Google Calendar? Times you’re busy there will be open to Skycar bookings again.')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api('/api/v1/technician/google-calendar', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify({ action }) });
      const next = readGoogleCalendar(result.data);
      if (next.url) { window.location.assign(next.url); return; }
      setGoogle(next); setNotice(done); onChange();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Google Calendar could not be changed.'); }
    setBusy(false);
  }

  const saved = google?.connection ?? null;
  if (!google || (!google.available && !saved)) return null;
  return <section className="technician-panel google-calendar" aria-labelledby="google-calendar-title">
    <h2 id="google-calendar-title">Google Calendar</h2>
    {google.practice && <p><strong>Practice.</strong> Example busy times only. Nothing is read from or sent to Google.</p>}
    {!saved && <>
      <p>Keep your own jobs in Google Calendar? Connect it, and the times you’re busy there are blocked here for the next 60 days. Your Skycar jobs are added to a “Skycar jobs” calendar in your Google account.</p>
      <p className="technician-note">Skycar only sees when you’re busy in your main calendar, never what you’re doing or who with. All-day events only count if you’ve set them to “Busy” in Google.</p>
    </>}
    {saved && !google.available && <p>Google Calendar is switched off in Skycar for now. Times already blocked from it stay blocked until you disconnect.</p>}
    {google.available && saved?.status === 'connected' && <p>{saved.checked_at ? `Connected. Last checked ${time.format(new Date(saved.checked_at))}, and about every 10 minutes.` : 'Connected. Your busy times haven’t been read yet; Skycar keeps trying.'}</p>}
    {google.available && saved?.status === 'reconnect' && <p className="calendar-problem" role="alert">Google needs your permission again. Until you reconnect, new events there won’t block your Skycar time.</p>}
    {error && <p className="calendar-problem" role="alert">{error}</p>}
    <p className="calendar-notice" role="status">{notice}</p>
    <div className="calendar-actions">
      {google.available && saved?.status !== 'connected' && <button type="button" className="calendar-main" disabled={busy} onClick={() => void change('connect', 'Connected.')}>{saved ? 'Reconnect' : 'Connect Google Calendar'}</button>}
      {google.available && saved?.status === 'connected' && <button type="button" disabled={busy} onClick={() => void change('check', 'Checked.')}>Check now</button>}
      {saved && <button type="button" disabled={busy} onClick={() => void change('disconnect', 'Disconnected. You can delete the “Skycar jobs” calendar in Google if you no longer want it.')}>Disconnect</button>}
    </div>
  </section>;
}

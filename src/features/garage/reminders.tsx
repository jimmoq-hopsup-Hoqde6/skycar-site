"use client";
// Garage reminders (#170): what's coming up for your cars, and a form to set the dates.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { REMINDER_FIELDS, adelaideToday, dueText, upcomingReminders } from '@/domain/garage/reminders.mjs';

type VehicleRef = { id: string; make: string; model: string; archived_at: string | null };
type Row = { vehicle_id: string; rego_expires_on: string | null; service_due_on: string | null; service_due_km: number | null; insurance_renews_on: string | null };

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });

export function GarageReminders({ vehicles }: { vehicles: VehicleRef[] }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [editing, setEditing] = useState<string>('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const active = useMemo(() => vehicles.filter(v => !v.archived_at), [vehicles]);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/v1/garage/reminders', { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) return;
      const body = await response.json();
      setRows(Array.isArray(body?.data?.items) ? body.data.items : []);
    } catch { /* reminders are optional; the Garage still works */ }
  }, []);
  useEffect(() => { if (active.length) queueMicrotask(() => void load()); }, [active.length, load]);

  if (!active.length || rows === null) return null;
  const items = upcomingReminders(rows, active, adelaideToday());
  const current = rows.find(r => r.vehicle_id === editing);

  async function save(form: HTMLFormElement) {
    const data = new FormData(form);
    const date = (name: string) => { const v = String(data.get(name) ?? ''); return v ? v : null; };
    const km = String(data.get('service_due_km') ?? '').replace(/[^0-9]/g, '');
    setSaving(true); setStatus('');
    try {
      const response = await fetch(`/api/v1/garage/vehicles/${editing}/reminders`, {
        method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rego_expires_on: date('rego_expires_on'), service_due_on: date('service_due_on'), insurance_renews_on: date('insurance_renews_on'), service_due_km: km ? Number(km) : null }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) { setStatus(body?.error?.message ?? 'Reminders couldn’t be saved. Please try again.'); return; }
      setStatus('Reminders saved.'); setEditing(''); await load();
    } catch { setStatus('Reminders couldn’t be saved. Please try again.'); }
    finally { setSaving(false); }
  }

  return (
    <section className="garage-reminders" aria-label="Coming up for your cars">
      <div className="garage-reminders-head">
        <div><p className="eyebrow">COMING UP</p><h2>{items.length ? `${items.length} reminder${items.length === 1 ? '' : 's'} in the next 60 days` : 'Nothing due in the next 60 days'}</h2></div>
        <label className="garage-reminders-pick">Set dates for
          <select value={editing} onChange={event => { setStatus(''); setEditing(event.currentTarget.value); }}>
            <option value="">Choose a car…</option>
            {active.map(v => <option key={v.id} value={v.id}>{v.make} {v.model}</option>)}
          </select>
        </label>
      </div>
      {items.length > 0 && <ul className="garage-reminder-list">{items.map(item => (
        <li key={`${item.vehicleId}-${item.field}`} data-overdue={item.overdue}>
          <strong>{item.label}</strong><span>{item.vehicle} · {longDate(item.due)}</span><em>{dueText(item.days)}</em>
        </li>))}</ul>}
      {!items.length && !rows.length && <p className="muted">Add your rego, service and insurance dates and Skycar will keep track of them for you.</p>}
      {editing && <form key={editing} className="garage-reminder-form" onSubmit={event => { event.preventDefault(); void save(event.currentTarget); }}>
        {Object.entries(REMINDER_FIELDS).map(([field, label]) => (
          <label key={field}>{label}<input type="date" name={field} defaultValue={(current?.[field as keyof Row] as string | null) ?? ''} /></label>
        ))}
        <label>Service due at (km, optional)<input name="service_due_km" inputMode="numeric" pattern="[0-9 ,]*" maxLength={9} defaultValue={current?.service_due_km ?? ''} placeholder="85000" /></label>
        <div className="garage-reminder-actions"><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save reminders'}</button><button className="text-button" type="button" onClick={() => setEditing('')}>Cancel</button></div>
      </form>}
      {status && <p role="status" className="muted">{status}</p>}
    </section>
  );
}

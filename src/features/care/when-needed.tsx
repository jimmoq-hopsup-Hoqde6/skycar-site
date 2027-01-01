"use client";
// "When do you need it?" on the request form (D-047): a window with an optional day, or the 24-hour service.
import { useState } from 'react';
import { dayRange, dayText, WINDOWS } from '@/domain/care/needed.mjs';
import { wholeDollars } from '@/features/referrals/dollars';
import './when-needed.css';

export type When = { window: 'rush' | 'week' | 'fortnight' | 'flexible'; day: string };
export type RushChoice = { extra_cents: number; hours: number };

/** What the request shows before it is sent. */
export const whenText = ({ window, day }: When, rush: RushChoice | null) => window === 'rush' ? `24-hour service, ${wholeDollars(rush?.extra_cents ?? 0)} extra` : `${WINDOWS[window]}${day ? `, best on ${dayText(day)}` : ''}`;

export function WhenNeeded({ value, rush, onChange }: { value: When; rush: RushChoice | null; onChange: (value: When) => void }) {
  const [now] = useState(() => Date.now());
  const { first, last } = dayRange(value.window, now);
  const option = (window: When['window'], title: string, note?: string) => <label key={window} className="when-option">
    <input type="radio" name="when" value={window} checked={value.window === window} onChange={() => {
      const range = dayRange(window, now);
      onChange({ window, day: window !== 'rush' && value.day <= range.last ? value.day : '' });
    }}/><span><strong>{title}</strong>{note && <small>{note}</small>}</span></label>;
  return <fieldset className="when-needed"><legend>When do you need it?</legend>
    {rush && option('rush', `Within ${rush.hours} hours, +${wholeDollars(rush.extra_cents)}`, 'The work starts within 24 hours of sending this.')}
    {(Object.entries(WINDOWS) as [When['window'], string][]).map(([window, title]) => option(window, title))}
    {value.window === 'rush' ? <p className="care-help">It’s added to each price you get, GST included, and it goes to your technician, not to Skycar. If the work doesn’t start in time, you don’t pay it.</p>
      : <><label className="care-field">A day that suits you best (optional)<input key={value.window} type="date" name="preferred_day" min={first} max={last} value={value.day} onChange={event => onChange({ ...value, day: event.currentTarget.value })}/></label>
        <p className="care-help">This doesn’t book a time yet. Technicians send their price with times they’re free, and you tap the one you like.</p></>}
  </fieldset>;
}

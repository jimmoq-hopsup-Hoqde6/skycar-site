"use client";
// Free times that go out with a price (D-047). Skycar fills in the ones that fit, so a technician can just approve.
import { useState } from 'react';
import { adelaideInstant, adelaideWall, LAST_DAY_MS, slot, type Slot } from '@/domain/care/agree-time.mjs';
import { dayText, MAX_TIMES, type Plan } from '@/domain/care/needed.mjs';
import { STARTS, startLabel } from '@/features/care/journey/agree-time';
import { date, dateRange, money } from '@/features/care/journey/types';
import './offer-times.css';

const dollars = (cents: number) => money(cents).replace(/\.00$/, '');
const dayOf = (item: Slot) => adelaideWall(Date.parse(item.starts_at)).slice(0, 10);
const same = (a: Slot, b: Slot) => Date.parse(a.starts_at) === Date.parse(b.starts_at);
const byTime = (a: Slot, b: Slot) => Date.parse(a.starts_at) - Date.parse(b.starts_at);

/** When the customer needs it. Nothing for someone who is flexible. */
export function WhenWanted({ plan }: { plan: Plan }) {
  if (plan.deadline) return <p className="offer-wanted"><strong>24-hour job, {dollars(plan.extra_cents)} extra for you</strong> Start by {date(plan.deadline)}. The extra comes on top of your price before GST, and Skycar takes no fee from it.</p>;
  if (plan.day) return <p className="offer-wanted"><strong>Best on {dayText(plan.day)}</strong>{plan.last_day && ` Needed by ${dayText(plan.last_day)}.`}</p>;
  return plan.last_day ? <p className="offer-wanted"><strong>Needed by {dayText(plan.last_day)}</strong></p> : null;
}

export function OfferTimes({ plan, picked, disabled, onPick }: { plan: Plan; picked: Slot[]; disabled: boolean; onPick: (times: Slot[]) => void }) {
  const [adding, setAdding] = useState(false), [day, setDay] = useState(plan.day ?? ''), [start, setStart] = useState('09:00'), [problem, setProblem] = useState('');
  const [now] = useState(() => Date.now());
  const shown = [...picked, ...plan.times.filter(item => !picked.some(other => same(item, other)))].sort(byTime);
  const full = picked.length >= MAX_TIMES;
  const late = (item: Slot) => plan.deadline !== null && Date.parse(item.starts_at) > Date.parse(plan.deadline);
  function add() {
    const from = adelaideInstant(day, start);
    if (!from) { setProblem(day ? 'The clocks change at that time. Choose another one.' : 'Choose a day.'); return; }
    if (from <= Date.now()) { setProblem('That time has already passed.'); return; }
    const item = slot(from, plan.minutes);
    if (!picked.some(other => same(item, other))) onPick([...picked, item].sort(byTime));
    setProblem(''); setAdding(false);
  }
  return <fieldset className="offer-times" disabled={disabled}><legend>Your free times</legend>
    <p>{picked.length ? 'These go with your price. The customer taps one and it’s booked.' : shown.length ? 'None chosen. You agree on a time once the customer chooses you.' : plan.deadline ? 'Your calendar has no free time before then. Add one if you can make it.' : 'Your calendar has no free time for this. Add one, or agree on it once the customer chooses you.'}</p>
    {plan.day && !!plan.times.length && !plan.times.some(item => dayOf(item) === plan.day) && <p>You have no free time on {dayText(plan.day)}, so these are the closest.</p>}
    {shown.map(item => { const on = picked.some(other => same(item, other)); return <label key={item.starts_at}><input type="checkbox" checked={on} disabled={!on && full} onChange={() => onPick(on ? picked.filter(other => !same(item, other)) : [...picked, item].sort(byTime))}/><span>{dateRange(item.starts_at, item.ends_at)}{late(item) && <small>After the 24 hours, so without the extra</small>}</span></label>; })}
    {adding ? <div className="offer-add"><label>Day<input type="date" value={day} min={adelaideWall(now).slice(0, 10)} max={adelaideWall(now + LAST_DAY_MS).slice(0, 10)} onChange={event => { setDay(event.currentTarget.value); setProblem(''); }}/></label>
        <label>Start<select value={start} onChange={event => { setStart(event.currentTarget.value); setProblem(''); }}>{STARTS.map(value => <option key={value} value={value}>{startLabel(value)}</option>)}</select></label>
        <button type="button" onClick={add}>Add this time</button><button type="button" className="offer-quiet" onClick={() => setAdding(false)}>Back</button></div>
      : !full ? <button type="button" className="offer-quiet" onClick={() => setAdding(true)}>Add another time</button> : <p>To offer a different time, untick one first.</p>}
    {problem && <p role="alert">{problem}</p>}
  </fieldset>;
}

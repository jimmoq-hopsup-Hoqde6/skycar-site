"use client";
// A technician's own price list for cleaning and detailing (D-027): five services, three car sizes.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CAR_SIZES, CLEANING_PACKAGES, PRICE_LIMITS, TIME_CHOICES, durationText, readCleaningPrices } from '@/domain/care/cleaning.mjs';
import { careJobPrice } from '@/domain/care/pricing.mjs';
import { api, money } from '@/features/care/journey/types';
import { TechnicianNav } from './nav';
import './inbox.css';
import './cleaning-prices.css';

type List = ReturnType<typeof readCleaningPrices>;
type Entry = { price: string; minutes: number };
const cell = (pack: string, size: string) => `${pack}:${size}`;
const cents = (text: string) => /^\d{1,5}([.]\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text) * 100) : null;
const allowed = (value: number | null): value is number => value !== null && value >= PRICE_LIMITS.min && value <= PRICE_LIMITS.max;
const dollars = (value: number) => value % 100 ? (value / 100).toFixed(2) : String(value / 100);

function entriesFrom(list: List): Record<string, Entry> {
  return Object.fromEntries(CLEANING_PACKAGES.flatMap(pack => CAR_SIZES.map(size => {
    const saved = list.prices.find(row => row.package === pack.id && row.size === size.id);
    return [cell(pack.id, size.id), { price: saved ? dollars(saved.price_cents) : '', minutes: saved?.minutes ?? pack.minutes }];
  })));
}

export function TechnicianCleaningPrices() {
  const [list, setList] = useState<List | null>(null);
  const [account, setAccount] = useState('');
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const form = useRef<HTMLFormElement>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError('');
    try {
      const result = await api('/api/v1/technician/cleaning-prices', { signal });
      if (!result.account) throw new Error('Your technician account could not be verified.');
      const next = readCleaningPrices(result.data);
      setAccount(result.account); setList(next); setEntries(entriesFrom(next));
    } catch (caught) { if (!signal?.aborted) setError(caught instanceof Error ? caught.message : 'Your prices could not be loaded.'); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => void load(controller.signal));
    return () => controller.abort();
  }, [load]);

  const change = (key: string, patch: Partial<Entry>) => { setNotice(''); setEntries(current => ({ ...current, [key]: { ...current[key], ...patch } })); };
  const wrong = (key: string) => entries[key].price.trim() !== '' && !allowed(cents(entries[key].price));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const bad = Object.keys(entries).find(wrong);
    if (bad) {
      setNotice(''); setError(`Check the marked price. Each one must be between ${money(PRICE_LIMITS.min)} and ${money(PRICE_LIMITS.max)}.`);
      form.current?.querySelector<HTMLInputElement>(`input[name="${bad}"]`)?.focus();
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const prices = CLEANING_PACKAGES.flatMap(pack => CAR_SIZES.flatMap(size => {
        const entry = entries[cell(pack.id, size.id)], price = cents(entry.price);
        return price === null ? [] : [{ package: pack.id, size: size.id, price_cents: price, minutes: entry.minutes }];
      }));
      const result = await api('/api/v1/technician/cleaning-prices', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify({ prices }) });
      if (result.account !== account) throw new Error('Your technician account changed. Refresh before continuing.');
      const next = readCleaningPrices(result.data);
      setList(next); setEntries(entriesFrom(next));
      setNotice(next.prices.length ? 'Saved. Customers can now see and book these prices.' : 'Saved. You have no prices, so customers will ask you for a quote instead.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your prices could not be saved.'); }
    finally { setBusy(false); }
  }

  return <main className="technician-shell">
    <TechnicianNav/>
    <p className="technician-eyebrow">CLEANING AND DETAILING</p><h1>My prices</h1>
    {!list ? error ? <div className="technician-error" role="alert"><p>{error}</p><button type="button" onClick={() => void load()}>Try again</button></div> : <p role="status">Loading your prices…</p>
      : !list.open ? <div className="technician-panel"><p>Price lists aren’t open yet. We’ll let you know when you can set yours.</p></div>
      : !list.offers_cleaning ? <div className="technician-panel"><p>Your account is set up for repairs only, and repairs are quoted job by job. Contact Skycar if you’d like to offer cleaning too.</p></div>
      : <>
        <p>Set your price for each service and car size. Leave a box empty if you don’t offer it.</p>
        <div className="technician-panel price-rules"><h2>How it works</h2><ul>
          <li><strong>Customers book you straight away</strong> at these prices, at any free time in your <Link href="/technician/availability">availability</Link>. You don’t confirm each job, so keep your hours up to date.</li>
          <li>Type what you want to earn, before GST. Skycar adds its 15% fee and GST, and shows the customer one total.</li>
          <li>We leave 30 minutes between jobs for driving, and at least 3 hours’ notice.</li>
          <li>You get an email when a job is booked and paid. New prices only apply to new quotes.</li>
        </ul></div>
        <form ref={form} onSubmit={save} noValidate>
          {CLEANING_PACKAGES.map(pack => <section className="technician-panel price-service" key={pack.id} aria-labelledby={`price-${pack.id}`}>
            <h2 id={`price-${pack.id}`}>{pack.name}</h2>
            <details><summary>What’s included</summary><ul>{pack.includes.map(line => <li key={line}>{line}</li>)}</ul></details>
            {CAR_SIZES.map(size => {
              const key = cell(pack.id, size.id), entry = entries[key], price = cents(entry.price), bad = wrong(key);
              return <fieldset className="price-row" key={size.id} disabled={busy}><legend><strong>{size.name}</strong> {size.detail}</legend>
                <label>Your price<span className="price-input"><span aria-hidden="true">$</span><input name={key} inputMode="decimal" autoComplete="off" maxLength={8} placeholder="Not offered" value={entry.price} aria-invalid={bad} onChange={event => change(key, { price: event.target.value })}/></span></label>
                <label>Time needed<select value={entry.minutes} onChange={event => change(key, { minutes: Number(event.target.value) })}>{TIME_CHOICES.map(minutes => <option key={minutes} value={minutes}>{durationText(minutes)}</option>)}</select></label>
                <p className="price-total" aria-live="polite">{allowed(price) ? <>Customer pays <strong>{money(careJobPrice(price).total_cents)}</strong></> : bad ? 'Check this price' : ''}</p>
              </fieldset>;
            })}
          </section>)}
          <div className="price-save">{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
            <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save my prices'}</button></div>
        </form>
      </>}
  </main>;
}

/** On "My work": the way in, with what is set so far. Shows nothing while price lists are off or for repair technicians. */
export function CleaningPricesPanel({ account }: { account: string }) {
  const [list, setList] = useState<List | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api('/api/v1/technician/cleaning-prices', { signal: controller.signal })
      .then(result => { if (result.account === account) setList(readCleaningPrices(result.data)); }).catch(() => { /* the page itself says what is wrong */ });
    return () => controller.abort();
  }, [account]);
  if (!list?.open || !list.offers_cleaning) return null;
  const offered = CLEANING_PACKAGES.filter(pack => list.prices.some(row => row.package === pack.id));
  return <section className="technician-panel" aria-labelledby="cleaning-prices-title">
    <h2 id="cleaning-prices-title">{offered.length ? 'Your cleaning prices' : 'Set your cleaning prices'}</h2>
    <p>{offered.length ? offered.map(pack => pack.name).join(' · ') : 'Set your prices once, and customers can book you at them without waiting for a quote.'}</p>
    <Link className="price-link" href="/technician/prices">{offered.length ? 'See or change my prices' : 'Set my prices'}</Link>
  </section>;
}

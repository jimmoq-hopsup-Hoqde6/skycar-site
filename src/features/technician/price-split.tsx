"use client";
// Splitting a finished job's price into labour, paint and parts, when the customer needs it for their insurer
// (docs/INVOICES.md). Shown only once the customer has asked.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MAX_SPLIT_ROWS, readSplitRequest, SPLIT_PARTS, splitLeft, type SplitItem, type SplitRequest } from '@/domain/care/insurer-invoice.mjs';
import { invoiceDate } from '@/domain/care/invoice.mjs';
import { api, JourneyApiError, money } from '@/features/care/journey/types';
import './price-split.css';

type Row = { key: string; source: string; work: string; amounts: string[] };
const row = (source: string, work = '', amounts = ['', '', '']): Row => ({ key: crypto.randomUUID(), source, work, amounts });
/** Whole cents, 0 for an empty box, or null for something that isn't an amount. */
const toCents = (text: string) => !text.trim() ? 0 : /^\d{1,6}(\.\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text) * 100) : null;

function startRows({ lines, split, suggestions }: SplitRequest): Row[] {
  if (split) return split.map(item => row(item.source, item.work, SPLIT_PARTS.map(([key]) => item[key as 'labour_cents'] ? (item[key as 'labour_cents'] / 100).toFixed(2) : '')));
  return lines.flatMap(line => line.source === 'booking' && suggestions.length ? suggestions.map(name => row(line.source, `Repair ${name.charAt(0).toLowerCase()}${name.slice(1)}`.slice(0, 200)))
    : [row(line.source, line.description.replace(/\s+/g, ' ').slice(0, 200))]);
}

export function PriceSplit({ id, account, revision }: { id: string; account: string; revision: number }) {
  const url = `/api/v1/technician/jobs/${id}/price-split`;
  const [request, setRequest] = useState<SplitRequest | null>(null), [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const read = useCallback((signal?: AbortSignal) => api(url, { signal }).then(result => {
    if (signal?.aborted) return;
    if (result.account !== account) throw new Error();
    const next = readSplitRequest(result.data);
    setRequest(next); setFailed(false);
    // A refresh never clears what is being typed.
    if (next && !next.split) setRows(current => current ?? startRows(next));
  }).catch(() => { if (!signal?.aborted) setFailed(true); }), [url, account]);
  useEffect(() => { const controller = new AbortController(); void read(controller.signal); return () => controller.abort(); }, [read, revision]);

  if (!request) return failed ? <section className="technician-panel"><h2>Price for the insurer</h2><p role="status">We couldn’t check whether your customer needs your price split up.</p><button type="button" onClick={() => void read()}>Check again</button></section> : null;
  if (!rows) return <section className="technician-panel" id="price-split"><h2>Price split sent</h2><p>You split your price on {invoiceDate(request.split_at!)}. It’s on the customer’s itemised invoice.</p>
    <button type="button" onClick={() => setRows(startRows(request))}>Correct it</button></section>;

  const items = rows.map(item => ({ item, cents: item.amounts.map(toCents) }));
  const wrong = items.some(({ cents }) => cents.includes(null));
  const split: SplitItem[] = items.map(({ item, cents }) => ({ source: item.source, work: item.work.trim(), labour_cents: cents[0] ?? 0, paint_cents: cents[1] ?? 0, parts_cents: cents[2] ?? 0 }));
  const done = !wrong && request.lines.every(line => splitLeft(line, split) === 0);
  const change = (key: string, update: Partial<Row>) => setRows(current => current!.map(item => item.key === key ? { ...item, ...update } : item));
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!done || busy) return;
    setBusy(true); setError('');
    try {
      const result = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ split }) });
      if (result.account !== account) throw new JourneyApiError('Your technician account changed. Refresh before continuing.', 403, false);
      setRequest(readSplitRequest(result.data)); setRows(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'We’re not sure that went through. Please try again.'); }
    finally { setBusy(false); }
  }
  return <section className="technician-panel price-split" id="price-split"><h2>Split your price for the insurer</h2>
    <p>Your customer is claiming this repair back. Enter how your price was made up, before GST. What you’re paid doesn’t change.</p>
    <form onSubmit={event => void save(event)}><fieldset disabled={busy}>
      {request.lines.map(line => {
        const own = rows.filter(item => item.source === line.source), left = splitLeft(line, split);
        return <div key={line.source} className="price-split-line"><h3>{line.source === 'booking' ? 'Your quote' : 'Extra work'}: {money(line.technician_price_cents!)}</h3>
          {own.map((item, index) => <div key={item.key} className="price-split-row" role="group" aria-label={`${line.source === 'booking' ? 'Quote' : 'Extra work'} item ${index + 1}`}>
            <label>What you did<input value={item.work} required minLength={3} maxLength={200} onChange={event => change(item.key, { work: event.currentTarget.value })} /></label>
            <div>{SPLIT_PARTS.map(([key, label], part) => <label key={key}>{label} ($)<input inputMode="decimal" placeholder="0" value={item.amounts[part]} aria-invalid={toCents(item.amounts[part]) === null}
              onChange={event => change(item.key, { amounts: item.amounts.map((value, at) => at === part ? event.currentTarget.value : value) })} /></label>)}</div>
            {own.length > 1 && <button type="button" onClick={() => setRows(rows.filter(other => other.key !== item.key))}>Remove this item</button>}
          </div>)}
          <p role="status" className="price-split-left" data-done={!wrong && left === 0}>{wrong ? 'Use numbers only, such as 120 or 120.50.' : left === 0 ? 'Adds up to your price.' : left > 0 ? `${money(left)} left to split.` : `${money(-left)} too much.`}</p>
          {rows.length < MAX_SPLIT_ROWS && <button type="button" onClick={() => setRows([...rows, row(line.source)])}>Add another item</button>}
        </div>;
      })}
      <p>Only enter what you really did and used. An insurer may check it.</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="price-split-send" disabled={!done}>{busy ? 'Sending…' : 'Send the price split'}</button>
      {request.split && <button type="button" onClick={() => { setRows(null); setError(''); }}>Cancel</button>}
    </fieldset></form>
  </section>;
}

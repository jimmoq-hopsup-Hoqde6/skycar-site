"use client";
import { useState, type FormEvent } from 'react';
import { api } from '@/features/care/journey/types';

/** Enter a gift voucher on a booking that hasn't been paid. */
export function VoucherCode({ id, onSaved }: { id: string; onSaved: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      await api(`/api/v1/care/journey/${id}/voucher`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      setCode(''); onSaved();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'We could not use that voucher. Please try again.'); }
    finally { setBusy(false); }
  }

  return <details className="friend-code"><summary>Have a gift voucher?</summary>
    <form onSubmit={save}>
      <label className="care-field">Voucher code<input value={code} onChange={event => setCode(event.target.value)} required maxLength={30} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy} placeholder="SKY-XXXX-XXXX-XXXX" /></label>
      {error && <p role="alert" className="journey-payment-error">{error}</p>}
      <button className="journey-text-button" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Use this voucher'}</button>
    </form>
  </details>;
}

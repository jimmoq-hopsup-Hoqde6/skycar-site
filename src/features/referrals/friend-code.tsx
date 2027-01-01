"use client";
import { useState, type FormEvent } from 'react';
import { showCode } from '@/domain/care/credit.mjs';
import { api } from '@/features/care/journey/types';
import { forgetFriendCode, savedFriendCode } from './saved-code';

/** On an unpaid booking. Already filled in when they came from a friend's link. It doesn't change what they pay. */
export function FriendCode({ id, account }: { id: string; account: string }) {
  const [fromLink] = useState(savedFriendCode);
  const [code, setCode] = useState(fromLink ? showCode(fromLink) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await api(`/api/v1/care/journey/${id}/friend-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      if (result.account === account) forgetFriendCode();
      setSaved(true);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'We could not save that code. Please try again.'); }
    finally { setBusy(false); }
  }

  if (saved) return <p role="status" className="care-help">Thank you. We’ve noted who sent you.</p>;
  return <details className="friend-code" open={fromLink !== ''}><summary>Did a friend send you?</summary>
    <form onSubmit={save}>
      <label className="care-field">Friend’s code<input value={code} onChange={event => setCode(event.target.value)} required maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy} /></label>
      <p className="care-help">Enter their code so they get a thank-you from us. It doesn’t change your price.</p>
      {error && <p role="alert" className="journey-payment-error">{error}</p>}
      <button className="journey-text-button" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Use this code'}</button>
    </form>
  </details>;
}

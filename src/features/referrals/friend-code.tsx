"use client";
import { useState, type FormEvent } from 'react';
import { REFERRAL_OFFER, showCode } from '@/domain/care/credit.mjs';
import { api } from '@/features/care/journey/types';
import { wholeDollars } from './dollars';
import { forgetFriendCode, savedFriendCode } from './saved-code';

/** On an unpaid booking. Already filled in when they came from a friend's link. */
export function FriendCode({ id, account, onSaved }: { id: string; account: string; onSaved: () => void }) {
  const [fromLink] = useState(savedFriendCode);
  const [code, setCode] = useState(fromLink ? showCode(fromLink) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await api(`/api/v1/care/journey/${id}/friend-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      if (result.account === account) forgetFriendCode();
      onSaved();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'We could not save that code. Please try again.'); }
    finally { setBusy(false); }
  }

  return <details className="friend-code" open={fromLink !== ''}><summary>Have a friend’s code?</summary>
    <form onSubmit={save}>
      <label className="care-field">Friend’s code<input value={code} onChange={event => setCode(event.target.value)} required maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy} /></label>
      <p className="care-help">{wholeDollars(REFERRAL_OFFER.friend_cents)} off your first Skycar job, if it’s {wholeDollars(REFERRAL_OFFER.friend_min_total_cents)} or more.</p>
      {error && <p role="alert" className="journey-payment-error">{error}</p>}
      <button className="journey-text-button" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Use this code'}</button>
    </form>
  </details>;
}

"use client";
import { useCallback, useEffect, useState } from 'react';
import { freeMonthsUsed, readMemberships } from '@/domain/technician/membership.mjs';
import { applicationApi } from './application-api';
import { day, dollars, perMonth } from './membership';
import './inbox.css';
import './membership.css';

type Item = ReturnType<typeof readMemberships>[number];
type Decision = 'approve' | 'decline' | 'give' | 'end';
const PATH = '/api/v1/operations/memberships';

function summary(item: Item) {
  const results = item.member_results ?? item.results;
  const brought = `${results.jobs_won} of ${results.jobs_sent} jobs won, worth ${dollars(results.value_cents)}${item.member_results ? ' since joining' : ''}.`;
  const price = perMonth(item.agreed_price_cents ?? item.price_cents);
  const status = {
    none: 'Not a member.',
    requested: `Asked on ${day(item.requested_at)}${item.agreed_price_cents ? ` and agreed to ${price}, as their trial is used` : ''}.`,
    declined: 'Request declined.',
    free: `On trial until ${day(item.free_until)}. ${item.agreed_price_cents ? `Has chosen to stay for ${price} after that.` : 'Ends then unless they choose to stay.'}`,
    continuing: `Agreed to ${price}. Trial ended ${day(item.free_until)}. Not being charged: Skycar can’t take membership payments yet.`,
    ended: 'Membership ended.',
  }[item.state];
  return `${status} ${brought}`;
}

/** Staff approve requests to join and see every member. Loads apart from the applications, so neither blocks the other. */
export function MembershipReview() {
  const [list, setList] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    try { setList(readMemberships((await applicationApi(PATH) as { memberships?: unknown } | null)?.memberships)); return true; }
    catch (caught) { setList(null); setError(caught instanceof Error ? caught.message : 'Memberships could not be loaded.'); return false; }
  }, []);
  useEffect(() => {
    const refresh = () => void load().then(ok => { if (ok) setError(''); });
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);

  async function decide(item: Item, decision: Decision, done: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    let problem = '';
    try { await applicationApi(PATH, { expert_id: item.expert_id, decision }); setNotice(done); }
    catch (caught) { problem = caught instanceof Error ? caught.message : 'Please try again.'; }
    if (await load() && problem) setError(problem);
    setBusy(false);
  }

  const button = (item: Item, decision: Decision, label: string, done: string, primary = false) =>
    <button type="button" className={primary ? 'membership-primary' : undefined} disabled={busy} aria-label={`${label}: ${item.business_name}`} onClick={() => void decide(item, decision, done)}>{label}</button>;
  const rows = (items: Item[]) => <ul className="membership-list">{items.map(item => <li key={item.expert_id}>
    <div><strong>{item.business_name}</strong><p>{summary(item)}</p></div>
    <div className="membership-actions">
      {item.state === 'requested' && <>{button(item, 'approve', 'Approve', `${item.business_name} is now a preferred technician.`, true)}{button(item, 'decline', 'Decline', `${item.business_name}’s request was declined.`)}</>}
      {(item.state === 'free' || item.state === 'continuing') && button(item, 'end', 'End membership', `${item.business_name}’s membership has ended.`)}
      {['none', 'declined', 'ended'].includes(item.state) && !freeMonthsUsed(item) && button(item, 'give', 'Make a member', `${item.business_name} is now a preferred technician.`)}
    </div></li>)}</ul>;

  const requests = list?.filter(item => item.state === 'requested') ?? [];
  const members = list?.filter(item => item.state === 'free' || item.state === 'continuing') ?? [];
  const others = list?.filter(item => !requests.includes(item) && !members.includes(item)) ?? [];
  if (!list && !error) return null;
  return <section className="technician-panel" aria-labelledby="membership-review-title">
    <h2 id="membership-review-title">Preferred technician membership</h2>
    <p>Members’ quotes are shown to customers first. It starts with a 6-month trial, then ends unless they choose to pay monthly.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {list && <>
      {!!requests.length && <><h3>Asking to join</h3>{rows(requests)}</>}
      <h3>Members ({members.length})</h3>{members.length ? rows(members) : <p>No members yet.</p>}
      {!!others.length && <details><summary>Other technicians ({others.length})</summary>{rows(others)}</details>}
    </>}
  </section>;
}

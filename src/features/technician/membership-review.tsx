"use client";
import { useEffect, useState } from 'react';
import { readMemberships } from '@/domain/technician/membership.mjs';
import { applicationApi } from './application-api';
import { day, dollars, perMonth } from './membership';
import './inbox.css';
import './membership.css';

type Item = ReturnType<typeof readMemberships>[number];

function status(item: Item) {
  const until = day(item.trial_until), price = perMonth(item.price_cents);
  return {
    trial: `On trial until ${until}.`,
    staying: `On trial until ${until}. Has chosen to stay for ${price}.`,
    member: `Member for ${price}. Trial ended ${until}.`,
    finished: item.required ? `Trial ended ${until}. Not being sent new jobs.` : `Trial ended ${until}. Still being sent jobs, as the rule is off.`,
  }[item.state];
}

/** Staff see where every technician's trial and membership stands. Loads apart from the applications, so neither blocks the other. */
export function MembershipReview() {
  const [list, setList] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void applicationApi('/api/v1/operations/memberships')
      .then(data => { if (current) setList(readMemberships((data as { technicians?: unknown } | null)?.technicians)); })
      .catch(caught => { if (current) setError(caught instanceof Error ? caught.message : 'Memberships could not be loaded.'); });
    return () => { current = false; };
  }, []);

  if (!list && !error) return null;
  return <section className="technician-panel" aria-labelledby="membership-review-title">
    <h2 id="membership-review-title">Technician membership</h2>
    <p>Every technician has a 6-month trial from the day they’re approved. After that they need the membership to be sent new jobs.</p>
    {error && <p role="alert">{error}</p>}
    {!!list?.length && !list[0].required && <p><strong>This rule is switched off</strong> until technicians can pay in the app, so everyone is still sent jobs.</p>}
    {list && (list.length ? <ul className="membership-list">{list.map(item => <li key={item.expert_id}><div><strong>{item.business_name}</strong>
      <p>{status(item)} {item.results.jobs_won} of {item.results.jobs_sent} jobs won, worth {dollars(item.results.value_cents)}.</p></div></li>)}</ul> : <p>No technicians yet.</p>)}
  </section>;
}

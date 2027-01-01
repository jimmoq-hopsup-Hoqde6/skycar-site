"use client";

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { AppIcon } from '@/components/app-icon';
import { addressLines, checkAddress, readGift, STATES } from '@/domain/goals/pack.mjs';
import { api } from '@/features/care/journey/types';
import { day } from '@/features/technician/membership';

const FIELDS = [['name', 'Name on the parcel', 'name', 100], ['street', 'Street address or PO Box', 'street-address', 150], ['suburb', 'Suburb', 'address-level2', 80]] as const;

type Pack = ReturnType<typeof readGift>;

function Gift({ locked }: { locked: boolean }) {
  return <span className="goal-badge" data-metal="black" data-locked={locked || undefined} aria-hidden="true"><AppIcon name="gift"/>{locked && <span className="goal-lock"><AppIcon name="lock"/></span>}</span>;
}

/** The technician's gift bar (docs/GOALS.md): steps to a locked gift. What it is stays a surprise, and turnover is never mentioned. Once
 * it is unlocked, "Collect" asks where to post it, and the address can change until it is sent. */
export function Reward({ pack, account, onSaved }: { pack: Pack; account: string; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wrong, setWrong] = useState<Record<string, string>>({});
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { address, errors } = checkAddress(Object.fromEntries(new FormData(event.currentTarget)));
    setWrong(errors); setError('');
    if (!address || busy) return;
    setBusy(true);
    try {
      await api('/api/v1/technician/goals', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify(address) });
      await onSaved(); setEditing(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    setBusy(false);
  }
  const problem = (name: string) => wrong[name] && <span className="pack-wrong" id={`pack-${name}`}>{wrong[name]}</span>;
  const described = (name: string) => ({ 'aria-invalid': !!wrong[name] || undefined, 'aria-describedby': wrong[name] ? `pack-${name}` : undefined });
  const ready = pack.earned && !pack.address && !pack.sent_at;
  return <section className="goals-pack" aria-labelledby="goals-pack" data-ready={ready || undefined}>
    <h2 id="goals-pack">{pack.sent_at ? 'Your gift is on its way' : pack.earned ? 'You’ve unlocked a gift' : pack.previous_sent_at ? 'Your next gift from Skycar' : 'A gift from Skycar'}</h2>
    <div className="reward-track">
      <progress value={pack.percent} max={100} aria-label="On the way to your gift"/>
      <ol aria-hidden="true">{[20, 40, 60, 80].map(step => <li key={step}><span className="reward-step" data-passed={pack.percent >= step || undefined}>{pack.percent >= step && <AppIcon name="check"/>}</span></li>)}<li><Gift locked={!pack.earned}/></li></ol>
      <div className="reward-bar" aria-hidden="true"><i style={{ width: `${pack.percent}%` }}/></div>
    </div>
    {pack.sent_at ? <p>We posted it on {day(pack.sent_at)}. Thank you for the great work.</p>
      : !pack.earned ? <>{pack.previous_sent_at && <p>We posted your last gift on {day(pack.previous_sent_at)}. Thank you for the great work.</p>}<p>The bar fills as you finish jobs. What’s inside is a surprise.</p></>
      : pack.address && !editing ? <><p>We’ll send it to:</p><address>{addressLines(pack.address).map(line => <span key={line}>{line}</span>)}</address><button type="button" className="goals-button goals-quiet" onClick={() => setEditing(true)}>Change the address</button></>
      : !editing ? <><p>Thank you for your great work. We’ll send it to your home, and what’s inside is a surprise.</p><button type="button" className="goals-button" onClick={() => setEditing(true)}>Collect</button></>
      : <form noValidate onSubmit={event => void save(event)} onChange={event => { const { name } = event.target as unknown as HTMLInputElement; setWrong(now => ({ ...now, [name]: '' })); }}>
        <p>Where should we send your gift?</p>
        <fieldset disabled={busy}>
          {FIELDS.map(([name, label, complete, max]) => <label key={name}>{label}<input name={name} autoComplete={complete} maxLength={max} defaultValue={pack.address?.[name]} {...described(name)}/>{problem(name)}</label>)}
          <div className="pack-pair">
            <label>State<select name="state" autoComplete="address-level1" defaultValue={pack.address?.state ?? ''} {...described('state')}><option value="">Choose</option>{STATES.map(state => <option key={state}>{state}</option>)}</select>{problem('state')}</label>
            <label>Postcode<input name="postcode" autoComplete="postal-code" inputMode="numeric" maxLength={4} defaultValue={pack.address?.postcode} {...described('postcode')}/>{problem('postcode')}</label>
          </div>
          <button type="submit" className="goals-button">{busy ? 'Saving…' : 'Send it here'}</button>
        </fieldset>
        <p className="goals-note">We only use this address for the parcel, and delete it once it’s sent.</p>
      </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

/** The same bar in one line on the technician's job inbox. */
export function RewardCard({ pack, href }: { pack: Pack; href: string }) {
  return <Link className="goals-card" href={href}>
    <Gift locked={!pack.earned}/>
    {pack.earned ? <span><strong>You’ve unlocked a gift</strong><small>We’ll send it to your home. Tell us where.</small></span>
      : <span><strong>{pack.previous_sent_at ? 'Your next gift from Skycar' : 'A gift from Skycar'}</strong><progress className="goal-progress" value={pack.percent} max={100} aria-label="On the way to your gift"/><small>It fills as you finish jobs.</small></span>}
    <AppIcon name="arrow"/>
  </Link>;
}

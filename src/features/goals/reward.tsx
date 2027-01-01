"use client";

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { AppIcon } from '@/components/app-icon';
import { addressLines, checkAddress, readPack, rewardTrack, STATES } from '@/domain/goals/pack.mjs';
import { api } from '@/features/care/journey/types';
import { day } from '@/features/technician/membership';

const FIELDS = [['name', 'Name on the parcel', 'name', 100], ['street', 'Street address or PO Box', 'street-address', 150], ['suburb', 'Suburb', 'address-level2', 80]] as const;

type Pack = ReturnType<typeof readPack>;
const money = (dollars: number) => `$${dollars.toLocaleString('en-AU')}`;

function Gift({ locked }: { locked: boolean }) {
  return <span className="goal-badge" data-metal="black" data-locked={locked || undefined} aria-hidden="true"><AppIcon name="gift"/>{locked && <span className="goal-lock"><AppIcon name="lock"/></span>}</span>;
}

/** The technician's reward bar (docs/GOALS.md): numbered steps to a locked reward. What the reward is stays a surprise. Once it is
 * unlocked, "Collect" asks where to post it, and the address can change until it is sent. */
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
  const track = rewardTrack(pack), ready = pack.earned && !pack.address && !pack.sent_at;
  return <section className="goals-pack" aria-labelledby="goals-pack" data-ready={ready || undefined}>
    <h2 id="goals-pack">{pack.sent_at ? 'Your reward is on its way' : pack.earned ? 'You’ve unlocked a reward' : 'Your next reward'}</h2>
    <div className="reward-track">
      <progress value={track.done} max={track.target} aria-label="Your turnover on the way to the reward"/>
      <ol aria-hidden="true">{track.steps.map(({ dollars, passed }, index) => <li key={dollars} data-passed={passed || undefined}>
        {index === track.steps.length - 1 ? <Gift locked={!pack.earned}/> : <span className="reward-step">{passed && <AppIcon name="check"/>}</span>}
        <span>${dollars / 1000}k</span></li>)}</ol>
      <div className="reward-bar" aria-hidden="true"><i style={{ width: `${track.percent}%` }}/></div>
    </div>
    {pack.sent_at ? <p>We posted it on {day(pack.sent_at)}. Thank you for the great work.</p>
      : !pack.earned ? <><p><strong>{money(track.done)}</strong> of {money(track.target)} turnover</p><p className="goals-note">What’s inside is a surprise. We count your own prices for finished jobs, before GST and the Skycar fee.</p></>
      : pack.address && !editing ? <><p>We’ll send it to:</p><address>{addressLines(pack.address).map(line => <span key={line}>{line}</span>)}</address><button type="button" className="goals-button goals-quiet" onClick={() => setEditing(true)}>Change the address</button></>
      : !editing ? <><p>We’ll send it to your home. What’s inside is a surprise.</p><button type="button" className="goals-button" onClick={() => setEditing(true)}>Collect</button></>
      : <form noValidate onSubmit={event => void save(event)} onChange={event => { const { name } = event.target as unknown as HTMLInputElement; setWrong(now => ({ ...now, [name]: '' })); }}>
        <p>Where should we send your reward?</p>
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
  const track = rewardTrack(pack);
  return <Link className="goals-card" href={href}>
    <Gift locked={!pack.earned}/>
    {pack.earned ? <span><strong>You’ve unlocked a reward</strong><small>We’ll send it to your home. Tell us where.</small></span>
      : <span><strong>Your next reward</strong><progress className="goal-progress" value={track.done} max={track.target} aria-label="Your turnover on the way to the reward"/><small>{money(track.done)} of {money(track.target)} turnover</small></span>}
    <AppIcon name="arrow"/>
  </Link>;
}

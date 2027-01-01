"use client";

import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { AppIcon } from '@/components/app-icon';
import { addressLines, checkAddress, readGift, STATES } from '@/domain/goals/pack.mjs';
import { api } from '@/features/care/journey/types';
import { day } from '@/features/technician/membership';
import './goals.css';

const FIELDS = [['name', 'Name on the parcel', 'name', 100], ['street', 'Street address or PO Box', 'street-address', 150], ['suburb', 'Suburb', 'address-level2', 80]] as const;

type Pack = ReturnType<typeof readGift>;

type Side = 'customer' | 'technician';
const COPY = {
  technician: { api: '/api/v1/technician/goals', page: '/technician/goals', word: 'gift', locked: 'A gift from Skycar', next: 'Your next gift from Skycar', fills: 'The bar fills as you finish jobs.', thanks: 'Thank you for your great work.' },
  customer: { api: '/api/v1/garage/goals', page: '/garage#reward', word: 'reward', locked: 'A reward from Skycar', next: 'Your next reward from Skycar', fills: 'The bar grows with every finished job.', thanks: 'Thank you for choosing Skycar.' },
} as const;
const title = (pack: Pack, { word, locked, next }: typeof COPY[Side]) => pack.needs_garage ? 'Unlock your reward bar' : pack.sent_at ? `Your ${word} is on its way` : pack.earned ? `You’ve unlocked a ${word}`
  : pack.close ? `You’re close to unlocking a ${word}` : pack.previous_sent_at ? next : locked;

// The unlock plays once on each device for each gift. Without storage it plays each time.
function firstLook(pack: Pack, side: Side, account: string) {
  if (!pack.earned || pack.sent_at) return false;
  const key = `skycar-reward-seen:${side}:${account}`, which = pack.previous_sent_at ?? 'first';
  try { if (localStorage.getItem(key) === which) return false; localStorage.setItem(key, which); } catch { /* it plays again */ }
  return true;
}

function Medal({ locked }: { locked: boolean }) {
  return <span className="reward-medal" data-locked={locked || undefined} aria-hidden="true"><span><AppIcon name="gift"/></span><i><AppIcon name="lock"/></i></span>;
}

/** Ways to move the bar further. How many points it takes in all is never said. */
function Bonuses({ bonus, onAddCar }: { bonus: NonNullable<Pack['bonus']>; onAddCar?: () => void }) {
  const carsLeft = bonus.cars_max - bonus.cars;
  const car = <><AppIcon name="garage"/><span><strong>{carsLeft > 0 ? 'Add another car' : 'Your extra cars count'}</strong><small>{carsLeft > 0 ? bonus.cars ? 'One counts already. One more can.' : 'Up to two, with their number plates.' : `${bonus.cars * bonus.car_points} bonus points are yours.`}</small></span>{carsLeft > 0 && <b>+{bonus.car_points} points</b>}</>;
  return <section className="reward-bonus" aria-labelledby="reward-bonus"><h3 id="reward-bonus">Get there sooner</h3>
    {carsLeft > 0 && onAddCar ? <button type="button" onClick={onAddCar}>{car}</button> : <div>{car}</div>}
    {bonus.invite && <Link href="/garage/invite"><AppIcon name="person"/><span><strong>Invite a friend</strong><small>{bonus.friends ? `${bonus.friends} ${bonus.friends === 1 ? 'friend counts' : 'friends count'} already.` : 'Any first job counts, once it’s finished.'}</small></span><b>+{bonus.friend_points} points</b></Link>}
  </section>;
}

/** The surprise bar for a technician's gift or a customer's reward (docs/GOALS.md). What it is stays a surprise, and turnover, spending
 * and amounts are never mentioned. Once it is unlocked, "Collect" asks where to post it, and the address can change until it is sent. */
export function Reward({ side, pack, account, onSaved, onAddCar }: { side: Side; pack: Pack; account: string; onSaved: () => Promise<void>; onAddCar?: () => void }) {
  const copy = COPY[side];
  const [unlocking, setUnlocking] = useState(false);
  useEffect(() => { queueMicrotask(() => { if (firstLook(pack, side, account)) setUnlocking(true); }); }, [pack, side, account]);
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
      await api(copy.api, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify(address) });
      await onSaved(); setEditing(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    setBusy(false);
  }
  const problem = (name: string) => wrong[name] && <span className="pack-wrong" id={`pack-${name}`}>{wrong[name]}</span>;
  const described = (name: string) => ({ 'aria-invalid': !!wrong[name] || undefined, 'aria-describedby': wrong[name] ? `pack-${name}` : undefined });
  return <section id="reward" className="goals-pack" aria-labelledby="goals-pack" data-unlocking={unlocking || undefined}>
    <Medal locked={!pack.earned}/>
    <h2 id="goals-pack">{title(pack, copy)}</h2>
    <progress value={pack.percent} max={100} aria-label={`On the way to your ${copy.word}`}/>
    <div className="reward-bar" aria-hidden="true"><i style={{ width: `${pack.percent}%` }}/></div>
    {pack.sent_at ? <p>We posted it on {day(pack.sent_at)}. {copy.thanks}</p>
      : !pack.earned ? <>{pack.previous_sent_at && <p>We posted your last {copy.word} on {day(pack.previous_sent_at)}. {copy.thanks}</p>}<p>{copy.fills} What’s inside is a surprise.</p>{pack.bonus && <Bonuses bonus={pack.bonus} onAddCar={onAddCar}/>}</>
      : pack.address && !editing ? <><p>We’ll send it to:</p><address>{addressLines(pack.address).map(line => <span key={line}>{line}</span>)}</address><button type="button" className="goals-button goals-quiet" onClick={() => setEditing(true)}>Change the address</button></>
      : !editing ? <><p>{copy.thanks} We’ll send it to your home, and what’s inside is a surprise.</p><button type="button" className="goals-button" onClick={() => setEditing(true)}>Collect</button></>
      : <form noValidate onSubmit={event => void save(event)} onChange={event => { const { name } = event.target as unknown as HTMLInputElement; setWrong(now => ({ ...now, [name]: '' })); }}>
        <p>Where should we send your {copy.word}?</p>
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

/** The same bar in one line on the technician's job inbox, and for the customer on My Jobs and the goals page. It opens the bar. */
export function RewardCard({ side, pack }: { side: Side; pack: Pack }) {
  const copy = COPY[side];
  return <Link className="goals-card reward-card" href={copy.page}>
    <Medal locked={!pack.earned}/>
    <span><strong>{title(pack, copy)}</strong>{pack.earned ? <small>We’ll send it to your home. Tell us where.</small>
      : pack.needs_garage ? <small>Set up your Garage to open it.</small>
      : <><span className="reward-bar" aria-hidden="true"><i style={{ width: `${pack.percent}%` }}/></span><small>{copy.fills}</small></>}</span>
    <AppIcon name="arrow"/>
  </Link>;
}

/** The customer's bar lives in the Garage and opens once there is a car in it. `account` is null while the Garage checks who is signed
 * in: the bar is hidden then, and a half-typed address is kept for the same person. */
export function useGarageReward(account: string | null, hasCar: boolean, onAddCar?: () => void) {
  const [state, setState] = useState<{ account: string; pack: Pack } | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const { account: owner, data } = await api(COPY.customer.api, { signal });
      if (!signal?.aborted) setState(owner && data.pack ? { account: owner, pack: readGift(data.pack) } : null);
    } catch { /* the cars matter more */ }
  }, []);
  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    queueMicrotask(() => void load(controller.signal));
    return () => controller.abort();
  }, [account, hasCar, load]);
  const open = !!state && !state.pack.needs_garage;
  // My Jobs links straight to the bar, which is only here once it has loaded.
  useEffect(() => { if (open && location.hash === '#reward') document.getElementById('reward')?.scrollIntoView({ block: 'center' }); }, [open]);
  if (!state || account && state.account !== account) return { invitation: null, bar: null };
  if (open) return { invitation: null, bar: <div className="goals garage-reward" hidden={!account}><Reward key={state.account} side="customer" pack={state.pack} account={state.account} onSaved={() => load()} onAddCar={onAddCar}/></div> };
  return { bar: null, invitation: account && !hasCar ? <div className="goals garage-reward"><section className="goals-pack" aria-labelledby="goals-pack">
    <Medal locked/>
    <h2 id="goals-pack">{title(state.pack, COPY.customer)}</h2>
    <p>Add your first car to set up your Garage and open it. Jobs you’ve already finished count too.</p>
    {onAddCar && <button type="button" className="goals-button" onClick={onAddCar}>Set up my Garage</button>}
  </section></div> : null };
}

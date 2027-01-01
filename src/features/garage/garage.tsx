'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AppIcon } from '@/components/app-icon';
import { ApiError, garageApi, garageAccountPage, type Vehicle, type Page } from './types';
import { SamplePicture } from './sample-picture';
import { GarageFrame } from './garage-frame';
import { CleaningAdvert } from '@/features/care/cleaning-advert';
import { YourRequest } from '@/features/care/your-request';
import { VehicleEditor } from './vehicle-editor';
import { PlateStep, usePlateLookup, type ByHand } from './plate-step';
import { AddScannedCar } from './add-scanned-car';
import { GuestBookings } from './guest-bookings';
import { garageYears } from '@/domain/garage/car-looks';
import { PhotoPreview } from './photo-preview';
import { useOwnPhoto } from './own-photo';
import type { CarScanMode } from '@/server/vehicle/identify-http';
import { useGarageReward } from '@/features/goals/reward';
import { GarageInvoices } from '@/features/invoices/invoices';

type Command = { kind: 'save' | 'archive'; vehicle: Vehicle | null; accountId: string; key: string; body: string; path: string; method: 'POST' | 'PATCH'; inFlight: boolean };
type Mutation = { command: Command; status: 'pending' | 'uncertain' | 'success' | 'error'; result?: Vehicle; error?: ApiError };
const asError = (error: unknown) => error instanceof ApiError ? error : new ApiError('INTERNAL_ERROR', 'Something went wrong. Please try again.', {}, true);

export function Garage({ plateLookup = 'off', cleaningPlans = false }: { plateLookup?: CarScanMode; cleaningPlans?: boolean }) {
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState<Page<Vehicle>>({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [editor, setEditor] = useState<Vehicle | 'new' | null>(null);
  // Adding a car starts with its number plate. Null while on that step; otherwise what the form by hand starts with.
  const [byHand, setByHand] = useState<ByHand | null>(null);
  const plate = usePlateLookup(plateLookup, setByHand), { reset: resetPlate } = plate;
  const [notice, setNotice] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const ownPhoto = useOwnPhoto(accountId);
  // The account whose bookings sent without signing in have been looked up. They can bring a car along.
  const [bookingsFor, setBookingsFor] = useState<string | null>(null);
  const [mutation, setMutation] = useState<Mutation | null>(null);
  // The immutable command outlives the editor. No payload is persisted to disk.
  const pending = useRef<Command | null>(null);
  const verifying = useRef(true);
  const verifiedAccount = useRef<string | null>(null);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback((cursor: string | null = null) => {
    controller.current?.abort();
    const current = new AbortController(); controller.current = current;
    return garageAccountPage(`?archived=${archived}&limit=20${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`, { signal: current.signal }).then(result => {
      if (current.signal.aborted) return;
      const sameAccount = verifiedAccount.current === result.accountId;
      verifiedAccount.current = result.accountId;
      if (!sameAccount) {
        // A replacement account must never see or replay the previous command.
        pending.current = null; setMutation(null); setEditor(null); setByHand(null); resetPlate(); setNotice('');
      }
      setAccountId(result.accountId);
      setPage(previous => ({ items: cursor && sameAccount ? [...previous.items, ...result.page.items] : result.page.items, nextCursor: result.page.nextCursor }));
      setError(null);
      verifying.current = false;
    }).catch(err => {
      if (current.signal.aborted) return;
      verifying.current = true;
      setAccountId(null); setPage({ items: [], nextCursor: null }); setNotice('');
      setError(asError(err));
    }).finally(() => { if (!current.signal.aborted) setLoading(false); });
  }, [archived, resetPlate]);

  const revalidate = useCallback(() => {
    // Redact first. The same command stays locked until identity is verified.
    verifying.current = true;
    setAccountId(null); setPage({ items: [], nextCursor: null }); setNotice('');
    if (!pending.current) { setEditor(null); setMutation(null); }
    setLoading(true); setError(null);
    void load();
  }, [load]);
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; controller.current?.abort(); };
  }, [load]);
  useEffect(() => {
    const revalidateVisible = () => { if (document.visibilityState === 'visible') revalidate(); };
    window.addEventListener('focus', revalidate);
    window.addEventListener('pageshow', revalidate);
    document.addEventListener('visibilitychange', revalidateVisible);
    return () => {
      window.removeEventListener('focus', revalidate);
      window.removeEventListener('pageshow', revalidate);
      document.removeEventListener('visibilitychange', revalidateVisible);
    };
  }, [revalidate]);

  useEffect(() => {
    // Reconcile an asynchronous result only after the latest account check.
    let active = true;
    queueMicrotask(() => {
      if (!active || verifying.current || !mutation || !accountId || loading || mutation.command.accountId !== accountId || pending.current !== mutation.command) return;
      if (mutation.status === 'success') {
        pending.current = null; setMutation(null); setEditor(null); setByHand(null); resetPlate();
        setNotice(mutation.command.kind === 'archive' ? 'Vehicle archived. Its history is still available in Archived.' : `${mutation.result!.make} ${mutation.result!.model} saved to your Garage.`);
        setLoading(true); void load();
      } else if (mutation.status === 'error') {
        pending.current = null;
        if (['ACCOUNT_CHANGED', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND'].includes(mutation.error!.code)) revalidate();
      }
    });
    return () => { active = false; };
  }, [mutation, accountId, loading, load, revalidate, resetPlate]);

  function refresh(cursor: string | null = null) { setLoading(true); setError(null); void load(cursor); }
  function changeFilter(value: boolean) {
    if (value === archived || pending.current || verifying.current) return;
    setPage({ items: [], nextCursor: null }); setLoading(true); setError(null); setArchived(value);
  }

  async function run(command: Command) {
    if (verifying.current || !accountId || command.accountId !== accountId || command.inFlight) return;
    command.inFlight = true;
    pending.current = command; setMutation({ command, status: 'pending' });
    try {
      const result = await garageApi<Vehicle>(command.path, { method: command.method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': command.key, 'X-Skycar-Account': command.accountId }, body: command.body });
      if (mounted.current && pending.current === command) setMutation({ command, status: 'success', result });
    } catch (err) {
      if (mounted.current && pending.current === command) {
        const next = asError(err);
        setMutation({ command, status: next.retryable ? 'uncertain' : 'error', error: next });
      }
    } finally { command.inFlight = false; }
  }
  // An empty Garage asks for the first car's plate straight away, without a tap on "Add".
  const first = plateLookup !== 'off' && !!accountId && bookingsFor === accountId && !loading && !error && !archived && !page.items.length && !editor;
  const open = editor ?? (first ? 'new' : null);
  function save(body: string) {
    if (verifying.current || !accountId || !open) return;
    const vehicle = open === 'new' ? null : open;
    const command = pending.current ?? { kind: 'save', vehicle, accountId, key: crypto.randomUUID(), body, path: vehicle ? `/${vehicle.id}` : '', method: vehicle ? 'PATCH' : 'POST', inFlight: false } satisfies Command;
    if (command.kind === 'save') void run(command);
  }
  function archive(vehicle: Vehicle) {
    if (verifying.current || !accountId) return;
    if (!pending.current && !window.confirm(`Archive your ${vehicle.make} ${vehicle.model}? Its saved history will remain available in Archived.`)) return;
    const command = pending.current ?? { kind: 'archive', vehicle, accountId, key: crypto.randomUUID(), body: JSON.stringify({ expected_revision: vehicle.revision }), path: `/${vehicle.id}/archive`, method: 'POST', inFlight: false } satisfies Command;
    if (command.kind === 'archive') void run(command);
  }
  const visibleMutation = accountId && mutation?.command.accountId === accountId && !loading && !error ? mutation : null;
  const archiveError = visibleMutation?.command.kind === 'archive' ? visibleMutation.error : null;
  const archiving = visibleMutation?.command.kind === 'archive' && visibleMutation.status === 'pending' ? visibleMutation.command.vehicle!.id : null;
  const byPlate = open === 'new' && plateLookup !== 'off' && !byHand && !visibleMutation?.error;
  const saving = visibleMutation?.status === 'pending' || visibleMutation?.status === 'success';
  const closeEditor = () => { setEditor(null); setByHand(null); resetPlate(); setMutation(null); refresh(); };
  const locked = loading || !accountId || !!mutation && ['pending', 'uncertain', 'success'].includes(mutation.status);
  const addCar = () => { setNotice(''); setMutation(null); setByHand(null); setEditor('new'); };
  const reward = useGarageReward(archived || editor || error || loading && !page.items.length ? null : accountId, !!page.items.length, first ? undefined : addCar);
  return <GarageFrame>
    <header className="garage-header"><div><h1>Your Garage</h1><p>Your cars, their dates and their story.</p></div>
      {!error && !loading && !archived && !open && <button className="primary-button" disabled={locked} onClick={addCar}><AppIcon name="plus"/><span>Add a vehicle</span></button>}
    </header>
    {/* A request sent from this phone shows here even when nobody is signed in. */}
    {!editor && <YourRequest sendingOnly/>}
    {accountId && !error && !archived && !editor && <GuestBookings key={`bookings-${accountId}`} onLoaded={() => setBookingsFor(accountId)} onAdded={() => refresh()}/>}
    {accountId && !loading && !error && !archived && !editor && bookingsFor === accountId && <AddScannedCar key={accountId} className="primary-button" onAdded={() => refresh()}/>}
    {reward.invitation}
    {notice && <p className="garage-notice" role="status">{notice}</p>}
    {ownPhoto.field}{plateLookup === 'on' && plate.photo.field}{ownPhoto.status}
    {open && accountId && !loading && !error && (byPlate
      ? <PlateStep lookup={plate} mode={plateLookup} saved={page.items} saving={saving} first={first} onSave={save} onByHand={setByHand} onClose={closeEditor}/>
      : <VehicleEditor vehicle={open === 'new' ? null : open} start={byHand?.car} note={byHand?.note} attempt={visibleMutation?.command} saving={saving} error={visibleMutation?.error ?? null} onClose={closeEditor} onSave={save}/>)}
    {(!editor || !accountId || loading || error) && !(first && byHand) && <>
      <div className="garage-toolbar"><div className="garage-tabs" aria-label="Vehicle filter">
        <button aria-pressed={!archived} disabled={locked} onClick={() => { changeFilter(false); }}>My vehicles</button>
        <button aria-pressed={archived} disabled={locked} onClick={() => { changeFilter(true); }}>Archived</button>
      </div><span className="privacy-note">Private to your account</span></div>
      {archiveError && <div className="form-error" role="alert"><p>{archiveError.message}</p>{archiveError.retryable ? <button className="secondary-button" disabled={!!archiving} onClick={() => void archive(visibleMutation!.command.vehicle!)}>Retry same archive</button> : <button className="secondary-button" onClick={() => { setMutation(null); refresh(); }}>Reload vehicles</button>}</div>}
      {error && <section className="garage-empty" role="alert"><h2>{error.code === 'UNAUTHENTICATED' ? 'Your Garage is private' : 'We couldn’t load your Garage'}</h2><p>{error.message}</p>{mutation && <p>Your last change is still unresolved. New changes are paused. Verify the original account to recover the same attempt.</p>}{error.code === 'UNAUTHENTICATED' ? <Link className="secondary-button" href="/auth/sign-in?next=%2Fgarage">Sign in</Link> : <button className="secondary-button" onClick={() => revalidate()}>Try again</button>}</section>}
      {loading && !page.items.length && <div className="garage-loading" role="status">Loading your vehicles…<div className="vehicle-skeleton" /></div>}
      {!loading && !error && !page.items.length && !first && (archived || bookingsFor === accountId && !reward.invitation) && <section className="garage-empty"><div className="empty-symbol" aria-hidden="true">{archived ? '↗' : '+'}</div><h2>{archived ? 'No archived vehicles' : 'Every car has a story'}</h2><p>{archived ? 'Cars you archive will appear here with their saved history.' : 'Start yours by adding a vehicle to your Garage.'}</p>{!archived && <button className="primary-button" disabled={locked} onClick={() => { setMutation(null); setEditor('new'); }}>Add your first vehicle</button>}</section>}
      {!error && <div className="vehicles-grid">{page.items.map(vehicle => <article className="vehicle-card" key={vehicle.id}>
        {accountId && !loading && <PhotoPreview key={accountId} vehicleId={vehicle.id} accountId={accountId} version={ownPhoto.version(vehicle.id)} empty={<div className="own-photo"><SamplePicture vehicle={vehicle} id={vehicle.id}/>
          {!vehicle.archived_at && <button type="button" className="secondary-button" aria-label={`Add your own photo of the ${vehicle.make} ${vehicle.model}`} disabled={ownPhoto.busy} onClick={() => ownPhoto.choose(vehicle)}>Add your own photo</button>}</div>}/>}
        <div className="vehicle-identity"><p>{vehicle.make}</p><h2>{vehicle.model}</h2><p className="muted">{[garageYears(vehicle), vehicle.variant].filter(Boolean).join(' · ') || 'Year not added'}</p>
          {vehicle.registration && <span className="vehicle-plate">{vehicle.registration}{vehicle.registration_state && <small>{vehicle.registration_state}</small>}</span>}</div>
        <Link className="primary-button vehicle-open" href={`/garage/vehicles/${vehicle.id}`} aria-label={`Open ${vehicle.make} ${vehicle.model}`}>Open <AppIcon name="arrow"/></Link>
        {!vehicle.archived_at && <div className="vehicle-actions"><button className="text-button" disabled={locked} onClick={() => { setNotice(''); setMutation(null); setEditor(vehicle); }}>Edit details</button>
          <button className="text-button archive-button" disabled={locked} onClick={() => void archive(vehicle)}>{archiving === vehicle.id ? 'Archiving…' : 'Archive vehicle'}</button></div>}
      </article>)}</div>}
      {page.nextCursor && !error && <button className="secondary-button load-more" disabled={loading} onClick={() => refresh(page.nextCursor)}>{loading ? 'Loading…' : 'Load more vehicles'}</button>}
    </>}
    {reward.bar}
    {cleaningPlans && accountId && !loading && !error && !editor && !archived && !!page.items.length && <CleaningAdvert place="garage" car={page.items.length === 1 ? page.items[0].id : undefined}/>}
    {accountId && !loading && !error && !editor && <GarageInvoices key={accountId} accountId={accountId} />}
    {!loading && !error && !editor && <div className="garage-quick-actions"><Link href="/care/request/garage"><AppIcon name="care"/><span>Request car care</span><AppIcon name="arrow"/></Link><Link href="/garage/jobs"><AppIcon name="jobs"/><span>Follow your requests</span><AppIcon name="arrow"/></Link></div>}
    <footer className="garage-footer">Your vehicle details stay connected to your account. · <Link href="/auth/sign-out" style={{ whiteSpace: "nowrap" }}>Sign out on this device</Link></footer>
  </GarageFrame>;
}

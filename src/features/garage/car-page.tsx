'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { garageColour, garageYears } from '@/domain/garage/car-looks';
import { adelaideToday, calendarFile, carStatus, COVERS, dueItems, dueText, FUELS, latestReading, showDate, showKm, TRANSMISSIONS } from '@/domain/garage/car-page.mjs';
import { invoiceDate, invoiceTitle, type InvoiceSummary } from '@/domain/care/invoice.mjs';
import { api, money } from '@/features/care/journey/types';
import { PAINTS } from '@/features/quoting/car-paint';
import { SamplePicture } from './sample-picture';
import { ownPhotoFile, PHOTO_TYPES } from './own-photo';
import { GarageFrame } from './garage-frame';
import { GarageIcon, type GarageIconName } from './garage-icon';
import { ApiError, garageApi, garageCarRead, type CarDetails, type CarEntry, type CarFile, type CarPageData, type HistoryEvent, type Page, type Vehicle } from './types';
import { VehicleEditor } from './vehicle-editor';
import './car-page.css';

const TABS = ['Overview', 'History', 'Reminders', 'Documents', 'Photos', 'Notes'] as const;
type Tab = (typeof TABS)[number];
type Form = 'car' | 'more' | 'odometer' | 'service' | 'next-service' | 'rego' | 'insurance' | 'reminder' | 'note' | 'document' | 'photo';
type Send = (path: string, init: RequestInit) => Promise<unknown>;
const TITLES: Record<Form, string> = { car: 'Edit your car', more: 'Fuel, gearbox and VIN', odometer: 'Add a reading', service: 'Log a service', 'next-service': 'Next service', rego: 'Registration', insurance: 'Insurance', reminder: 'Add a reminder', note: 'Add a note', document: 'Add a document', photo: 'Add a photo' };
const MAX_BYTES = 4_000_000;
const message = (error: unknown) => error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
const when = (value: string) => new Date(value).toLocaleDateString('en-AU', { timeZone: 'Australia/Adelaide', day: 'numeric', month: 'short', year: 'numeric' });
const number = (value: FormDataEntryValue | null) => { const digits = String(value ?? '').replace(/[ ,]/g, ''); return digits === '' ? null : Number(digits); };
const words = (value: FormDataEntryValue | null) => String(value ?? '').trim() || null;

const EVENTS: Record<string, [title: string, icon: GarageIconName]> = {
  vehicle_added: ['Added to Garage', 'car'], vehicle_updated: ['Vehicle details updated', 'pencil'], vehicle_archived: ['Vehicle archived', 'car'], vehicle_details_updated: ['Details updated', 'pencil'],
  vehicle_photo_added: ['Photo added', 'camera'], document_added: ['Document added', 'document'], odometer_added: ['Odometer reading added', 'gauge'], service_added: ['Service logged', 'wrench'],
  reminder_done: ['Reminder done', 'check'], care_service_completed: ['Skycar service completed', 'wrench'],
};
const CHANGED: Record<string, string> = { fuel: 'Fuel', transmission: 'Gearbox', vin: 'VIN', rego_expires_on: 'Registration', service_due_on: 'Next service', service_due_km: 'Next service', insurance_cover: 'Insurance', insurer: 'Insurance', insurance_renews_on: 'Insurance' };

function Activity({ events }: { events: HistoryEvent[] }) {
  return <ul className="car-activity">{events.map(event => {
    const [title, icon] = EVENTS[event.event_type] ?? [event.event_type.replaceAll('_', ' '), 'note' as const];
    const { km, body, changed_fields: fields } = event.payload ?? {};
    const parts = [typeof km === 'number' && showKm(km), typeof body === 'string' && body,
      event.event_type === 'vehicle_details_updated' && Array.isArray(fields) && [...new Set(fields.map(name => CHANGED[name]))].filter(Boolean).join(', '), when(event.occurred_at)].filter(Boolean);
    return <li key={event.id}><span className="car-dot"><GarageIcon name={icon}/></span><span><strong>{title}</strong><small>{parts.join(' · ')}</small></span></li>;
  })}</ul>;
}

function History({ id, first }: { id: string; first: Page<HistoryEvent> }) {
  const [more, setMore] = useState<Page<HistoryEvent> | null>(null), [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const next = more ? more.nextCursor : first.nextCursor;
  async function load() {
    setState('loading');
    try {
      const page = await garageApi<Page<HistoryEvent>>(`/${id}/history?limit=20&after=${encodeURIComponent(next!)}`);
      setMore({ items: [...more?.items ?? [], ...page.items], nextCursor: page.nextCursor }); setState('idle');
    } catch { setState('failed'); }
  }
  const events = [...first.items, ...more?.items ?? []];
  return <>
    {events.length ? <Activity events={events}/> : <p className="muted">No history recorded yet.</p>}
    {state === 'failed' && <p role="alert">We couldn’t load more history.</p>}
    {next && <button type="button" className="secondary-button" disabled={state === 'loading'} onClick={() => void load()}>{state === 'loading' ? 'Loading…' : 'Load more history'}</button>}
  </>;
}

/** A pop-up form. Its retry key stays the same until what is being saved changes, so a retry never saves twice. */
function FormDialog({ form, data: latestData, onClose, onSaved, send }: { form: Form; data: CarPageData; onClose: () => void; onSaved: (notice: string) => void; send: Send }) {
  // What was on the page when the form opened, so a refresh behind it can't hide someone else's change.
  const [data] = useState(latestData);
  const dialog = useRef<HTMLDialogElement>(null), attempt = useRef({ body: '' as string | File, key: '' });
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  const { vehicle, entries } = data, details: Partial<CarDetails> = data.details ?? {}, today = adelaideToday();
  const latest = latestReading(entries);

  async function run(path: string, method: string, body: string | File, headers: Record<string, string>, notice: string) {
    if (busy) return;
    if (attempt.current.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setBusy(true); setError(null);
    try { await send(path, { method, body, headers: { ...headers, 'Idempotency-Key': attempt.current.key } }); onSaved(notice); }
    catch (caught) { setError(caught); setBusy(false); }
  }
  const save = (command: string, payload: Record<string, unknown>, notice: string) => run(`/${vehicle.id}/car`, 'POST', JSON.stringify({ command, payload }), { 'Content-Type': 'application/json' }, notice);
  // A phone photo is shrunk first, so its size doesn't matter. Kept, so a retry sends the very same photo.
  const shrunk = useRef<{ from: File; to: File } | null>(null);
  async function upload(file: FormDataEntryValue | null, kind: 'document' | 'photo') {
    if (!(file instanceof File) || !file.size) return setError(new ApiError('FILE', 'Choose a file first.'));
    if (kind === 'photo') {
      if (shrunk.current?.from !== file) {
        setBusy(true); setError(null);
        try { shrunk.current = { from: file, to: await ownPhotoFile(file) }; } catch { return setError(new ApiError('FILE', 'We couldn’t use that photo. Please choose another one.')); } finally { setBusy(false); }
      }
      file = shrunk.current.to;
    }
    if (file.size > MAX_BYTES) return setError(new ApiError('FILE', 'This file is over 4 MB. Choose a smaller one.'));
    return run(`/${vehicle.id}/${kind === 'photo' ? 'photo' : 'documents'}`, 'POST', file, { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, kind === 'photo' ? 'Photo added.' : 'Document added.');
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    if (form === 'more') void save('details', { fuel: words(f.get('fuel')), transmission: words(f.get('transmission')), vin: words(f.get('vin')) }, 'Details saved.');
    if (form === 'odometer') void save('odometer', { km: number(f.get('km')), on_date: f.get('on_date') }, 'Reading added.');
    if (form === 'service') void save('service', { on_date: f.get('on_date'), km: number(f.get('km')), body: words(f.get('body')) }, 'Service logged. Set the next one while you have the details handy.');
    if (form === 'next-service') void save('details', { service_due_on: words(f.get('service_due_on')), service_due_km: number(f.get('service_due_km')) }, 'Next service saved.');
    if (form === 'rego') void save('details', { rego_expires_on: words(f.get('rego_expires_on')) }, 'Registration date saved.');
    if (form === 'insurance') void save('details', { insurance_cover: words(f.get('insurance_cover')), insurer: words(f.get('insurer')), insurance_renews_on: words(f.get('insurance_renews_on')) }, 'Insurance saved.');
    if (form === 'reminder') void save('reminder', { body: words(f.get('body')), on_date: f.get('on_date') }, 'Reminder added.');
    if (form === 'note') void save('note', { body: words(f.get('body')) }, 'Note added.');
    if (form === 'document' || form === 'photo') void upload(f.get('file'), form);
  }
  const input = (name: string, label: string, value: string | number | null | undefined, more: Record<string, unknown> = {}) => <label>{label}<input name={name} defaultValue={value ?? ''} {...more}/></label>;
  const km = (name: string, label: string, value?: number | null, more = {}) => input(name, label, value, { inputMode: 'numeric', pattern: '[0-9 ,]*', maxLength: 9, title: 'Whole kilometres, for example 78420', ...more });
  const choice = (name: string, label: string, list: Record<string, string>, value?: string | null) => <label>{label}<select name={name} defaultValue={value ?? ''}><option value="">Not added</option>{Object.entries(list).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;
  const problem = error ? <p className="form-error" role="alert">{message(error)}</p> : null;
  return <dialog ref={dialog} className="car-dialog" aria-labelledby="car-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="car-dialog-head"><h2 id="car-dialog-title">{TITLES[form]}</h2><button type="button" className="car-round" aria-label="Close" disabled={busy} onClick={onClose}><GarageIcon name="close"/></button></div>
    {form === 'car' ? <VehicleEditor bare vehicle={vehicle} saving={busy} error={error ? error instanceof ApiError ? error : new ApiError('INTERNAL_ERROR', message(error), {}, true) : null} onClose={onClose}
      onSave={body => void run(`/${vehicle.id}`, 'PATCH', body, { 'Content-Type': 'application/json' }, 'Car details saved.')}/> : <form onSubmit={submit}>
      <div className="car-fields">
        {form === 'more' && <>{choice('fuel', 'Fuel', FUELS, details.fuel)}{choice('transmission', 'Gearbox', TRANSMISSIONS, details.transmission)}{input('vin', 'VIN (on your rego papers)', details.vin, { maxLength: 20, autoCapitalize: 'characters', autoComplete: 'off' })}</>}
        {form === 'odometer' && <>{km('km', 'Kilometres on the dash', null, { required: true, placeholder: latest?.km ? String(latest.km) : '78420' })}{input('on_date', 'Date', today, { type: 'date', required: true, max: today })}</>}
        {form === 'service' && <>{input('on_date', 'Date of the service', today, { type: 'date', required: true, max: today })}{km('km', 'Kilometres (optional)')}{input('body', 'What was done (optional)', null, { maxLength: 200 })}</>}
        {form === 'next-service' && <>{input('service_due_on', 'Due by date', details.service_due_on, { type: 'date' })}{km('service_due_km', 'Due at kilometres', details.service_due_km)}<p className="muted">It’s often on the sticker in your windscreen. Fill in one or both.</p></>}
        {form === 'rego' && input('rego_expires_on', 'Registration expires', details.rego_expires_on, { type: 'date' })}
        {form === 'insurance' && <>{choice('insurance_cover', 'Type of cover', COVERS, details.insurance_cover)}{input('insurer', 'Insurer', details.insurer, { maxLength: 80 })}{input('insurance_renews_on', 'Renews on', details.insurance_renews_on, { type: 'date' })}</>}
        {form === 'reminder' && <>{input('body', 'What to remember', null, { required: true, maxLength: 200, placeholder: 'New front tyres' })}{input('on_date', 'Date', null, { type: 'date', required: true })}</>}
        {form === 'note' && <label>Note<textarea name="body" required maxLength={2000} rows={5}/></label>}
        {form === 'document' && <label>PDF or photo, up to 4 MB<input name="file" type="file" required accept={`application/pdf,${PHOTO_TYPES}`}/></label>}
        {form === 'photo' && <label>Photo of your car<input name="file" type="file" required accept={PHOTO_TYPES}/></label>}
      </div>
      {problem}
      <div className="editor-actions"><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button></div>
    </form>}
  </dialog>;
}

function Hero({ vehicle, photo }: { vehicle: Vehicle; photo?: CarFile }) {
  const [broken, setBroken] = useState(false);
  return photo && !broken
    ? <div className="car-hero car-hero-photo"><Image unoptimized priority fill src={fileUrl(vehicle.id, photo.id)} alt={`Your ${vehicle.make} ${vehicle.model}`} onError={() => setBroken(true)}/></div>
    : <div className="car-hero"><SamplePicture vehicle={vehicle} id="hero"/></div>;
}
const fileUrl = (car: string, file: string) => `/api/v1/garage/vehicles/${car}/files/${file}`;

function Card({ icon, title, action, onAction, children }: { icon: GarageIconName; title: string; action?: string; onAction?: () => void; children: ReactNode }) {
  return <section className="car-card" aria-label={title}><h3><GarageIcon name={icon}/>{title}</h3><div>{children}</div>{action && <button type="button" className="car-link" onClick={onAction}>{action} <span aria-hidden="true">→</span></button>}</section>;
}
function Row({ icon, title, detail, tone, href, onClick }: { icon: GarageIconName; title: string; detail: string; tone?: string; href?: string; onClick?: () => void }) {
  const inside = <><span className="car-dot"><GarageIcon name={icon}/></span><span><strong>{title}</strong><small>{detail}</small></span><GarageIcon name="chevron"/></>;
  return href ? <Link className="car-row" data-tone={tone} href={href}>{inside}</Link> : <button type="button" className="car-row" data-tone={tone} onClick={onClick}>{inside}</button>;
}

function Car({ data, account, quoteHref, refresh, tab, setTab }: { data: CarPageData; account: string; quoteHref: string | null; refresh: () => Promise<void>; tab: Tab; setTab: (tab: Tab) => void }) {
  const { vehicle, entries, files, history } = data, details: Partial<CarDetails> = data.details ?? {};
  const [form, setForm] = useState<Form | null>(null), [notice, setNotice] = useState(''), [problem, setProblem] = useState(''), [working, setWorking] = useState(''), [asking, setAsking] = useState('');
  const [invoices, setInvoices] = useState<InvoiceSummary[] | 'failed' | null>(null);
  const today = adelaideToday(), items = dueItems(data.details, entries, today), status = carStatus(items), latest = latestReading(entries), locked = !!vehicle.archived_at;
  const service = items.find(item => item.id === 'service'), rego = items.find(item => item.id === 'rego');
  const photos = files.filter(file => file.purpose === 'vehicle_original'), documents = files.filter(file => file.purpose === 'vehicle_document');
  const reminders = entries.filter(entry => entry.kind === 'reminder'), notes = entries.filter(entry => entry.kind === 'note');
  const colour = garageColour(vehicle), name = `${vehicle.make} ${vehicle.model}`;
  const open = (next: Form) => { setNotice(''); setProblem(''); setForm(next); };
  const send: Send = (path, init) => garageApi(path, { ...init, headers: { ...init.headers, 'X-Skycar-Account': account } });

  useEffect(() => {
    if (tab !== 'Documents') return;
    const controller = new AbortController();
    api('/api/v1/garage/invoices', { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setInvoices(result.account === account || !result.data.invoices.length ? result.data.invoices.filter((invoice: InvoiceSummary) => invoice.vehicle_id === vehicle.id) : 'failed'); })
      .catch(() => { if (!controller.signal.aborted) setInvoices('failed'); });
    return () => controller.abort();
  }, [tab, account, vehicle.id]);

  async function act(id: string, path: string, init: RequestInit, done: string) {
    if (working) return;
    setWorking(id); setProblem(''); setNotice('');
    try { await send(path, init); await refresh(); setNotice(done); } catch (error) { setProblem(message(error)); } finally { setWorking(''); setAsking(''); }
  }
  const entryAction = (command: 'finish' | 'remove', entry: CarEntry, done: string) => act(entry.id, `/${vehicle.id}/car`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ command, payload: { entry_id: entry.id } }) }, done);
  // Removing can't be undone, so it takes a second tap.
  const remove = (id: string, what: string, go: () => void) => asking === id
    ? <span className="car-ask"><button type="button" className="car-danger" disabled={!!working} onClick={go}>{working === id ? 'Removing…' : 'Yes, remove'}</button><button type="button" className="car-link" disabled={!!working} onClick={() => setAsking('')}>Keep</button></span>
    : <button type="button" className="car-link car-quiet" aria-label={`Remove ${what}`} disabled={!!working} onClick={() => setAsking(id)}>Remove</button>;
  const removeFile = (file: CarFile, what: string) => remove(file.id, what, () => void act(file.id, `/${vehicle.id}/files/${file.id}`, { method: 'DELETE' }, 'Removed.'));
  const removeEntry = (entry: CarEntry, what: string) => locked ? null : remove(entry.id, what, () => void entryAction('remove', entry, 'Removed.'));
  function toCalendar() {
    const url = URL.createObjectURL(new Blob([calendarFile(`${name} registration expires`, details.rego_expires_on!, `rego-${vehicle.id}`)], { type: 'text/calendar' }));
    Object.assign(document.createElement('a'), { href: url, download: 'registration.ics' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  const facts: [GarageIconName, string, string | null | undefined][] = [
    ['calendar', 'Year', garageYears(vehicle)], ['plate', 'Registration', [vehicle.registration, vehicle.registration_state].filter(Boolean).join(' · ')], ['fuel', 'Fuel', details.fuel && FUELS[details.fuel]],
    ['gauge', 'Kilometres', latest && showKm(latest.km!)], ['gears', 'Gearbox', details.transmission && TRANSMISSIONS[details.transmission]],
  ];
  const missing = !details.fuel || !details.transmission || !details.vin;
  const add = (label: string, next: Form) => locked ? null : <button type="button" className="primary-button" onClick={() => open(next)}><GarageIcon name="plus"/>{label}</button>;

  return <>
    <div className="car-top">
      <section className="car-about" aria-label="Car details">
        <div className="car-title"><h1>{name}</h1>{!locked && <button type="button" className="car-edit" aria-label="Edit car" onClick={() => open('car')}><GarageIcon name="pencil"/>Edit</button>}</div>
        {(vehicle.variant || locked) && <p className="car-variant">{[vehicle.variant, locked && 'Archived'].filter(Boolean).join(' · ')}</p>}
        <dl className="car-facts">
          {facts.map(([icon, label, value]) => value ? <div key={label}><dt><GarageIcon name={icon}/><span className="sr-only">{label}</span></dt><dd>{value}</dd></div> : null)}
          {colour && <div><dt><i className="car-swatch" style={{ background: PAINTS[colour][2] }}/><span className="sr-only">Colour</span></dt><dd className="car-colour">{colour}</dd></div>}
          {details.vin && <div className="car-vin"><dt><GarageIcon name="document"/><span className="sr-only">VIN</span></dt><dd>{details.vin}</dd></div>}
        </dl>
        {!locked && <button type="button" className="car-link" onClick={() => open('more')}>{missing ? 'Add fuel, gearbox and VIN' : 'Edit fuel, gearbox and VIN'} <span aria-hidden="true">→</span></button>}
      </section>
      <Hero key={photos[0]?.id ?? 'drawn'} vehicle={vehicle} photo={photos[0]}/>
      <div className="car-shortcuts">
        <Row icon={status.tone === 'good' ? 'check' : status.tone === 'empty' ? 'calendar' : 'alert'} tone={status.tone} title={status.title} detail={status.detail} onClick={() => setTab('Reminders')}/>
        {!locked && <><Row icon="wrench" tone="blue" title="Book car care" detail="Repairs, cleaning and detailing" href={`/care/request/garage?vehicle=${vehicle.id}`}/>
          <Row icon="alert" tone="red" title="Report damage" detail="Get a price for a scratch or dent" href={quoteHref ? `${quoteHref}?car=${vehicle.id}` : `/care/request/garage?vehicle=${vehicle.id}`}/>
          <Row icon="calendar" tone="green" title="Add a reminder" detail="Never miss a date" onClick={() => open('reminder')}/></>}
      </div>
    </div>
    {notice && <p className="garage-notice" role="status">{notice}</p>}
    {problem && <p className="form-error" role="alert">{problem}</p>}
    <nav className="car-tabs" aria-label="Car sections">{TABS.map(item => <button type="button" key={item} aria-current={tab === item ? 'page' : undefined} onClick={() => setTab(item)}>{item}</button>)}</nav>

    {tab === 'Overview' && <div className="car-overview">
      <div className="car-main">
        <div className="car-cards">
          <Card icon="gauge" title="Odometer" action={locked ? undefined : 'Add reading'} onAction={() => open('odometer')}><strong>{latest ? showKm(latest.km!) : 'Not added'}</strong><small>{latest ? showDate(latest.on_date!) : 'What does the dash say?'}</small></Card>
          <Card icon="wrench" title="Next service" action={locked ? undefined : details.service_due_on || details.service_due_km ? 'Change' : 'Set reminder'} onAction={() => open('next-service')}>
            {service?.kmLeft != null ? <><strong data-late={service.kmLeft < 0}>{service.kmLeft < 0 ? `${showKm(-service.kmLeft)} overdue` : `In ${showKm(service.kmLeft)}`}</strong><small>{service.date ? `or by ${showDate(service.date)}` : `at ${showKm(details.service_due_km!)}`}</small></>
              : details.service_due_on ? <><strong data-late={service!.overdue}>{showDate(details.service_due_on)}</strong><small>{details.service_due_km ? `or at ${showKm(details.service_due_km)}` : dueText(service!)}</small></>
              : details.service_due_km ? <><strong>At {showKm(details.service_due_km)}</strong><small>Add a reading to count down</small></> : <><strong>Not set</strong><small>By date, kilometres or both</small></>}</Card>
          <Card icon="document" title="Registration" action={locked ? undefined : rego ? 'Change' : 'Set date'} onAction={() => open('rego')}>
            {rego ? <><small>{rego.overdue ? 'Expired' : 'Expires'}</small><strong data-late={rego.overdue}>{showDate(rego.date!)}</strong><button type="button" className="car-link" onClick={toCalendar}>Add to calendar</button></> : <><strong>Not set</strong><small>When does it expire?</small></>}</Card>
          <Card icon="shield" title="Insurance" action={locked ? undefined : details.insurance_cover || details.insurance_renews_on || details.insurer ? 'Change' : 'Add details'} onAction={() => open('insurance')}>
            {details.insurance_cover || details.insurance_renews_on || details.insurer ? <><strong>{details.insurance_cover ? COVERS[details.insurance_cover] : details.insurer ?? 'Saved'}</strong><small>{[details.insurance_cover && details.insurer, details.insurance_renews_on && `Renews ${showDate(details.insurance_renews_on)}`].filter(Boolean).join(' · ')}</small></> : <><strong>Not added</strong><small>Cover and renewal date</small></>}</Card>
        </div>
        <section className="car-panel" aria-label="Recent activity"><div className="car-panel-head"><h2>Recent activity</h2><button type="button" className="car-link" onClick={() => setTab('History')}>View all</button></div>
          {history.items.length ? <Activity events={history.items.slice(0, 4)}/> : <p className="muted">No history recorded yet.</p>}</section>
      </div>
      {!locked && <section className="car-panel car-quick" aria-label="Quick actions"><h2>Quick actions</h2>
        <Row icon="camera" title="Add photos" detail="Keep your car’s record up to date" onClick={() => open('photo')}/>
        <Row icon="document" title="Add a document" detail="Service records, receipts and more" onClick={() => open('document')}/>
        <Row icon="wrench" title="Log a service" detail="Done somewhere else? Keep it here" onClick={() => open('service')}/>
        <Row icon="note" title="Add a note" detail="Tyre size, paint code, spare key" onClick={() => open('note')}/>
      </section>}
    </div>}
    {tab === 'History' && <section className="car-panel" aria-label="History"><div className="car-panel-head"><h2>History</h2>{add('Log a service', 'service')}</div><History key={`${history.items[0]?.id}:${history.items.length}`} id={vehicle.id} first={history}/>
      {entries.some(entry => entry.km !== null || entry.kind === 'service') && <details className="car-past"><summary>Fix a reading or service</summary><ul className="car-list">{entries.filter(entry => ['odometer', 'service'].includes(entry.kind)).map(entry => { const text = [entry.kind === 'service' ? 'Service' : 'Reading', entry.km !== null && showKm(entry.km), showDate(entry.on_date!)].filter(Boolean).join(' · '); return <li key={entry.id}><span>{text}</span>{removeEntry(entry, text)}</li>; })}</ul></details>}</section>}
    {tab === 'Reminders' && <section className="car-panel" aria-label="Reminders"><div className="car-panel-head"><h2>Reminders</h2>{add('Add a reminder', 'reminder')}</div>
      <p className="muted">They show on this page. Skycar doesn’t send emails or alerts for them yet.</p>
      {items.length ? <ul className="car-list">{items.map(item => { const entry = reminders.find(reminder => reminder.id === item.id); return <li key={item.id} data-late={item.overdue}><span><strong>{item.label}</strong><small>{[item.date && showDate(item.date), dueText(item)].filter(Boolean).join(' · ')}</small></span>
        {!locked && (entry ? <span className="car-ask"><button type="button" className="secondary-button" aria-label={`Done: ${item.label}`} disabled={!!working} onClick={() => void entryAction('finish', entry, 'Marked as done.')}>Done</button>{removeEntry(entry, item.label)}</span>
          : <button type="button" className="car-link" aria-label={`Change ${item.label}`} onClick={() => open(item.id === 'rego' ? 'rego' : item.id === 'insurance' ? 'insurance' : 'next-service')}>Change</button>)}</li>; })}</ul>
        : <div className="car-empty"><p>Nothing to remember yet. Start with these:</p>{!locked && <div className="editor-actions"><button type="button" className="secondary-button" onClick={() => open('rego')}>Rego</button><button type="button" className="secondary-button" onClick={() => open('next-service')}>Next service</button><button type="button" className="secondary-button" onClick={() => open('insurance')}>Insurance</button></div>}</div>}
      {reminders.some(entry => entry.done_at) && <details className="car-past"><summary>Done</summary><ul className="car-list">{reminders.filter(entry => entry.done_at).map(entry => <li key={entry.id}><span><strong>{entry.body}</strong><small>Done {when(entry.done_at!)}</small></span>{removeEntry(entry, entry.body!)}</li>)}</ul></details>}</section>}
    {tab === 'Documents' && <section className="car-panel" aria-label="Documents"><div className="car-panel-head"><h2>Documents</h2>{add('Add a document', 'document')}</div>
      <p className="muted">Private to your account. Service books, receipts, rego and insurance papers.</p>
      {documents.length > 0 && <ul className="car-list">{documents.map(file => <li key={file.id}><span><a href={fileUrl(vehicle.id, file.id)} target="_blank" rel="noreferrer">{file.label ?? 'Document'}</a><small>{when(file.created_at)} · {file.size_bytes < 1_000_000 ? `${Math.max(1, Math.round(file.size_bytes / 1000))} KB` : `${(file.size_bytes / 1_000_000).toFixed(1)} MB`}</small></span>{removeFile(file, file.label ?? 'document')}</li>)}</ul>}
      {!documents.length && <div className="car-empty"><p>No documents yet.</p></div>}
      {invoices === 'failed' ? <p role="alert">We couldn’t load your Skycar invoices.</p> : invoices && invoices.length > 0 && <><h3>Skycar invoices</h3><ul className="car-list">{invoices.map(invoice => <li key={invoice.id}><span><a href={`/api/v1/garage/invoices/${invoice.id}`}>{invoiceTitle(invoice.kind, invoice.gst)} {invoice.number}</a><small>{invoiceDate(invoice.issued_at)} · {money(invoice.total_cents)}</small></span></li>)}</ul></>}</section>}
    {tab === 'Photos' && <section className="car-panel" aria-label="Photos"><div className="car-panel-head"><h2>Photos</h2>{add('Add a photo', 'photo')}</div>
      <p className="muted">Private to your account. The newest one is at the top of this page.</p>
      {photos.length ? <ul className="car-photos">{photos.map(file => <li key={file.id}><a href={fileUrl(vehicle.id, file.id)} target="_blank" rel="noreferrer"><Image unoptimized fill src={fileUrl(vehicle.id, file.id)} alt={`Photo added ${when(file.created_at)}`}/></a><span><small>{when(file.created_at)}</small>{removeFile(file, `photo added ${when(file.created_at)}`)}</span></li>)}</ul> : <div className="car-empty"><p>No photos yet.</p></div>}</section>}
    {tab === 'Notes' && <section className="car-panel" aria-label="Notes"><div className="car-panel-head"><h2>Notes</h2>{add('Add a note', 'note')}</div>
      {notes.length ? <ul className="car-list">{notes.map(entry => <li key={entry.id}><span><span className="car-note">{entry.body}</span><small>{when(entry.created_at)}</small></span>{removeEntry(entry, 'note')}</li>)}</ul> : <div className="car-empty"><p>Tyre size, paint code, where the spare key is. Only you can see these.</p></div>}</section>}
    {form && <FormDialog key={form} form={form} data={data} send={send} onClose={() => { setForm(null); if (form === 'car') void refresh().catch(() => {}); }} onSaved={text => { setForm(null); setNotice(text); void refresh().catch(() => setProblem('Saved. Reload the page to see it.')); }}/>}
  </>;
}

export function CarPage({ vehicleId, quoteHref }: { vehicleId: string; quoteHref: string | null }) {
  const [state, setState] = useState<{ data: CarPageData; account: string } | null>(null), [error, setError] = useState<ApiError | null>(null), [checking, setChecking] = useState(true);
  const [tab, setTabState] = useState<Tab>('Overview');
  const latest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    latest.current?.abort();
    const controller = new AbortController(); latest.current = controller;
    try {
      const next = await garageCarRead(vehicleId, AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]));
      if (!controller.signal.aborted) { setState(next); setError(null); setChecking(false); }
    } catch (caught) {
      if (controller.signal.aborted) return;
      const problem = caught instanceof ApiError ? caught : new ApiError('NETWORK_ERROR', 'Unable to connect. Check your connection and try again.', {}, true);
      // A short dropout keeps what was typed, hidden until the owner is confirmed. Anything else clears it.
      if (!problem.retryable) setState(null);
      setError(problem); setChecking(false);
      throw problem;
    }
  }, [vehicleId]);
  useEffect(() => {
    // The page hides whenever the owner comes back to it, until the same account is confirmed.
    const check = () => { if (document.visibilityState === 'visible') { setChecking(true); void load().catch(() => {}); } };
    const fromAddress = () => { const wanted = TABS.find(item => item.toLowerCase() === location.hash.slice(1)); setTabState(wanted ?? 'Overview'); };
    queueMicrotask(() => { fromAddress(); check(); });
    window.addEventListener('focus', check); window.addEventListener('pageshow', check); document.addEventListener('visibilitychange', check); window.addEventListener('hashchange', fromAddress);
    return () => { latest.current?.abort(); window.removeEventListener('focus', check); window.removeEventListener('pageshow', check); document.removeEventListener('visibilitychange', check); window.removeEventListener('hashchange', fromAddress); };
  }, [load]);
  const setTab = (next: Tab) => { setTabState(next); history.replaceState(null, '', next === 'Overview' ? location.pathname : `#${next.toLowerCase()}`); };
  const hidden = checking || !!error, due = state && !hidden ? dueItems(state.data.details, state.data.entries, adelaideToday()).filter(item => item.overdue || item.soon).length : 0;
  return <GarageFrame trail={state && !hidden ? `${state.data.vehicle.make} ${state.data.vehicle.model}` : 'Your car'} tools={state && !hidden && <button type="button" className="car-round car-bell" aria-label={due ? `${due} due soon or overdue` : 'Nothing due soon'} onClick={() => setTab('Reminders')}><GarageIcon name="bell"/>{due > 0 && <i/>}</button>}>
    {checking && !state && <p className="garage-loading" role="status">Opening your car…</p>}
    {error && !checking && <section className="garage-empty" role="alert"><h2>{error.code === 'UNAUTHENTICATED' ? 'Your Garage is private' : error.code === 'NOT_FOUND' ? 'This car isn’t in your Garage' : 'We couldn’t open your car'}</h2><p>{error.message}</p>
      {error.code === 'UNAUTHENTICATED' ? <Link className="primary-button" href={`/auth/sign-in?next=${encodeURIComponent(`/garage/vehicles/${vehicleId}`)}`}>Sign in</Link> : error.code === 'NOT_FOUND' ? <Link className="primary-button" href="/garage">Back to your Garage</Link>
        : <button type="button" className="primary-button" onClick={() => { setChecking(true); void load().catch(() => {}); }}>Try again</button>}</section>}
    {state && <div className="car-page" data-hidden={hidden} inert={hidden}><Car key={state.account} data={state.data} account={state.account} quoteHref={quoteHref} refresh={load} tab={tab} setTab={setTab}/></div>}
  </GarageFrame>;
}

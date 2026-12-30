'use client';

import { useEffect, useRef, useState } from 'react';
import { COLOURS } from '@/domain/vehicle/identify';
import { VEHICLE_NAMES, VEHICLES } from '@/domain/quoting/vehicles';
import { CABS, asksCab, cabOf, withCab } from '@/domain/garage/popular-cars';
import type { GarageCar } from '@/domain/garage/car-looks';
import type { ApiError, Vehicle } from './types';

type Draft = { make: string; model: string; variant: string; year: string; registration: string; registration_state: string; body_style: string; colour: string };
const blank: Draft = { make: '', model: '', variant: '', year: '', registration: '', registration_state: '', body_style: '', colour: '' };
/** A type or colour Skycar has no picture for. Saved as not known. */
const OTHER = 'other', known = (value: string) => value && value !== OTHER ? value : null;
const states = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'];

/** `bare` leaves out the panel and heading, for use inside a pop-up. `start` fills in a new car, with a note on why. */
export function VehicleEditor({ vehicle, attempt, start, note, saving, error, onClose, onSave, bare = false }: {
  bare?: boolean; start?: Partial<GarageCar>; note?: string; vehicle: Vehicle | null; attempt?: { body: string }; saving: boolean; error: ApiError | null;
  onClose: () => void; onSave: (body: string) => void;
}) {
  // An attempt that is still being saved comes first, so a retry sends the same car.
  const [from] = useState<Partial<GarageCar> | null>(() => attempt ? JSON.parse(attempt.body) : vehicle ?? start ?? null);
  const [draft, setDraft] = useState<Draft>(() => from ? { make: from.make ?? '', model: from.model ?? '', variant: from.variant ?? '', year: from.year?.toString() ?? '', registration: from.registration ?? '', registration_state: from.registration_state ?? '', body_style: from.body_style ?? '', colour: from.colour ?? '' } : blank);
  // A new ute's cab is asked for, because it decides which picture is right. "" is not answered yet.
  const [cab, setCab] = useState<string>(() => cabOf(from?.variant) ?? '');
  const askCab = asksCab(draft);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const uncertain = !!error?.retryable;

  function save(event: React.FormEvent) {
    event.preventDefault();
    // The last year of a looked-up range has no field of its own. It stays while it is still the same car.
    const yearTo = !vehicle && from?.year_to && draft.year === String(from.year) && draft.make.trim() === from.make && draft.model.trim() === from.model ? { year_to: from.year_to } : {};
    // A cab chosen before the car became another model is left out.
    const variant = (cab && !askCab ? withCab(draft.variant, '') : draft.variant).trim() || null;
    const body = JSON.stringify({ ...draft, make: draft.make.trim(), model: draft.model.trim(), variant, year: draft.year === '' ? null : Number(draft.year), registration: draft.registration.trim() || null, registration_state: draft.registration_state || null, body_style: known(draft.body_style), colour: known(draft.colour), ...yearTo, ...(vehicle ? { expected_revision: vehicle.revision } : {}) });
    onSave(body);
  }
  function field(name: keyof Draft, label: string, required = false, maxLength?: number) {
    return <label key={name}>{label}{!required && <span className="optional"> · Optional</span>}
      <input name={name} value={draft[name]} required={required} maxLength={maxLength} onChange={event => setDraft({ ...draft, [name]: event.target.value })}
        aria-invalid={!!error?.fieldErrors[name]} aria-describedby={error?.fieldErrors[name] ? `error-${name}` : undefined}
        {...(name === 'year' ? { type: 'number', min: 1886, max: 2200, step: 1, inputMode: 'numeric' as const } : { type: 'text' })} />
      {error?.fieldErrors[name] && <span className="field-error" id={`error-${name}`}>{error.fieldErrors[name]}</span>}
    </label>;
  }
  const optional = vehicle && <span className="optional"> · Optional</span>;
  const form = <form onSubmit={save}>
    <fieldset disabled={saving || uncertain} className="vehicle-fields"><legend className="sr-only">Vehicle details</legend>
      {field('make', 'Make', true, 80)}{field('model', 'Model', true, 80)}
      {/* A new car needs both, so the Garage never guesses what it looks like. Cars saved earlier without them can still be edited. */}
      <label>Type of car{optional}<select required={!vehicle} value={draft.body_style} onChange={event => setDraft({ ...draft, body_style: event.target.value })}>
        <option value="">Choose type</option>{VEHICLES.map(style => <option key={style} value={style}>{VEHICLE_NAMES[style]}</option>)}<option value={OTHER}>Something else</option>
      </select></label>
      <label>Colour{optional}<select required={!vehicle} value={draft.colour} onChange={event => setDraft({ ...draft, colour: event.target.value })}>
        <option value="">Choose colour</option>{COLOURS.map(colour => <option key={colour} value={colour}>{colour[0].toUpperCase() + colour.slice(1)}</option>)}<option value={OTHER}>Another colour</option>
      </select></label>
      {askCab && <label>Cab{optional}<select required={!vehicle} value={cab} onChange={event => { setCab(event.target.value); setDraft({ ...draft, variant: withCab(draft.variant, CABS.find(name => name === event.target.value) ?? '') }); }}>
        <option value="">Choose cab</option>{CABS.map(name => <option key={name}>{name}</option>)}<option value={OTHER}>Not sure</option>
      </select></label>}
      {field('variant', 'Variant', false, 120)}{field('year', 'Year')}{field('registration', 'Registration', false, 16)}
      <label>State or territory<span className="optional"> · Optional</span><select value={draft.registration_state} onChange={event => setDraft({ ...draft, registration_state: event.target.value })}>
        <option value="">Choose state</option>{states.map(state => <option key={state}>{state}</option>)}
      </select></label>
    </fieldset>
    {error && <div className="form-error" role="alert"><p>{error.message}</p>{uncertain && <p>The save may have reached us. Retry the same save to confirm it before making another change.</p>}</div>}
    <div className="editor-actions"><button type="submit" className="primary-button" disabled={saving}>{saving ? 'Saving…' : uncertain ? 'Retry same save' : 'Save vehicle'}</button>
      <button type="button" className="secondary-button" disabled={saving || uncertain} onClick={onClose}>{error?.code === 'REVISION_CONFLICT' ? 'Discard edits and reload' : 'Cancel'}</button>
    </div>
  </form>;
  if (bare) return form;
  return <section className="garage-editor" aria-labelledby="editor-title">
    <div className="section-heading"><div><p className="eyebrow">YOUR VEHICLE</p><h2 id="editor-title" ref={heading} tabIndex={-1}>{vehicle ? 'Edit your car' : 'Make room for your car'}</h2></div></div>
    <p className="muted" role={note ? 'status' : undefined}>{note || 'Add the details you know. You can update them any time.'}</p>
    {form}
  </section>;
}

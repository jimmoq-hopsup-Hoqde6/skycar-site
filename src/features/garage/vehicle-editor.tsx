'use client';

import { useEffect, useRef, useState } from 'react';
import { COLOURS } from '@/domain/vehicle/identify';
import { VEHICLE_NAMES, VEHICLES } from '@/domain/quoting/vehicles';
import type { ApiError, Vehicle } from './types';

type Draft = { make: string; model: string; variant: string; year: string; registration: string; registration_state: string; body_style: string; colour: string };
const blank: Draft = { make: '', model: '', variant: '', year: '', registration: '', registration_state: '', body_style: '', colour: '' };
/** A type or colour Skycar has no picture for. Saved as not known. */
const OTHER = 'other', known = (value: string) => value && value !== OTHER ? value : null;
const states = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'];

/** `bare` leaves out the panel and heading, for use inside a pop-up. */
export function VehicleEditor({ vehicle, attempt, saving, error, onClose, onSave, bare = false }: {
  bare?: boolean; vehicle: Vehicle | null; attempt?: { body: string }; saving: boolean; error: ApiError | null;
  onClose: () => void; onSave: (body: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => {
    if (attempt) {
      const saved = JSON.parse(attempt.body);
      return { make: saved.make, model: saved.model, variant: saved.variant ?? '', year: saved.year?.toString() ?? '', registration: saved.registration ?? '', registration_state: saved.registration_state ?? '', body_style: saved.body_style ?? '', colour: saved.colour ?? '' };
    }
    return vehicle ? { make: vehicle.make, model: vehicle.model, variant: vehicle.variant ?? '', year: vehicle.year?.toString() ?? '', registration: vehicle.registration ?? '', registration_state: vehicle.registration_state ?? '', body_style: vehicle.body_style ?? '', colour: vehicle.colour ?? '' } : blank;
  });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const uncertain = !!error?.retryable;

  function save(event: React.FormEvent) {
    event.preventDefault();
    const body = JSON.stringify({ ...draft, make: draft.make.trim(), model: draft.model.trim(), variant: draft.variant.trim() || null, year: draft.year === '' ? null : Number(draft.year), registration: draft.registration.trim() || null, registration_state: draft.registration_state || null, body_style: known(draft.body_style), colour: known(draft.colour), ...(vehicle ? { expected_revision: vehicle.revision } : {}) });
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
    <p className="muted">Add the details you know. You can update them any time.</p>
    {form}
  </section>;
}

'use client';

// First step of adding a car: its number plate finds the make, model and years. Typing the details always works as well.

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { garageCar, sameGarageCar, type GarageCar } from '@/domain/garage/car-looks';
import { CABS, asksCab } from '@/domain/garage/popular-cars';
import { COLOURS, HOME_STATE, STATES, carLabel, readPlate, type Car, type Plate, type State } from '@/domain/vehicle/identify';
import { VEHICLES, VEHICLE_NAMES, type Vehicle as Style } from '@/domain/quoting/vehicles';
import { useColourPhoto } from '@/features/quoting/colour-photo';
import { identifyCar, Refused } from '@/features/quoting/identify-car';
import type { CarScanMode } from '@/server/vehicle/identify-http';
import { GarageCarPicture } from './car-picture';
import { GarageScene } from './garage-scene';
import type { Vehicle } from './types';
import './plate-step.css';

/** `style` is what the lookup found. `type` and `colour` are the customer's own choice, so the picture is never a guess. */
type Found = { plate: Plate; cars: readonly Car[]; style: Style | null; type: string; picked: Car | null; colour: string; cab: string };
const OTHER = 'other';
type Entry = { text: string; state: State; note: string; busy: boolean; found: Found | null };
const blank: Entry = { text: '', state: HOME_STATE, note: '', busy: false, found: null };
/** What the form by hand starts with, and why it opened. */
export type ByHand = { car: Partial<GarageCar>; note: string };

/** Lives in the Garage page rather than in the step, so a quick look at another app doesn't lose the plate or cost a second lookup. */
export function usePlateLookup(mode: CarScanMode, onByHand: (start: ByHand) => void) {
  const [entry, setEntry] = useState<Entry>(blank);
  const attempt = useRef(0);
  const photo = useColourPhoto(colour => setEntry(now => now.found ? { ...now, note: '', found: { ...now.found, colour } } : now)), forget = useRef(photo.forget);
  useEffect(() => { forget.current = photo.forget; });
  useEffect(() => () => { attempt.current++; }, []);
  const reset = useCallback(() => { attempt.current++; forget.current(); setEntry(blank); }, []);

  async function find(saved: readonly Vehicle[]) {
    const text = readPlate(entry.text), { state } = entry;
    if (!text) return setEntry({ ...entry, note: 'Enter your number plate, using letters and numbers only.' });
    const plate = { text, state }, typed = { registration: text, registration_state: state };
    const own = saved.find(car => sameGarageCar(car, { ...car, ...typed }));
    if (own) return setEntry({ ...entry, note: `Your ${own.make} ${own.model} with this plate is already in your Garage.` });
    const mine = ++attempt.current;
    setEntry({ ...entry, note: '', busy: true });
    let note = 'We can’t look up plates right now. Add your car’s details below.';
    try {
      const result = await identifyCar(plate, mode === 'practice');
      if (mine !== attempt.current) return;
      if (result.status === 'found' && result.cars.length) return setEntry({ ...entry, busy: false, found: { plate, cars: result.cars, style: result.style, type: '', picked: result.cars.length === 1 ? result.cars[0] : null, colour: '', cab: '' } });
      if (result.wait) return setEntry({ ...entry, busy: false, note: 'Please wait a minute and try again, or type the details instead.' });
      if (result.status === 'not_found') return setEntry({ ...entry, busy: false, note: `We found no car for ${text} in ${state}. Check the plate and state, or type the details instead.` });
    } catch (error) {
      if (mine !== attempt.current) return;
      if (error instanceof Refused) note = 'We can’t look up more plates right now. Add your car’s details below.';
    }
    // Nothing the customer can fix here, so the form opens with the plate already in it.
    setEntry({ ...entry, busy: false });
    onByHand({ car: typed, note });
  }
  return { entry, setEntry, reset, find, photo };
}

/** `first` is the empty Garage: the plate is asked for straight away, with nothing to cancel. */
export function PlateStep({ lookup, mode, saved, saving, first, onSave, onByHand, onClose }: {
  lookup: ReturnType<typeof usePlateLookup>; mode: CarScanMode; saved: readonly Vehicle[]; saving: boolean; first: boolean;
  onSave: (body: string) => void; onByHand: (start: ByHand) => void; onClose: () => void;
}) {
  const { entry, setEntry, find, photo } = lookup, { found } = entry;
  const heading = useRef<HTMLHeadingElement>(null), stage = found ? found.picked ? 'confirm' : 'choose' : 'plate';
  const quiet = useRef(first);
  useEffect(() => { if (quiet.current) quiet.current = false; else heading.current?.focus({ preventScroll: true }); }, [stage]);
  const again = () => { photo.forget(); setEntry({ ...entry, found: null, note: '' }); };
  const title = (text: string) => <h2 id="plate-title" ref={heading} tabIndex={-1}>{text}</h2>;
  const looked = found?.picked ? garageCar(found.picked, found.plate, found.style ?? VEHICLES.find(name => name === found.type) ?? null, COLOURS.find(name => name === found.colour) ?? null) : null;
  const car = found && looked && { ...looked, variant: CABS.find(name => name === found.cab) ?? null }, askCab = !!car && asksCab(car);
  const typed = () => { const text = readPlate(entry.text); return text ? { registration: text, registration_state: entry.state } : {}; };

  if (found && car) return <section className="garage-editor plate-step" aria-labelledby="plate-title">
    {title('Is this your car?')}
    {car.body_style && car.colour && <div className="plate-car"><GarageScene><GarageCarPicture car={car} id="plate-car"/></GarageScene></div>}
    <p className="plate-found"><strong>{carLabel(found.picked!, null)}</strong><span>{found.plate.text} · {found.plate.state}</span></p>
    {mode === 'practice' && <p className="muted">Practice example. This plate wasn’t looked up.</p>}
    {!found.style && <label className="plate-field">Type of car<select value={found.type} disabled={saving} onChange={event => setEntry({ ...entry, note: '', found: { ...found, type: event.target.value } })}>
      <option value="">Choose type</option>{VEHICLES.map(type => <option key={type} value={type}>{VEHICLE_NAMES[type]}</option>)}<option value={OTHER}>Something else</option>
    </select></label>}
    {askCab && <label className="plate-field">Cab<select value={found.cab} disabled={saving} onChange={event => setEntry({ ...entry, note: '', found: { ...found, cab: event.target.value } })}>
      <option value="">Choose cab</option>{CABS.map(name => <option key={name}>{name}</option>)}<option value={OTHER}>Not sure</option>
    </select></label>}
    <label className="plate-field">Colour<select value={found.colour} disabled={saving} onChange={event => { photo.forget(); setEntry({ ...entry, note: '', found: { ...found, colour: event.target.value } }); }}>
      <option value="">Choose colour</option>{COLOURS.map(colour => <option key={colour} value={colour}>{colour[0].toUpperCase() + colour.slice(1)}</option>)}<option value={OTHER}>Another colour</option>
    </select></label>
    {mode === 'on' && <><button type="button" className="text-button" disabled={saving || photo.reading} onClick={photo.choose}>{photo.reading ? 'Reading your photo…' : 'Get the colour from a photo'}</button>
      <p className="plate-help" role="status">{photo.note || 'Use a photo of the whole car. Anthropic’s AI reads the colour.'}</p></>}
    {entry.note && <p className="plate-note" role="alert">{entry.note}</p>}
    <div className="editor-actions"><button type="button" className="primary-button" disabled={saving} onClick={() => !found.style && !found.type ? setEntry({ ...entry, note: 'Choose the type of car first.' }) : askCab && !found.cab ? setEntry({ ...entry, note: 'Choose the cab first.' }) : found.colour ? onSave(JSON.stringify(car)) : setEntry({ ...entry, note: 'Choose the colour first.' })}>{saving ? 'Saving…' : 'Yes, add my car'}</button>
      <button type="button" className="secondary-button" disabled={saving} onClick={() => onByHand({ car, note: '' })}>Change the details</button></div>
    <button type="button" className="text-button" disabled={saving} onClick={again}>Not my car? Check the plate</button>
  </section>;

  if (found) return <section className="garage-editor plate-step" aria-labelledby="plate-title">
    {title('Which one is yours?')}<p className="muted">More than one car matches {found.plate.text} in {found.plate.state}.</p>
    <div className="plate-options">{found.cars.map(option => <button key={carLabel(option, null)} type="button" className="secondary-button" onClick={() => setEntry({ ...entry, found: { ...found, picked: option } })}>{carLabel(option, null)}</button>)}</div>
    <button type="button" className="text-button" onClick={() => onByHand({ car: { registration: found.plate.text, registration_state: found.plate.state }, note: '' })}>None of these. Type the details</button>
  </section>;

  return <section className="garage-editor plate-step" aria-labelledby="plate-title">
    {title(first ? 'Add your first car' : 'Add a car')}<p className="muted">Enter its number plate and we’ll find the make and model.</p>
    <form noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); void find(saved); }}>
      <fieldset disabled={entry.busy}><legend className="sr-only">Number plate</legend>
        <label className="plate-field plate-text">Number plate<input value={entry.text} maxLength={14} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} aria-describedby={entry.note ? 'plate-note' : undefined} onChange={event => setEntry({ ...entry, text: event.target.value, note: '' })}/></label>
        <label className="plate-field">State<select value={entry.state} onChange={event => setEntry({ ...entry, state: event.target.value as State, note: '' })}>{STATES.map(state => <option key={state}>{state}</option>)}</select></label>
      </fieldset>
      {entry.note && <p className="plate-note" id="plate-note" role="alert">{entry.note}</p>}
      <div className="editor-actions"><button type="submit" className="primary-button" disabled={entry.busy}>{entry.busy ? 'Finding your car…' : 'Find my car'}</button>
        {!first && <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>}</div>
    </form>
    <button type="button" className="text-button" disabled={entry.busy} onClick={() => onByHand({ car: typed(), note: '' })}>Type the details instead</button>
    <p className="plate-help">{mode === 'practice' ? 'Practice mode: try TEST123. Nothing is looked up.' : 'We send the plate to PlateAPI to find your car.'}</p>
  </section>;
}

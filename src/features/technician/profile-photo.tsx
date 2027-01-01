"use client";
/* eslint-disable @next/next/no-img-element -- Private photos and local previews are never sent to the image optimizer. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { preparePhoto } from '@/features/care/prepare-photo';
import { applicationApi } from './application-api';
import './profile-photo.css';

export type PhotoState = { latest: { id: string; status: 'pending' | 'declined'; note: string | null } | null; live: string | null; required: boolean };
export const photoUrl = (id: string) => `/api/v1/technician/photo/${id}`;
function readState(value: unknown): PhotoState {
  const state = value as PhotoState | null;
  if (!state || typeof state.required !== 'boolean' || !(state.live === null || typeof state.live === 'string')
    || !(state.latest === null || (typeof state.latest?.id === 'string' && ['pending', 'declined'].includes(state.latest.status)))) throw new Error('Your photo could not be checked. Please try again.');
  return state;
}
export const loadPhotoState = async () => readState(await applicationApi('/api/v1/technician/photo'));
export const uploadPhoto = async (file: File) => readState(await applicationApi('/api/v1/technician/photo', file));

function LocalPhoto({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file), element = image.current;
    if (element) element.src = url;
    return () => { element?.removeAttribute('src'); URL.revokeObjectURL(url); };
  }, [file]);
  return <img ref={image} alt="Your new photo"/>;
}

/** Choose a photo and see it as customers will. `saved` is the photo already sent, if any. */
export function PhotoPicker({ file, saved, disabled, invalid, onChange }: { file: File | null; saved: string | null; disabled: boolean; invalid?: string; onChange: (file: File) => void }) {
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function choose(chosen?: File) {
    if (!chosen) return;
    setError(''); setPreparing(true);
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(chosen.type) || chosen.size > 15_000_000) throw new Error('Use a JPEG, PNG or WebP photo under 15 MB.');
      onChange(await preparePhoto(chosen, 'profile.jpg', true));
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'We couldn’t read this photo. Try another one.'); }
    finally { setPreparing(false); if (input.current) input.current.value = ''; }
  }
  const problem = error || invalid;
  return <>
    <div className="profile-photo">
      {file ? <LocalPhoto file={file}/> : saved ? <img src={photoUrl(saved)} alt="Your photo"/>
        : <svg viewBox="0 0 24 24" fill="none" stroke="#7a7b7c" strokeWidth="1" aria-hidden="true"><circle cx="12" cy="10" r="3.4"/><path d="M5.5 19.5c.8-3.6 3.3-5 6.5-5s5.7 1.4 6.5 5"/></svg>}
      <div><label className="profile-photo-pick">{preparing ? 'Preparing…' : file || saved ? 'Choose a different photo' : 'Add your photo'}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled || preparing} aria-invalid={problem ? true : undefined} aria-describedby={problem ? 'photo-error' : undefined} onChange={event => void choose(event.target.files?.[0])}/></label></div>
    </div>
    {problem && <span className="application-error" id="photo-error">{problem}</span>}
  </>;
}
export const PHOTO_ADVICE = 'A clear photo of your face, looking at the camera, in good light. Work gear is ideal. No sunglasses, hats, filters or other people.';
export const PHOTO_USE = 'Skycar checks it’s you. Customers never see it while they compare quotes, only on your Skycar ID card once they’ve booked and paid.';

/** On Update my profile: technicians add or change their photo here. */
export function ProfilePhotoPanel() {
  const [state, setState] = useState<PhotoState | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try { setState(await loadPhotoState()); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your photo could not be loaded.'); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  async function save() {
    if (busy || !file) return;
    setBusy(true); setError('');
    try { setState(await uploadPhoto(file)); setFile(null); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your photo could not be saved.'); }
    finally { setBusy(false); }
  }
  if (!state) return error ? <section className="technician-panel"><h2>Your photo</h2><p>{error}</p><button type="button" onClick={() => void load()}>Try again</button></section> : null;
  const { latest, live, required } = state;
  const waiting = latest?.status === 'pending';
  const form = <form onSubmit={event => { event.preventDefault(); void save(); }}>
    <p>{PHOTO_ADVICE}</p><p className="technician-note">{PHOTO_USE}</p>
    <PhotoPicker file={file} saved={waiting ? latest.id : live} disabled={busy} onChange={setFile}/>
    {error && <p role="alert">{error}</p>}
    {file && <button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send photo to Skycar'}</button>}
  </form>;
  return <section className="technician-panel" aria-labelledby="profile-photo-title">
    <h2 id="profile-photo-title">{waiting ? 'We’re checking your photo' : live ? 'Your photo' : required ? 'Add your photo to get jobs' : 'Add your photo'}</h2>
    {latest?.status === 'declined' && <p><strong>We couldn’t use your last photo.</strong> {latest.note}</p>}
    {waiting && <p role="status">{live ? 'Customers see your current photo until the new one is approved.' : required ? 'You’ll be sent jobs once Skycar has approved it.' : 'Customers who book you see it once Skycar has approved it.'}</p>}
    {!waiting && !live && required && <p>Skycar can’t send you new jobs until your photo is approved.</p>}
    {(waiting || live) && latest?.status !== 'declined' ? <details><summary>Change photo</summary>{form}</details> : form}
  </section>;
}

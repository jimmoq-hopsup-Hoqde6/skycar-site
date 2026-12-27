"use client";
/* eslint-disable @next/next/no-img-element -- Private photos are never sent to the image optimizer. */
import { useCallback, useEffect, useState } from 'react';
import { date } from '@/features/care/journey/types';
import { applicationApi } from './application-api';
import { photoUrl } from './profile-photo';

type Waiting = { id: string; business_name: string; submitted_at: string; live: string | null };

/** Staff check new photos from technicians who are already approved. An applicant's photo is on their application. */
export function PhotoReview() {
  const [photos, setPhotos] = useState<Waiting[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const list = ((await applicationApi('/api/v1/operations/technician-photos')) as { photos?: unknown } | null)?.photos;
      if (!Array.isArray(list) || list.some(item => typeof item?.id !== 'string' || typeof item.business_name !== 'string')) throw new Error('The photos could not be verified. Please refresh.');
      setPhotos(list);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The photos could not be loaded.'); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  async function decide(id: string, choice: object) {
    if (busy) return;
    setBusy(true); setError('');
    try { await applicationApi('/api/v1/operations/technician-photos', { id, ...choice }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    await load(); setBusy(false);
  }
  if (!photos?.length && !error) return null;
  return <section aria-labelledby="photo-review"><h2 id="photo-review">New profile photos</h2>
    {error && <p className="technician-error" role="alert">{error}</p>}
    {photos?.map(photo => <article className="technician-panel" key={photo.id} aria-label={`Photo from ${photo.business_name}`}>
      <p className="technician-eyebrow">ADDED {date(photo.submitted_at)}</p><h3>{photo.business_name}</h3>
      <div className="profile-photo-check">
        <figure><img src={photoUrl(photo.id)} alt="New photo"/><figcaption>New photo</figcaption></figure>
        {photo.live && <figure><img src={photoUrl(photo.live)} alt="Current photo"/><figcaption>Current photo, checked before</figcaption></figure>}
      </div>
      <form onSubmit={event => { event.preventDefault(); void decide(photo.id, { decision: 'approved', same_person: true }); }}>
        <label className="technician-check"><input type="checkbox" required disabled={busy}/> {photo.live ? 'It’s a clear photo of the same person.' : 'It’s a clear photo of them, and matches the photo ID they showed me. I didn’t keep a copy of the ID.'}</label>
        <button type="submit" className="application-submit" disabled={busy}>Approve photo</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); void decide(photo.id, { decision: 'declined', note: String(new FormData(event.currentTarget).get('note')) }); }}>
        <label>Reason, shown to the technician<textarea name="note" rows={2} minLength={10} maxLength={500} required disabled={busy}/></label>
        <button type="submit" className="application-secondary" disabled={busy}>Decline photo</button>
      </form>
    </article>)}
  </section>;
}

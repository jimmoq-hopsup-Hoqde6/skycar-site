'use client';

// The customer's own photo as the Garage picture: always the right car, whatever the model. It stands before any drawing.

import { useEffect, useRef, useState } from 'react';
import { preparePhoto } from '@/features/care/prepare-photo';
import { ApiError, garageApi, type Vehicle } from './types';

export const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
/** Small enough to send on a weak signal, and without hidden details such as where it was taken. */
export const ownPhotoFile = (photo: File) => preparePhoto(photo, 'car.jpg');
/** The key makes a retry safe: the same photo is never saved twice. */
export async function sendOwnPhoto(vehicleId: string, accountId: string, photo: File, key: string) {
  await garageApi(`/${vehicleId}/photo`, { method: 'POST', body: photo, signal: AbortSignal.timeout(30_000), headers: { 'Content-Type': photo.type, 'Idempotency-Key': key, 'X-Skycar-Account': accountId } });
}

type Job = { vehicle: Vehicle; accountId: string; photo?: File; key: string; state: 'choosing' | 'saving' | 'saved' | 'unreadable' | 'failed' };
/**
 * Lives in the Garage page, not on a car's card: opening the phone's camera makes the page check the account again and
 * redraw its cards, and a photo chosen from a card that is gone would be lost.
 */
export function useOwnPhoto(accountId: string | null) {
  const input = useRef<HTMLInputElement>(null), mounted = useRef(true);
  const [job, setJob] = useState<Job | null>(null), [saved, setSaved] = useState<Record<string, number>>({});
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const choose = (vehicle: Vehicle) => { if (!accountId || job?.state === 'saving') return; setJob({ vehicle, accountId, key: crypto.randomUUID(), state: 'choosing' }); input.current?.click(); };
  async function send(next: Job, picked?: File) {
    setJob({ ...next, state: 'saving' });
    let photo = next.photo;
    try { photo ??= await ownPhotoFile(picked!); } catch { if (mounted.current) setJob({ ...next, state: 'unreadable' }); return; }
    try {
      await sendOwnPhoto(next.vehicle.id, next.accountId, photo, next.key);
      if (mounted.current) { setJob({ ...next, state: 'saved' }); setSaved(all => ({ ...all, [next.vehicle.id]: (all[next.vehicle.id] ?? 0) + 1 })); }
    } catch (error) {
      // The same photo and key go again, unless Skycar refused the photo itself.
      if (mounted.current) setJob({ ...next, photo, state: error instanceof ApiError && !error.retryable ? 'unreadable' : 'failed' });
    }
  }
  const mine = job && job.accountId === accountId ? job : null, name = mine && `${mine.vehicle.make} ${mine.vehicle.model}`;
  return {
    choose, version: (id: string) => saved[id] ?? 0, busy: job?.state === 'saving',
    /** Always on the page, also while the cards are being reloaded. */
    field: <input ref={input} type="file" accept={PHOTO_TYPES} hidden aria-label="Photo of your car" onChange={event => {
      const picked = event.currentTarget.files?.[0]; event.currentTarget.value = '';
      if (picked && job) void send(job, picked);
    }}/>,
    status: !mine || mine.state === 'choosing' ? null : mine.state === 'saving' ? <p className="garage-notice" role="status">Saving your photo…</p>
      : mine.state === 'saved' ? <p className="garage-notice" role="status">Your photo of the {name} is saved. Only you can see it.</p>
      : <div className="form-error" role="alert"><p>{mine.state === 'failed' ? 'Your photo isn’t saved yet. Check your connection and try again.' : 'We couldn’t use that photo. Please choose another one.'}</p>
        <button type="button" className="secondary-button" onClick={() => mine.state === 'failed' ? void send(mine) : choose(mine.vehicle)}>{mine.state === 'failed' ? 'Try again' : 'Choose another photo'}</button></div>,
  };
}

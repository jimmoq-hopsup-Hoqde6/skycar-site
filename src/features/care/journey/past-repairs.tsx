'use client';
/* eslint-disable @next/next/no-img-element -- These pictures can be taken back at any time, so no optimizer may keep a copy. */
import Link from 'next/link';
import { useState } from 'react';
import { repairPhotoUrl, readRepairShare, type RepairGallery, type ShareStatus } from '@/domain/care/repair-photos.mjs';
import { api } from './types';
import './past-repairs.css';

/** Before and after photos of finished repairs: the newest one on a quote, or the whole list on the profile. */
export function PastRepairs({ gallery, name, profile }: { gallery: RepairGallery; name?: string; profile?: string }) {
  const Heading = profile ? 'h4' : 'h2';
  return <section className="past-repairs" id={profile ? undefined : 'past-repairs'} aria-label={name ? `Past repairs by ${name}` : 'Past repairs'}>
    <Heading>{profile ? 'A past repair' : 'Past repairs'}</Heading>
    <ul>{gallery.repairs.map(({ picture, part }) => <li key={picture}>
      <div className="past-repair-pair">{(['before', 'after'] as const).map(side => <figure key={side}>
        <img src={repairPhotoUrl(picture, side)} alt={`${part} ${side} the repair`} loading="lazy" />
        <figcaption>{side === 'before' ? 'Before' : 'After'}</figcaption>
      </figure>)}</div>
      <p>{part}</p>
    </li>)}</ul>
    {profile ? gallery.total > 1 && <Link className="technician-profile-link" href={profile}>See all {gallery.total} past repairs</Link>
      : <p className="past-repairs-note">Real Skycar jobs, shown with the customer’s permission.</p>}
  </section>;
}

const answers: Record<Exclude<ShareStatus, 'private'>, string> = {
  waiting: 'Thank you. We’ll cover any number plate and check the photos before anyone sees them.',
  shown: 'Your repair is on their profile, with any number plate covered.',
  declined: 'We checked these photos and aren’t showing them.',
};
/** After the job: may this repair be shown to other customers? Nothing is shared unless they say yes. */
export function ShareRepair({ id, account, share }: { id: string; account: string; share: { expert: string; status: ShareStatus } }) {
  const [status, setStatus] = useState(share.status), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function answer(allow: boolean) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await api(`/api/v1/care/journey/${id}/repair-photos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allow, account }) });
      const next = readRepairShare(result.data);
      if (result.account !== account || (allow && !next)) throw new Error('We couldn’t check that. Please try again.');
      setStatus(next?.status ?? 'private');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    setBusy(false);
  }
  return <section className="journey-panel share-repair" aria-labelledby="share-repair">
    <h2 id="share-repair">{status === 'private' ? 'Can we show this repair?' : 'Your repair photos'}</h2>
    {status === 'private' ? <>
      <p>Your before and after photos could help others choose {share.expert}. We cover number plates first, and never show your name or address.</p>
      <button type="button" className="journey-text-button" disabled={busy} onClick={() => void answer(true)}>{busy ? 'Saving…' : 'Yes, show my photos'}</button>
      <p className="share-repair-note">It’s up to you. Without your yes they stay private, and you can change your mind here at any time.</p>
    </> : <>
      <p role="status">{answers[status]}</p>
      <button type="button" className="journey-text-button" disabled={busy} onClick={() => void answer(false)}>{busy ? 'Saving…' : 'Keep my photos private'}</button>
    </>}
    {error && <p className="care-entry-warning" role="alert">{error}</p>}
  </section>;
}

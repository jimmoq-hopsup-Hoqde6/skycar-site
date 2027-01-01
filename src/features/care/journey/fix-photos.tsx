"use client";
// Before and after photos of a return visit (D-019): the technician takes them, and everyone on the job can look at them.
import { useState } from 'react';
import type { readFixVisits } from '@/domain/care/job-photos.mjs';
import { DamagePhotos } from '@/features/care/damage-photos';
import { PrivateJourneyPhoto } from './private-photo';
import { api, JourneyApiError } from './types';

type Visits = ReturnType<typeof readFixVisits>;
// Matches the database rule. The hour is only there for a technician who arrives early, so the page never mentions it.
const BEFORE_PHOTOS_OPEN_MS = 3_600_000;
const WORDS = { before: 'Before', after: 'After' } as const;

export function FixVisitPhotos({ base, id, account, visits, technician = false }: { base: string; id: string; account: string; visits: Visits; technician?: boolean }) {
  return <>{visits.map(({ round, ...photos }, index) => <div key={round} className="journey-before-after">{(['before', 'after'] as const).map(set => !!photos[set] && <div key={set}>
    <h3>{WORDS[set]}, return visit{visits.length > 1 && ` ${index + 1}`}</h3>
    <div className={technician ? 'technician-photos' : 'journey-private-photos'}>{Array.from({ length: photos[set] }, (_, slot) => <PrivateJourneyPhoto key={slot} id={id} slot={slot + 1} account={account} src={`${base}/fix-photos/${set}/${round}/${slot + 1}`} label={`${WORDS[set]} photo ${slot + 1} of the return visit`} />)}</div>
  </div>)}</div>)}</>;
}

type Props = { id: string; account: string; startsAt: string; now: number; saved: { before: number; after: number }; required: boolean; disabled: boolean; files: File[]; onFiles: (files: File[]) => void; onHolding: (holding: boolean) => void; onSaved: () => void };
/** The technician's next photo step on a booked visit: before photos first, then after photos. */
export function FixPhotoStep({ id, account, startsAt, now, saved, required, disabled, files, onFiles, onHolding, onSaved }: Props) {
  const [preparing, setPreparing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const starts = Date.parse(startsAt), set = !saved.before && (required || !saved.after) ? 'before' : 'after';
  const holding = (on: boolean) => { setPreparing(on); onHolding(on); };
  if (saved.after) return null;
  const open = set === 'before' ? starts - BEFORE_PHOTOS_OPEN_MS <= now : starts <= now;
  if (!open) return <p>{set === 'after' ? 'Your before photos are saved. You can add the after photos once the visit has started.'
    : `${required ? 'When you arrive, take photos of what you’ll fix, before you touch anything. Take photos of the finished fix too.' : 'You can take before and after photos if you like.'} You’ll add them here on the day.`}</p>;

  async function save() {
    setBusy(true); setError('');
    try {
      const form = new FormData(); files.forEach(file => form.append('photos', file));
      const result = await api(`/api/v1/technician/jobs/${id}/fix-photos/${set}`, { method: 'POST', headers: { 'X-Skycar-Account': account }, body: form });
      if (result.account !== account || result.data?.stored !== files.length) throw new Error('We couldn’t check that your photos were saved. Please try again.');
      onFiles([]); onSaved();
    } catch (caught) {
      // Saving the same photos again is harmless, so they stay chosen.
      setError(caught instanceof Error ? caught.message : 'Your photos couldn’t be saved. Please try again.');
      // The visit has moved on, or other photos were saved already: show what is there now.
      if (caught instanceof JourneyApiError && caught.status === 409) onSaved();
    } finally { setBusy(false); }
  }
  return <div>
    <h3>{WORDS[set]} photos{!required && ' (optional)'}</h3>
    <p>{set === 'before' ? 'When you arrive, take one to three photos of what you’ll fix, before you touch anything.' : 'Take one to three photos of the finished fix.'} Saved photos can’t be replaced.</p>
    <DamagePhotos key={set} purpose={set === 'before' ? 'arrival' : 'completion'} optional={!required} files={files} disabled={busy || disabled} onChange={onFiles} onProcessing={holding} />
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={!files.length || preparing || busy || disabled} onClick={() => void save()}>{busy ? 'Saving…' : `Save ${set} photos`}</button>
  </div>;
}

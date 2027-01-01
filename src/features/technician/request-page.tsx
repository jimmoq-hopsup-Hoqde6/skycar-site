"use client";
// A customer's request on one screen: photos, price and free times, with the answer fixed at the bottom (docs/QUICK_QUOTES.md).
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { panelHeading, photoLabel, photoSlots, type PhotoGroup } from '@/domain/quoting/repair-photos';
import type { JobPhotoCheck } from '@/domain/quoting/photo-scan';
import { withoutEstimate } from '@/domain/quoting/job-estimate.mjs';
import { readTechnicianInbox } from '@/domain/technician/inbox.mjs';
import { aboutKm } from '@/domain/technician/travel.mjs';
import { api, date } from '@/features/care/journey/types';
import { estimateRange, PhotoCheckNote, PrivatePhoto } from './private-photo';
import type { QuickEstimate, QuickRequest } from './quick-quote';

type Props = {
  job: { id: string; vehicle: string; description: string; postcode: string; photos?: number[] }; account: string; groups?: PhotoGroup[]; checks?: JobPhotoCheck[];
  estimate: QuickEstimate | null; km?: number | null; onlyYouUntil: string | null; revision: number; onSettled: (slot: number) => void;
  /** Prices sent earlier that no longer count. */ earlier: { id: string; text: string }[]; messages: ReactNode; children: ReactNode;
};

function Photos({ job, account, groups = [], checks, revision, onSettled }: Pick<Props, 'job' | 'account' | 'groups' | 'checks' | 'revision' | 'onSettled'>) {
  const [at, setAt] = useState(0), strip = useRef<HTMLDivElement>(null), slots = job.photos ?? [];
  if (!slots.length) return <p className="request-count">The customer didn’t add any photos.</p>;
  const named = groups.length ? photoSlots(groups).find(photo => photo.slot === slots[at]) : undefined;
  const group = named && groups[named.area];
  return <><div ref={strip} className="request-photos" role="group" aria-label="Customer’s photos" tabIndex={slots.length > 1 ? 0 : undefined} onScroll={event => { const box = event.currentTarget; setAt(Math.min(slots.length - 1, Math.round(box.scrollLeft / (box.clientWidth + 10)))); }}>
    {slots.map(slot => <PrivatePhoto key={slot} plain account={account} id={job.id} slot={slot} revision={revision} onSettled={onSettled} check={checks?.find(check => check.slot === slot)}/>)}</div>
    <p className="request-count">{slots.length > 1 && `Photo ${at + 1} of ${slots.length} · `}{group && `${panelHeading(group, groups, named.area)}, ${photoLabel(named.view, group.views.length).toLowerCase()} · `}{slots.length > 1 ? 'swipe, or tap to enlarge' : 'Tap to enlarge'}</p></>;
}

export function RequestPage({ job, account, groups, checks, estimate, km, onlyYouUntil, revision, onSettled, earlier, messages, children }: Props) {
  const work = withoutEstimate(job.description), far = typeof km === 'number' ? `${aboutKm(km).replace(/^About /, '').replace(' km', '\u00a0km')} away` : '';
  return <>
    <Photos job={job} account={account} groups={groups} checks={checks} revision={revision} onSettled={onSettled}/>
    <h1>{job.vehicle}</h1>
    <p className="request-work is-short"><span>{work}</span> · {far || `Postcode ${job.postcode}`}</p>
    {onlyYouUntil && <p className="request-card"><strong>This customer asked for you.</strong> You’ve worked for them before, so only you have this job until {date(onlyYouUntil)}. If you can’t take it, please decline so they don’t have to wait.</p>}
    {children}
    {messages}
    <details className="request-more"><summary>More about this job</summary>
      {work.length > 120 && <p>{work}</p>}
      {far && <p>Postcode {job.postcode}</p>}
      {estimate && <><h2>AI estimate</h2>{estimate.source === 'preview' && <p><strong>Test preview.</strong> Typical prices, not the AI quoting service.</p>}
        <ul>{estimate.lines.map((line, index) => <li key={index}>{line.label}: {estimateRange(line.low_cents, line.high_cents)}{line.note && line.low_cents !== null ? `. ${line.note}` : ''}</li>)}</ul>
        <p>Before GST and Skycar’s fee. It’s based on the damage the customer selected and what the AI could see in the photos. You confirm the final price.</p></>}
      {!!checks?.length && <><h2>What the AI ringed</h2><p>It can miss marks or get them wrong, so check each photo yourself.</p>{checks.map(check => <figure key={check.slot} className="request-check"><PhotoCheckNote check={check} prices/></figure>)}</>}
      {earlier.length > 0 && <><h2>Your earlier prices</h2><ul>{earlier.map(item => <li key={item.id}>{item.text}</li>)}</ul></>}
      <h2>How it works</h2>
      <ul><li>A price doesn’t book the job. It’s booked once you and the customer agree on a time.</li><li>You’ll see the customer’s first name and address once the booking is confirmed.</li>
        <li>Skycar pays you your price, plus GST if you’re registered, once the customer has signed off the finished job.</li><li>Every job has a 7-day satisfaction guarantee. If the customer isn’t happy, you come back and put it right at no extra cost.</li></ul>
    </details>
  </>;
}

/** After an answer: straight on to the next customer, or back to the list. */
export function AfterAnswer({ id, account }: { id: string; account: string }) {
  const [next, setNext] = useState<{ id: string; vehicle: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api('/api/v1/technician/jobs', { signal: controller.signal }).then(result => {
      if (result.account !== account || controller.signal.aborted) return;
      const inbox = readTechnicianInbox(result.data) as { jobs: { id: string; vehicle: string; created_at: string }[]; requests?: QuickRequest[] };
      const open = (inbox.requests ?? []).filter(request => !request.quote && request.id !== id).flatMap(request => { const job = inbox.jobs.find(item => item.id === request.id); return job ? [{ request, job }] : []; })
        .sort((a, b) => Number(!a.request.plan?.deadline) - Number(!b.request.plan?.deadline) || Date.parse(a.job.created_at) - Date.parse(b.job.created_at));
      setNext(open[0]?.job ?? null);
    }).catch(() => { /* the list is one tap away */ });
    return () => controller.abort();
  }, [id, account]);
  return next ? <Link className="quick-main" href={`/technician/jobs/${next.id}`}>Next request: {next.vehicle}</Link> : <Link className="quick-main" href="/technician/jobs">Back to your jobs</Link>;
}

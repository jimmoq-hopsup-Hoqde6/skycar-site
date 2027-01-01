"use client";
// The technician's own jobs, sorted by what they have to do next (docs/TECHNICIAN_INBOX.md).
import Link from 'next/link';
import { isToday } from '@/domain/care/trip.mjs';
import { aboutKm } from '@/domain/technician/travel.mjs';
import { withoutEstimate } from '@/domain/quoting/job-estimate.mjs';
import type { jobBoard, Place } from '@/domain/technician/job-board.mjs';
import { date } from '@/features/care/journey/types';
import './job-board.css';

export type BoardJob = { id: string; vehicle: string; service: string; description: string; postcode: string; state: string; access: string; created_at: string; appointment: { starts_at: string; ends_at: string } | null };
export type Board = ReturnType<typeof jobBoard<BoardJob>>;
type Row = Board['you'][number];
type Extras = { tap?: string | null;  rain_jobs?: string[]; new_messages?: string[]; distances?: Record<string, number> };
const adelaide = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', ...options });
const clock = (value: string) => adelaide({ hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value));
const shortDay = (value: string) => adelaide({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(value)).replace(',', '');
/** What to do, for the jobs that need the technician. */
const NEXT: Record<string, string> = {
  'Agree on a day and time': 'They picked you. Suggest a time.',
  'The customer suggested a time': 'Say yes, or suggest another one.',
  'Your next job: you’re on your way': 'Tap “I’ve arrived” when you get there.',
  'Your next job: you’ve arrived': 'Take your before photos, then start the work.',
  'Trip paused': 'Open it to carry on driving.',
  'Work started': 'Finish the job when the work is done.',
  'The booked time has passed': 'Start the work, or agree on another time.',
  'The customer reported a problem': 'Offer a time to fix it.',
};

export const RushLabel = ({ by }: { by: string }) => <p className="board-rush"><strong>24-hour job</strong> <span>Start by {date(by)}</span></p>;
const Mark = ({ tone, label }: Pick<Place, 'tone' | 'label'>) => <span className="board-mark" data-tone={tone}>{tone === 'green' && <span aria-hidden="true">✓</span>}{label}</span>;

function JobRow({ row: { job, tone, label, at, rush }, when, extras }: { row: Row; when: 'time' | 'day' | 'none'; extras: Extras }) {
  const km = extras.distances?.[job.id];
  return <li><Link href={`/technician/jobs/${job.id}`} className="board-job" data-tone={tone} data-rush={rush ? '' : undefined}>
    {rush && <RushLabel by={rush} />}
    <div className="board-head">{at && when === 'time' && <strong className="board-time">{clock(at)}</strong>}<h3>{job.vehicle}</h3><span className="board-arrow" aria-hidden="true">→</span></div>
    <Mark tone={tone} label={label} />
    {NEXT[label] && <span>{NEXT[label]}</span>}
    {extras.tap === job.id && <strong>Leaving now? Open it and tap “I’m on my way”.</strong>}
    <span className="board-work">{job.access === 'selected' ? withoutEstimate(job.description) : job.description}</span>
    <span className="board-where">{at && when === 'day' && `${shortDay(at)}, ${clock(at)} · `}{job.service === 'repair' ? 'Repair' : 'Cleaning'} · {job.postcode}{km !== undefined && ` · ${aboutKm(km)} away`}</span>
    {extras.rain_jobs?.includes(job.id) && <span className="rain-label">Rain likely at this booking</span>}
    {extras.new_messages?.includes(job.id) && <span className="message-label">New message</span>}
  </Link></li>;
}

const Rows = ({ rows, when = 'day', extras }: { rows: Row[]; when?: 'time' | 'day' | 'none'; extras: Extras }) => <ul className="board-list">{rows.map(row => <JobRow key={row.job.id} row={row} when={when} extras={extras} />)}</ul>;

/** How many of each, at the top. Tapping one goes to that part of the page. */
export function BoardSummary({ parts }: { parts: { href: string; count: number; label: string; tone: Place['tone'] | 'gold' }[] }) {
  const shown = parts.filter(part => part.count > 0);
  return shown.length ? <nav className="board-summary" aria-label="Your jobs at a glance">{shown.map(part => <a key={part.href} href={part.href} data-tone={part.tone}><strong>{part.count}</strong> {part.label}</a>)}</nav> : null;
}

export function NeedsYou({ rows, extras }: { rows: Row[]; extras: Extras }) {
  return rows.length ? <section id="needs-you" aria-labelledby="needs-you-title"><h2 id="needs-you-title" className="quick-title">Needs you</h2><Rows rows={rows} extras={extras} /></section> : null;
}

export function BookedJobs({ days, extras }: { days: Board['days']; extras: Extras }) {
  return <section id="booked" aria-labelledby="booked-title"><h2 id="booked-title" className="quick-title">Booked jobs</h2>
    {!days.length && <p className="quick-intro">Nothing booked yet. Jobs appear here once a customer has picked you and a time.</p>}
    {days.map(({ day, rows }) => <div key={day}><h3 className="board-day">{day && isToday(day) ? 'Today' : rows[0].at && adelaide({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(rows[0].at))}</h3><Rows rows={rows} when="time" extras={extras} /></div>)}
  </section>;
}

export function WaitingForCustomer({ rows, extras }: { rows: Row[]; extras: Extras }) {
  return rows.length ? <section id="waiting-for-customer" aria-labelledby="them-title"><h2 id="them-title" className="quick-title">Waiting for the customer</h2><Rows rows={rows} extras={extras} /></section> : null;
}

/** Finished jobs in the technician's profile, by month. Only the newest month is open. */
export function FinishedJobs({ months, more, extras }: { months: Board['months']; more: boolean; extras: Extras }) {
  return <div id="finished" className="board-finished"><h3>Your finished jobs</h3>
    {!months.length && <p>None yet. Each job is kept here, by month, once the customer has signed it off.</p>}
    {months.map(({ month, rows }, index) => <details key={month} open={index === 0}><summary><strong>{new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01`))}</strong><span>{rows.length === 1 ? '1 job' : `${rows.length} jobs`}</span></summary><Rows rows={rows} extras={extras} /></details>)}
    {more && <p>These are from your latest 50 jobs. Ask Skycar about older work.</p>}
  </div>;
}

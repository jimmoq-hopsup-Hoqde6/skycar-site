"use client";
// The technician's finished jobs, for the Profile page (docs/TECHNICIAN_INBOX.md). The Jobs page is jobs-home.tsx.
import Link from 'next/link';
import { aboutKm } from '@/domain/technician/travel.mjs';
import { withoutEstimate } from '@/domain/quoting/job-estimate.mjs';
import type { jobBoard } from '@/domain/technician/job-board.mjs';
import './job-board.css';

export type BoardJob = { id: string; vehicle: string; service: string; description: string; postcode: string; state: string; access: string; created_at: string; appointment: { starts_at: string; ends_at: string } | null };
export type Board = ReturnType<typeof jobBoard<BoardJob>>;
type Row = Board['you'][number];
type Extras = { new_messages?: string[]; distances?: Record<string, number> };
const adelaide = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', ...options });
const clock = (value: string) => adelaide({ hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value));
const shortDay = (value: string) => adelaide({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(value)).replace(',', '');

function JobRow({ row: { job, tone, label, at }, extras }: { row: Row; extras: Extras }) {
  const km = extras.distances?.[job.id];
  return <li><Link href={`/technician/jobs/${job.id}`} className="board-job" data-tone={tone}>
    <div className="board-head"><h3>{job.vehicle}</h3><span className="board-arrow" aria-hidden="true">→</span></div>
    <span className="board-mark" data-tone={tone}>{tone === 'green' && <span aria-hidden="true">✓</span>}{label}</span>
    <span className="board-work">{withoutEstimate(job.description)}</span>
    <span className="board-where">{at && `${shortDay(at)}, ${clock(at)} · `}{job.service === 'repair' ? 'Repair' : 'Cleaning'} · {job.postcode}{km !== undefined && ` · ${aboutKm(km)} away`}</span>
    {extras.new_messages?.includes(job.id) && <span className="message-label">New message</span>}
  </Link></li>;
}

/** Finished jobs in the technician's profile, by month. Only the newest month is open. */
export function FinishedJobs({ months, more, extras }: { months: Board['months']; more: boolean; extras: Extras }) {
  return <div id="finished" className="board-finished"><h3>Your finished jobs</h3>
    {!months.length && <p>None yet. Each job is kept here, by month, once the customer has signed it off.</p>}
    {months.map(({ month, rows }, index) => <details key={month} open={index === 0}><summary><strong>{new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01`))}</strong><span>{rows.length === 1 ? '1 job' : `${rows.length} jobs`}</span></summary><ul className="board-list">{rows.map(row => <JobRow key={row.job.id} row={row} extras={extras} />)}</ul></details>)}
    {more && <p>These are from your latest 50 jobs. Ask Skycar about older work.</p>}
  </div>;
}

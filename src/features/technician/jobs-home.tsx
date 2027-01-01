"use client";
// The Jobs page: this week's pay, the next job, what needs an answer, then everything else (docs/TECHNICIAN_INBOX.md).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppIcon } from '@/components/app-icon';
import { isToday } from '@/domain/care/trip.mjs';
import { aboutKm } from '@/domain/technician/travel.mjs';
import { thisWeek, type TechnicianPay } from '@/domain/technician/pay.mjs';
import { readTechnicianDetail } from '@/domain/technician/inbox.mjs';
import { suggestedPriceCents, withoutEstimate } from '@/domain/quoting/job-estimate.mjs';
import { api, clock, date } from '@/features/care/journey/types';
import { dayText } from '@/domain/care/needed.mjs';
import { adelaideWall } from '@/domain/care/agree-time.mjs';
import type { Board, BoardJob } from './job-board';
import { RequestThumb, type QuickRequest } from './quick-quote';
import { TechnicianTripPanel } from './trip';
import { dollars } from './use-pay';
import './jobs-home.css';

type Row = Board['you'][number];
export type Extras = { rain_jobs?: string[]; new_messages?: string[]; distances?: Record<string, number> };
export type Asked = { request: QuickRequest; item: BoardJob };
type Shared = { extras: Extras; pay: TechnicianPay | null };
const href = (id: string) => `/technician/jobs/${id}`;
const dayOf = (at: string) => adelaideWall(Date.parse(at)).slice(0, 10);
const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');
const away = (km: number) => aboutKm(km).replace(/^About /, '').replace(' km', '\u00a0km');
const payOf = (pay: TechnicianPay | null, id: string) => pay?.jobs.find(job => job.id === id);

export const greeting = (now: number) => { const hour = Number(adelaideWall(now).slice(11, 13)); return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'; };

/** The same sum as the calendar's card. The box keeps its height while it loads, so nothing jumps. */
export function WeekPay({ pay, failed, now }: { pay: TechnicianPay | null; failed: boolean; now: number }) {
  if (!pay) return failed ? null : <div className="home-pay is-loading" aria-hidden="true"/>;
  const week = thisWeek(pay, now);
  return <Link href="/technician/payouts" className={`home-pay ${week.jobs ? '' : 'is-empty'}`}>
    <span>{week.jobs ? 'This week' : 'No jobs booked this week yet'}</span>
    {week.jobs > 0 && <><strong>{dollars(week.cents)}</strong><span>{week.jobs === 1 ? '1 job' : `${week.jobs} jobs`}</span></>}
    {week.unpaid_cents > 0 && <small>{week.unpaid_cents === week.cents ? 'Not paid yet' : `${dollars(week.unpaid_cents)} of this isn’t paid yet`}</small>}
  </Link>;
}

const Labels = ({ id, extras }: { id: string; extras: Extras }) => <>
  {extras.rain_jobs?.includes(id) && <span className="rain-label">Rain likely at this booking</span>}
  {extras.new_messages?.includes(id) && <span className="message-label">New message</span>}
</>;
const Status = ({ tone, label }: Pick<Row, 'tone' | 'label'>) => <span className="board-mark" data-tone={tone}>{tone === 'green' && <span aria-hidden="true">✓</span>}{label}</span>;

/** The one job to think about now. Leaving for it takes one tap here; everything after that is on the job's own page. */
export function NextJob({ row, tap, account, pay, extras, revision }: { row: Row; tap: boolean; account: string; revision: number } & Shared) {
  const { job, at, rush } = row, router = useRouter(), id = job.id, mine = payOf(pay, id), km = extras.distances?.[id];
  const [contact, setContact] = useState<Record<string, string> | null>(null), [asked, setAsked] = useState(false), tapped = useRef(false);
  useEffect(() => {
    if (!tap) return;
    const controller = new AbortController();
    void api(`/api/v1/technician/jobs/${id}`, { signal: controller.signal }).then(result => {
      if (result.account !== account || controller.signal.aborted) return;
      setContact((readTechnicianDetail(result.data, id) as { job: { contact: Record<string, string> | null } }).job.contact);
    }).catch(() => { /* the button works without the map */ }).finally(() => { if (!controller.signal.aborted) setAsked(true); });
    return () => controller.abort();
  }, [tap, id, account]);
  const place = contact?.address ? `${contact.address}, ${contact.suburb}` : mine?.place ?? `Postcode ${job.postcode}`;
  return <section aria-labelledby="next-title"><h2 id="next-title" className="home-title">Your next job</h2>
    <article className="next-job" data-rush={rush ? '' : undefined}>
      <div className="next-job-head"><strong>{at ? `${isToday(dayOf(at)) ? '' : `${dayText(dayOf(at))}, `}${clock(at)}` : 'No time yet'}</strong>{mine && <strong className="home-amount">{dollars(mine.pay_cents)}</strong>}</div>
      <h3>{job.vehicle}</h3>
      <p className="next-job-work">{withoutEstimate(job.description)}</p>
      <p>{join(place, km !== undefined && `${away(km)} away`)}</p>
      <div className="home-labels"><Status tone={row.tone} label={row.label.replace(/^Your next job: y/, 'Y')}/>{rush && <span className="home-gold">24-hour job, start by {date(rush)}</span>}<Labels id={id} extras={extras}/></div>
      {tap && asked && job.appointment
        ? <div onClickCapture={() => { tapped.current = true; }}><TechnicianTripPanel compact id={id} account={account} contact={contact} appointment={job.appointment} revision={revision} onView={view => { if (tapped.current && view.trip) router.push(href(id)); }}/></div>
        : tap ? <div className="next-job-go"><button type="button" className="technician-trip-go" disabled>I’m on my way</button></div>
        : <div className="next-job-go"><Link className="technician-trip-go" href={href(id)}>{job.state === 'in_progress' ? 'Carry on with this job' : 'Open job'}</Link></div>}
      {tap && <Link className="next-job-more" href={href(id)}>Job details</Link>}
    </article>
  </section>;
}

function Short({ id, lead, title, sub, gold, children, right }: { id: string; lead: ReactNode; title: string; sub: ReactNode; gold?: boolean; children?: ReactNode; right?: string | null }) {
  return <li><Link href={href(id)} data-rush={gold ? '' : undefined}><span className="home-lead">{lead}</span>
    <span className="home-what"><strong>{title}</strong><span>{sub}</span>{children}</span>
    {right && <strong className="home-amount">{right}</strong>}<i aria-hidden="true">›</i></Link></li>;
}

/** Requests without a price and jobs that wait for the technician. A 24-hour job comes first, then what is already agreed. */
export function NeedsAnswer({ rows, asked, account, extras }: { rows: Row[]; asked: Asked[]; account: string; extras: Extras }) {
  const count = rows.length + asked.length, ask = ({ request, item }: Asked) => {
    const km = extras.distances?.[item.id], far = km !== undefined && away(km), price = suggestedPriceCents(request.estimate), { deadline } = request.plan ?? {};
    return <Short key={item.id} id={item.id} lead={<RequestThumb id={item.id} account={account}/>} title={item.vehicle} gold={!!deadline} right={price === null ? 'Set price' : dollars(price)}
      sub={deadline ? <span className="home-gold">{join('24-hour job', far)}<br/>Start by {date(deadline)}</span> : join(withoutEstimate(item.description), far)}><Labels id={item.id} extras={extras}/></Short>;
  };
  return count > 0 && <section aria-labelledby="answer-title"><h2 id="answer-title" className="home-title">Needs your answer <span>{count}</span></h2><ul className="home-list">
    {asked.filter(item => item.request.plan?.deadline).map(ask)}
    {rows.map(row => <Short key={row.job.id} id={row.job.id} gold={!!row.rush} lead={<AppIcon name="clock"/>} title={row.job.vehicle} sub={<Status tone={row.tone} label={row.label}/>}><Labels id={row.job.id} extras={extras}/></Short>)}
    {asked.filter(item => !item.request.plan?.deadline).map(ask)}
  </ul></section>;
}

/** Every other booked job, by day. */
export function MoreBooked({ days, next, extras, pay }: { days: Board['days']; next: string | undefined } & Shared) {
  const left = days.map(({ day, rows }) => ({ day, rows: rows.filter(row => row.job.id !== next) })).filter(({ rows }) => rows.length);
  return left.length > 0 && <section aria-label="Booked jobs">{left.map(({ day, rows }) => <div key={day}><h2 className="home-title">{day && isToday(day) ? next ? 'Later today' : 'Today' : day ? dayText(day) : 'Booked'}</h2>
    <ul className="home-list">{rows.map(row => { const mine = payOf(pay, row.job.id), km = extras.distances?.[row.job.id];
      return <Short key={row.job.id} id={row.job.id} gold={!!row.rush} lead={row.at && <b>{clock(row.at).replace(':00', '')}</b>} title={row.job.vehicle} right={mine ? dollars(mine.pay_cents) : null}
        sub={join(mine?.place ?? `Postcode ${row.job.postcode}`, km !== undefined && away(km))}><Status tone={row.tone} label={row.label}/><Labels id={row.job.id} extras={extras}/></Short>; })}</ul></div>)}</section>;
}

/** Nothing to do here: sent prices, offered times and finished work that the customer still has to answer. */
export function CustomersTurn({ rows, sent, extras }: { rows: Row[]; sent: Asked[]; extras: Extras }) {
  return rows.length + sent.length > 0 && <section aria-labelledby="them-title"><h2 id="them-title" className="home-title">Waiting for the customer</h2><ul className="home-list">
    {rows.map(row => <Short key={row.job.id} id={row.job.id} lead={<AppIcon name="clock"/>} title={row.job.vehicle} sub={<Status tone={row.tone} label={row.label}/>}><Labels id={row.job.id} extras={extras}/></Short>)}
    {sent.map(({ request: { quote }, item }) => <Short key={item.id} id={item.id} lead={<AppIcon name="check"/>} title={item.vehicle} right={quote?.price_cents == null ? null : dollars(quote.price_cents)} sub={`Price sent. They can choose you until ${date(quote!.expires_at)}`}><Labels id={item.id} extras={extras}/></Short>)}
  </ul></section>;
}

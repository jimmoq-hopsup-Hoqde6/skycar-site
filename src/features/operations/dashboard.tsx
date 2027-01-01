"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PERIODS, readDashboard } from '@/domain/operations/dashboard.mjs';
import { money } from '@/features/care/journey/types';
import { applicationApi, ApplicationApiError } from '@/features/technician/application-api';
import '@/features/technician/inbox.css';
import './dashboard.css';
import { TechnicianReports } from './technician-reports';
import { SkycarHome } from '@/components/skycar-logo';

type Dashboard = ReturnType<typeof readDashboard>;
type Period = (typeof PERIODS)[number];

const periods: Record<Period, { button: string; words: string }> = {
  week: { button: '7 days', words: 'in the last 7 days' },
  month: { button: 'This month', words: 'this month' },
  last_month: { button: 'Last month', words: 'last month' },
  all: { button: 'All time', words: 'since Skycar started' },
};
const adelaide = 'Australia/Adelaide';
const clock = new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: adelaide });
const dayFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: adelaide });
const monthFormat = new Intl.DateTimeFormat('en-AU', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

/** What is waiting on staff right now, whichever period is chosen. */
function jobsForStaff({ now, waiting, complaints }: Dashboard, reports: number | null) {
  const requests = '/operations/care', technicians = '/operations/technicians';
  return [
    [reports ?? 0, many(reports ?? 0, 'customer report') + ' about a technician', '#reports'],
    [complaints.with_support, many(complaints.with_support, 'complaint needs', 'complaints need') + ' Skycar support', '#complaints'],
    [now.to_confirm, many(now.to_confirm, 'booking') + ' to confirm', requests],
    [now.cancellations, many(now.cancellations, 'customer wants', 'customers want') + ' to cancel', requests],
    [waiting.payouts, many(waiting.payouts, 'finished job') + ' where the technician hasn’t been paid yet', requests],
    [waiting.refunds, many(waiting.refunds, 'refund') + ' not confirmed by Stripe yet', requests],
    [waiting.voucher_refunds, many(waiting.voucher_refunds, 'gift voucher refund') + ' not confirmed by Stripe yet', '/operations/vouchers'],
    [waiting.extras_to_refund, many(waiting.extras_to_refund, 'payment') + ' to refund for extra work that didn’t go ahead', requests],
    [waiting.applications, many(waiting.applications, 'technician') + ' applying to join Skycar', technicians],
  ].filter(([count]) => count) as [number, string, string][];
}

function Amount({ label, cents, children }: { label: string; cents: number; children: React.ReactNode }) {
  return <div><dt>{label}</dt><dd className="dashboard-amount">{money(cents)}</dd><dd className="dashboard-meaning">{children}</dd></div>;
}
function Tiles({ items }: { items: [string, number | string][] }) {
  return <dl className="dashboard-tiles">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function Figures({ data, reports }: { data: Dashboard; reports: number | null }) {
  const { money: sums, bookings, now, complaints, technicians, months } = data;
  const words = periods[data.period].words;
  const todo = jobsForStaff(data, reports);
  const included = [[sums.vouchers_sold_cents, 'gift vouchers sold'], [sums.extras_paid_cents, 'extra work']].filter(([cents]) => cents).map(([cents, what]) => `${money(Number(cents))} for ${what}`).join(' and ');
  const biggest = Math.max(...months.map(item => item.cents), 1);
  return <>
    <section className="technician-panel" aria-labelledby="dashboard-todo"><h2 id="dashboard-todo">Needs you now</h2>
      {todo.length ? <ul className="dashboard-todo">{todo.map(([, text, href]) => <li key={text}>{href.startsWith('#') ? <a href={href}>{text}</a> : <Link href={href}>{text}</Link>}</li>)}</ul> : <p>{reports === null ? 'Nothing else is waiting for you.' : 'Nothing is waiting for you.'}</p>}
    </section>

    <section className="technician-panel" aria-labelledby="dashboard-money"><h2 id="dashboard-money">Money {words}</h2>
      <dl className="dashboard-money">
        <Amount label="Customers paid" cents={sums.customers_paid_cents}>{many(sums.payments, 'card payment')}, including GST and before refunds.{included && ` That includes ${included}.`}</Amount>
        <Amount label="Refunded" cents={sums.refunded_cents}>{sums.refunds ? `Sent back to customers in ${many(sums.refunds, 'refund')}.` : 'Nothing sent back to customers.'}</Amount>
        <Amount label="Paid to technicians" cents={sums.technicians_paid_cents}>For {many(sums.jobs_paid_out, 'finished job')}.{sums.reserves_cents > 0 && ' That includes anything kept for their warranty reserves.'}</Amount>
        <Amount label="Skycar keeps" cents={sums.kept_cents}>
          {sums.jobs_paid_out ? <>What’s left from {sums.jobs_paid_out === 1 ? 'that finished job' : `those ${sums.jobs_paid_out} finished jobs`} after refunds, any referral discount and paying the technician.
            {' '}About {money(sums.gst_cents)} of it is GST to set aside for the tax office, which leaves {money(sums.kept_cents - sums.gst_cents)} before Stripe’s card fees.</> : 'No technician payouts yet, so nothing to count.'}
        </Amount>
      </dl>
      <p className="technician-note">“Skycar keeps” only counts jobs once the technician is paid, so these amounts don’t add up to “Customers paid”. The GST is an estimate. Check it with your accountant.</p>
      <div className="dashboard-held"><h3>Held right now: {money(sums.held_now_cents)}</h3><p>Paid by customers for jobs that aren’t settled yet. Most of it will go to technicians, or back to customers if a job is refunded, so don’t count it as Skycar’s.</p></div>
      {sums.instant_fees_cents > 0 && <div className="dashboard-held"><h3>Instant payout fees: {money(sums.instant_fees_cents)}</h3><p>Paid by technicians who didn’t want to wait, including GST and before Stripe’s own fee. “Skycar keeps” doesn’t include it.</p></div>}
      {sums.reserves_cents > 0 && <div className="dashboard-held"><h3>Technicians’ warranty reserves: {money(sums.reserves_cents)}</h3><p>Kept from their payouts to pay for redoing faulty work. It’s owed back to them if it isn’t needed, so don’t count it as Skycar’s. <Link href="/operations/technicians#reserves">See each technician</Link></p></div>}
      {sums.vouchers_unused_cents > 0 && <div className="dashboard-held"><h3>Gift vouchers not used yet: {money(sums.vouchers_unused_cents)}</h3><p>Skycar has this money but still owes the work, so don’t count it as Skycar’s until the vouchers are used.</p></div>}
    </section>

    <section className="technician-panel" aria-labelledby="dashboard-bookings"><h2 id="dashboard-bookings">Bookings {words}</h2>
      <Tiles items={[['New requests', bookings.requests], ['Bookings confirmed', bookings.confirmed], ['Jobs finished', bookings.finished], ['Cancelled', bookings.cancelled]]} />
      <h3>Where open jobs are now</h3>
      <dl className="dashboard-rows">{([['Waiting for quotes', now.waiting_for_quotes], ['Customer choosing a quote', now.customer_choosing], ['Waiting for you to confirm', now.to_confirm], ['Booked in', now.booked], ['Work under way', now.under_way], ['Customer asked to cancel', now.cancellations]] as const)
        .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </section>

    <section className="technician-panel" aria-labelledby="dashboard-technicians"><h2 id="dashboard-technicians">Top technicians {words}</h2>
      {technicians.length ? <><p className="technician-note">Most finished jobs first. Refunded jobs don’t count.</p><ol className="dashboard-technicians">{technicians.map((item, index) => <li key={`${index}:${item.name}`}>
        <strong>{item.name}</strong>
        <p>{many(item.jobs, 'job')} finished, {money(item.value_cents)} in customer prices</p>
        <p>{item.rating === null ? 'No ratings yet' : `${item.rating} out of 5 stars from ${many(item.ratings, 'rating')}`}{item.problems > 0 && `. ${many(item.problems, 'job')} with a complaint`}</p>
      </li>)}</ol></> : <p>No finished jobs {words}.</p>}
    </section>

    <section className="technician-panel" id="complaints" aria-labelledby="dashboard-complaints"><h2 id="dashboard-complaints">Complaints {words}</h2>
      <Tiles items={[['Problems reported', complaints.reported], ['Ratings of 1 or 2 stars', complaints.low_ratings], ['Average rating', complaints.rating === null ? 'None yet' : `${complaints.rating} / 5`]]} />
      <h3>Still open: {complaints.with_support + complaints.being_fixed}</h3>
      {complaints.open.length ? <ul className="dashboard-open">{complaints.open.map(item => <li key={item.request_id}>
        <strong>{item.with_support ? 'Needs Skycar support' : 'Technician is fixing it'}</strong>
        <p>“{item.details}{item.details.length === 200 && '…'}”</p>
        <p className="technician-note">{item.technician ?? 'No technician'}, reported {dayFormat.format(new Date(item.reported_at))}</p>
        <Link href={`/operations/care?request=${encodeURIComponent(item.request_id)}`}>Open this job</Link>
      </li>)}</ul> : <p>No open complaints.</p>}
      {complaints.with_support + complaints.being_fixed > complaints.open.length && <p>Showing the first {complaints.open.length}. The rest are under <Link href="/operations/care">Requests</Link>.</p>}
    </section>

    {data.early_access !== null && <section className="technician-panel" aria-labelledby="dashboard-rewards"><h2 id="dashboard-rewards">Waiting for rewards: {data.early_access}</h2>
      <p className="technician-note">People who left their email under “Rewards coming soon”, since it started.</p>
    </section>}

    <section className="technician-panel" aria-labelledby="dashboard-months"><h2 id="dashboard-months">Customers paid each month</h2>
      <p className="technician-note">Including GST and before refunds.</p>
      <dl className="dashboard-months">{months.map(item => <div key={item.month}><dt>{monthFormat.format(new Date(`${item.month}-01T00:00:00Z`))}</dt>
        <dd><span className="dashboard-bar" aria-hidden="true"><i style={{ width: `${item.cents / biggest * 100}%` }} /></span>{money(item.cents)}</dd></div>)}</dl>
    </section>
  </>;
}

/** Bookings, money, technicians and complaints at a glance, for Skycar staff only. */
export function OwnerDashboard() {
  const [period, setPeriod] = useState<Period>('month');
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  // How many reports about technicians are open, or null while that isn't known.
  const [reports, setReports] = useState<number | null>(null);
  const latest = useRef(0);
  const load = useCallback(async (wanted: Period) => {
    const version = ++latest.current;
    try {
      const next = readDashboard(await applicationApi(`/api/v1/operations/dashboard?period=${wanted}`));
      if (version !== latest.current) return;
      setData(next); setError(''); setDenied(false);
    } catch (caught) {
      if (version !== latest.current) return;
      const refused = caught instanceof ApplicationApiError && [401, 403].includes(caught.status);
      setError(caught instanceof ApplicationApiError ? caught.message : 'The figures could not be checked. Please try again.');
      setDenied(refused);
      if (refused) setData(null);
    }
  }, []);
  useEffect(() => {
    const refresh = () => void load(period);
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load, period]);

  const shown = data?.period === period ? data : null;
  return <main className="technician-shell">
    <nav className="technician-nav technician-menu" aria-label="Operations navigation"><SkycarHome href="/operations/dashboard"/><Link href="/operations/dashboard" aria-current="page">Dashboard</Link><Link href="/operations/care">Requests</Link><Link href="/operations/technicians">Technicians</Link><Link href="/operations/news">News</Link><Link href="/auth/sign-out">Sign out</Link></nav>
    <header><p className="technician-eyebrow">PRIVATE OPERATIONS</p><h1>Dashboard</h1></header>
    {!denied && <TechnicianReports onOpen={setReports} />}
    {!denied && <div className="dashboard-periods" role="group" aria-label="Time period">{PERIODS.map(item => <button key={item} type="button" aria-pressed={period === item} onClick={() => setPeriod(item)}>{periods[item].button}</button>)}</div>}
    {error && <section className="technician-error" role="alert"><p>{error}</p>{denied ? <Link href="/auth/sign-in?next=%2Foperations%2Fdashboard">Sign in with a Skycar staff account</Link> : <button type="button" onClick={() => void load(period)}>Try again</button>}</section>}
    {!shown && !error && <p role="status">Loading your figures…</p>}
    {shown && <>
      <p className="technician-note" role="status">Updated {clock.format(new Date(shown.generated_at))}, Adelaide time.{shown.practice && ' Practice payments only: no real money has moved.'}</p>
      <Figures data={shown} reports={reports} />
    </>}
  </main>;
}

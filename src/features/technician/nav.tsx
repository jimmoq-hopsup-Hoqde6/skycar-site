import Link from 'next/link';

const pages = [
  ['/technician/jobs', 'My work'], ['/technician/filters', 'Job filters'], ['/technician/availability', 'Availability'],
  ['/technician/payouts', 'Payouts'], ['/technician/membership', 'Membership'],
] as const;

/** `current` is left out on a single job, which is under My work but isn't the list. */
export function TechnicianNav({ current }: { current?: (typeof pages)[number][0] }) {
  return <nav className="technician-nav technician-menu" aria-label="Technician navigation">
    <Link className="technician-wordmark" href="/technician/jobs">skycar<span>●</span></Link>
    {pages.map(([href, name]) => <Link key={href} href={href} aria-current={current === href ? 'page' : undefined}>{name}</Link>)}
    <Link href="/auth/sign-out">Sign out</Link>
  </nav>;
}

"use client";
// On the pages a customer comes back to: the requests this phone sent, and whether one that was cut off got through.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppIcon } from '@/components/app-icon';
import { date } from '@/domain/care/when.mjs';
import { findGuestRequest } from './guest-send';
import { useKeepChecking } from './keep-checking';
import { forgetSending, readSending, readSent, rememberSent, type Sending, type Sent } from './sent-requests';
import './your-request.css';

// The server can still be saving photos when the page is opened again, so one "no" is not enough.
const SURE_AFTER = 3;

export function YourRequest({ sendingOnly = false }: { sendingOnly?: boolean }) {
  const [sent, setSent] = useState<Sent[]>([]);
  const [sending, setSending] = useState<Sending | null>(null);
  const [state, setState] = useState<'checking' | 'arrived' | 'missing'>('checking');
  const [misses, setMisses] = useState(0);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage can only be read after the page has loaded
  useEffect(() => { setSending(readSending()); setSent(readSent()); }, []);

  async function check() {
    if (!sending) return;
    const found = await findGuestRequest(sending.key, sending.photos);
    if (found) { rememberSent(found.id, sending.vehicle, found.created_at); setSent(readSent()); setState('arrived'); return; }
    if (misses + 1 >= SURE_AFTER) { forgetSending(); setState('missing'); }
    setMisses(misses + 1);
  }
  useKeepChecking(!!sending && state === 'checking', check);

  const open = (item: Sent) => <Link key={item.id} className="your-request" href={`/care/journey/${encodeURIComponent(item.id)}`}>
    <span><strong>{item.vehicle}</strong><small>Sent {date(new Date(item.at).toISOString())}</small></span><span className="your-request-open">Open <AppIcon name="arrow"/></span></Link>;
  if (sending && state === 'checking') return <section className="your-request-box" role="status"><h2>Checking your request</h2><p>We’re finding out whether your request for the {sending.vehicle} reached us. This updates by itself.</p></section>;
  if (state === 'missing') return <section className="your-request-box" role="status"><h2>Your last request didn’t reach us</h2><p>The connection dropped before it was sent, so nothing was booked. Please send it again.</p><Link className="your-request-again" href="/care/start">Send it again <AppIcon name="arrow"/></Link></section>;
  const shown = sendingOnly ? (state === 'arrived' ? sent.slice(0, 1) : []) : sent;
  if (!shown.length) return null;
  return <section className="your-request-box" role={state === 'arrived' ? 'status' : undefined} aria-label="Your requests"><h2>{state === 'arrived' ? 'Your request is in' : shown.length === 1 ? 'Your request' : 'Your requests'}</h2>
    {state === 'arrived' && <p>It arrived safely. You don’t need to send it again.</p>}{shown.map(open)}</section>;
}

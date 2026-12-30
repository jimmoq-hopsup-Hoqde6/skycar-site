"use client";
// On the pages a customer comes back to: the requests this phone sent, and whether one that was cut off got through.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { REPLY_ARRIVED } from './replies/signals';
import { AppIcon } from '@/components/app-icon';
import { date } from '@/domain/care/when.mjs';
import { findGuestRequest } from './guest-send';
import { useKeepChecking } from './keep-checking';
import { forgetSending, readSending, readSent, rememberSent, sentState, sentStatus, type Sending, type Sent } from './sent-requests';
import './your-request.css';

// The server can still be saving photos when the page is opened again, so one "no" is not enough.
const SURE_AFTER = 3;

/** `listed`: requests the page already shows from the account. `onShown`: tells the page whether there is anything here. `hold`: the page is still loading its own list. */
export function YourRequest({ sendingOnly = false, listed, hold = false, onShown }: { sendingOnly?: boolean; listed?: string[]; hold?: boolean; onShown?: (shown: boolean) => void }) {
  const [sent, setSent] = useState<Sent[]>([]);
  const [sending, setSending] = useState<Sending | null>(null);
  const [state, setState] = useState<'checking' | 'arrived' | 'missing'>('checking');
  const [misses, setMisses] = useState(0);
  const [states, setStates] = useState<Record<string, string>>({});
  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage can only be read after the page has loaded
  useEffect(() => { setSending(readSending()); setSent(readSent()); }, []);

  // Asked once, and again when the customer comes back or a technician answers. Without an answer the request still shows.
  const ids = sendingOnly ? '' : sent.map(item => item.id).join();
  useEffect(() => {
    if (!ids) return;
    let active = true;
    const look = () => { if (document.visibilityState === 'visible') for (const id of ids.split(',')) void sentState(id).then(next => { if (active && next) setStates(current => ({ ...current, [id]: next })); }); };
    look();
    document.addEventListener('visibilitychange', look); window.addEventListener(REPLY_ARRIVED, look);
    return () => { active = false; document.removeEventListener('visibilitychange', look); window.removeEventListener(REPLY_ARRIVED, look); };
  }, [ids]);

  async function check() {
    if (!sending) return;
    const found = await findGuestRequest(sending.key, sending.photos);
    if (found) { rememberSent(found.id, sending.vehicle, found.created_at); setSent(readSent()); setState('arrived'); return; }
    if (misses + 1 >= SURE_AFTER) { forgetSending(); setState('missing'); }
    setMisses(misses + 1);
  }
  useKeepChecking(!!sending && state === 'checking', check);

  const open = (item: Sent) => <Link key={item.id} className="your-request" href={`/care/journey/${encodeURIComponent(item.id)}`}>
    <span><strong>{item.vehicle}</strong>{sentStatus(states[item.id]) && <span className="your-request-status">{sentStatus(states[item.id])}</span>}<small>Sent {date(new Date(item.at).toISOString())}</small></span><span className="your-request-open">Open <AppIcon name="arrow"/></span></Link>;
  const shown = (sendingOnly ? (state === 'arrived' ? sent.slice(0, 1) : []) : sent).filter(item => !listed?.includes(item.id));
  const visible = shown.length > 0 || (!!sending && state === 'checking') || state === 'missing';
  useEffect(() => { onShown?.(visible); }, [visible, onShown]);
  if (hold) return null;
  if (sending && state === 'checking') return <section className="your-request-box" role="status"><h2>Checking your request</h2><p>We’re finding out whether your request for the {sending.vehicle} reached us. This updates by itself.</p></section>;
  if (state === 'missing') return <section className="your-request-box" role="status"><h2>Your last request didn’t reach us</h2><p>The connection dropped before it was sent, so nothing was booked. Please send it again.</p><Link className="your-request-again" href="/care/start">Send it again <AppIcon name="arrow"/></Link></section>;
  if (!shown.length) return null;
  return <section className="your-request-box" role={state === 'arrived' ? 'status' : undefined} aria-label="Your requests"><h2>{state === 'arrived' ? 'Your request is in' : shown.length === 1 ? 'Your request' : 'Your requests'}</h2>
    {state === 'arrived' && <p>It arrived safely. You don’t need to send it again.</p>}{shown.map(open)}</section>;
}

"use client";
// The chat between the customer and a technician, from the technician's first quote. Skycar staff can read it on the
// operations page. Before the customer chooses, each quote has its own chat.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { PERSONAL_DETAILS_MESSAGE, personalDetails } from '@/domain/care/personal-details.mjs';
import { MAX_MESSAGE, readMessagesView } from '@/domain/care/messages.mjs';
import { messageReply } from '@/domain/care/replies.mjs';
import { announce, repliesChanged, REPLY_ARRIVED, REPLY_OPENED } from '@/features/care/replies/signals';
import { api, JourneyApiError } from './types';
import './messages.css';

type View = ReturnType<typeof readMessagesView>;
type Role = 'customer' | 'technician' | 'staff';
/** `name`: who the messages are with. `revision` changes when the page around it refreshes. */
type Props = { role: Role; id: string; account: string; name: string; revision: number;
  /** Before the customer chooses: the technician whose quote this is, and what to do when that quote changes. */
  expert?: string; quoteId?: string; onQuoteChanged?: () => void; quoting?: boolean;
  /** The two are choosing a day and time, so the chat starts open. */
  agreeing?: boolean };
const OPEN_REFRESH_MS = 8000, CLOSED_REFRESH_MS = 30000;
const time = (value: string) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value));

const staffLabel = (item: View['messages'][number]) => (item.sender === 'customer' ? `Customer${item.technician ? ` to ${item.technician}` : ''}` : item.technician ?? 'Technician');

export function Messages({ role, id, account, name, revision, expert, quoteId, onQuoteChanged, quoting = !!expert, agreeing = false }: Props) {
  const url = role === 'technician' ? `/api/v1/technician/jobs/${id}/messages` : `/api/v1/care/journey/${id}/messages${expert ? `?expert=${expert}` : ''}`;
  const [view, setView] = useState<View | null>(null);
  const [shown, setShown] = useState(agreeing);
  const [failed, setFailed] = useState(false);
  const [changed, setChanged] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLElement>(null), list = useRef<HTMLOListElement>(null);
  // A message whose answer was lost is sent again with the same id, so it is saved once.
  const draft = useRef<{ id: string; body: string } | null>(null);
  const locked = useRef(false), linked = useRef(false), order = useRef(0);

  const call = useCallback(async (body?: unknown, signal?: AbortSignal) => {
    const turn = ++order.current;
    const result = await api(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { signal });
    if (result.account !== account) throw new JourneyApiError('Your account changed. Refresh before continuing.', 403, false);
    const next = readMessagesView(result.data);
    // An older answer that arrives late must not replace a newer one.
    if (!signal?.aborted && turn === order.current) { setView(next); setFailed(false); }
    return next;
  }, [url, account]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (locked.current) return;
    try { await call(undefined, signal); } catch { if (!signal?.aborted) setFailed(true); }
  }, [call]);

  useEffect(() => { const controller = new AbortController(); queueMicrotask(() => void refresh(controller.signal)); return () => controller.abort(); }, [refresh, revision]);
  const live = role !== 'staff' && view?.enabled === true && view.open;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, shown ? OPEN_REFRESH_MS : CLOSED_REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, shown, refresh]);

  // For the customer, an answer comes with the Skycar reply sound (docs/REPLIES.md). In an open chat the message itself is the
  // sign, so only the sound plays; otherwise the note at the top of the page says it.
  const customer = role === 'customer', answer = view?.enabled ? view.messages.findLast(item => item.sender === 'technician')?.id ?? 0 : null, known = useRef<number | null>(null);
  useEffect(() => {
    if (!customer || answer === null) return;
    if (known.current !== null && answer > known.current) { if (shown) announce([messageReply(id, answer)]); else repliesChanged(); }
    known.current = answer;
  }, [customer, answer, shown, id]);
  const unreadNow = view?.unread ?? 0;
  useEffect(() => {
    if (!customer) return;
    const arrived = () => void refresh();
    const opened = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== 'messages' || (expert && !unreadNow)) return;
      setShown(true); section.current?.scrollIntoView({ block: 'start' });
    };
    window.addEventListener(REPLY_ARRIVED, arrived); window.addEventListener(REPLY_OPENED, opened);
    return () => { window.removeEventListener(REPLY_ARRIVED, arrived); window.removeEventListener(REPLY_OPENED, opened); };
  }, [customer, expert, unreadNow, refresh]);

  // The technician changed the price or time while this page was open. Reload it once for each change.
  const latest = view?.enabled ? view.quote_id : undefined, reported = useRef<string | null | undefined>(quoteId);
  useEffect(() => {
    if (!quoteId || latest === undefined || latest === quoteId || latest === reported.current) return;
    reported.current = latest;
    queueMicrotask(() => { if (latest) setChanged(true); onQuoteChanged?.(); });
  }, [latest, quoteId, onQuoteChanged]);
  // The booking page also refreshes by itself (D-030), and may show the changed quote before the chat has noticed it.
  const shownQuote = useRef(quoteId);
  useEffect(() => {
    if (!quoteId || quoteId === shownQuote.current) return;
    if (shownQuote.current) queueMicrotask(() => setChanged(true));
    shownQuote.current = quoteId;
  }, [quoteId]);

  // The link in the email opens the conversation. With several quotes, that is the one with something new.
  const ready = view?.enabled === true && (view.open || view.messages.length > 0);
  const linkable = ready && (!expert || view.unread > 0);
  useEffect(() => {
    if (!linkable || linked.current || window.location.hash !== '#messages') return;
    linked.current = true;
    queueMicrotask(() => { setShown(true); section.current?.scrollIntoView({ block: 'start' }); });
  }, [linkable]);

  const last = view?.messages.at(-1)?.id ?? 0, unread = view?.unread ?? 0;
  useEffect(() => { if (shown && list.current) list.current.scrollTop = list.current.scrollHeight; }, [shown, last]);
  // Read means the open conversation is on the screen.
  useEffect(() => {
    const element = section.current;
    if (!shown || !unread || !last || !element) return;
    let sent = false;
    const mark = () => { if (!sent && document.visibilityState === 'visible') { sent = true; call({ action: 'read', up_to: last }).then(() => { if (customer) repliesChanged(); }).catch(() => { /* tried again with the next message or visit */ }); } };
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) mark(); });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [shown, unread, last, call, customer]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = text.trim();
    if (!body || locked.current) return;
    if (personalDetails(body)) { setError(PERSONAL_DETAILS_MESSAGE); return; }
    if (draft.current?.body !== body) draft.current = { id: crypto.randomUUID(), body };
    locked.current = true; setBusy(true); setError('');
    try { await call({ action: 'send', ...draft.current }); draft.current = null; setText(''); }
    catch (caught) { setError(caught instanceof JourneyApiError && !caught.retryable ? caught.message : 'We couldn’t confirm that your message was sent. Press Send to try again. It won’t be sent twice.'); }
    finally { locked.current = false; setBusy(false); }
  }

  if (!view || !ready) return null;
  const technician = role === 'technician';
  const Heading = expert ? 'h4' : 'h2';
  const heading = role === 'staff' ? 'Customer and technician messages' : `Messages with ${name}`;
  const label = unread ? `Read ${unread} new message${unread === 1 ? '' : 's'}` : view.messages.length ? 'Open messages' : `Message ${name}`;
  return <section ref={section} id={expert ? undefined : 'messages'} className={`${technician ? 'technician-panel' : expert ? 'journey-quote-chat' : 'journey-panel'} journey-chat`} data-unread={unread > 0 || undefined} aria-label={expert ? heading : 'Messages'}>
    {!technician && !expert && <p className="eyebrow">MESSAGES</p>}
    <Heading>{heading}</Heading>
    {changed && <p role="status">{name} changed their quote. Check the price above.</p>}
    {!shown ? <>
      <p role="status">{unread ? `You have ${unread} new message${unread === 1 ? '' : 's'}.` : view.messages.length ? `${view.messages.length} message${view.messages.length === 1 ? '' : 's'}.` : role === 'staff' ? 'No messages yet.' : quoting ? (technician ? 'Talk through the repair.' : 'Ask about the repair before you choose. You agree on the day and time afterwards.') : 'Ask about parking, access or the job.'}</p>
      {(role !== 'staff' || view.messages.length > 0) && <button type="button" className={technician ? undefined : 'care-entry-button'} onClick={() => setShown(true)}>{label}</button>}
    </> : <>
      {view.messages.length > 0 && <ol ref={list} className="journey-chat-list" role="log" aria-label={heading} tabIndex={0}>
        {view.messages.map(item => <li key={item.id} data-mine={item.sender === role || (role === 'staff' && item.sender === 'technician') || undefined}>
          <span>{item.sender === role ? 'You' : role === 'staff' ? staffLabel(item) : name} · <time dateTime={item.created_at}>{time(item.created_at)}</time></span>
          <p>{item.body}</p></li>)}
      </ol>}
      {role !== 'staff' && (view.open ? <form onSubmit={send}>
        <label className={technician ? undefined : 'care-field'}>Your message<textarea value={text} maxLength={MAX_MESSAGE} rows={3} disabled={busy} required onChange={event => { setText(event.currentTarget.value); setError(''); }} /></label>
        <button type="submit" className={technician ? undefined : 'care-entry-button'} disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button>
      </form> : <p>This chat is closed. {quoting && technician ? 'It opens again when you send a new quote.' : 'You can still read it.'}</p>)}
      {error && <p role="alert">{error}</p>}
      {quoting && view.open && <p className="journey-chat-note">{technician ? 'Agreed on another price? Change it below. The customer pays the price shown there.' : `If you agree on another price, ${name} changes the quote. You pay the price on the quote.`}</p>}
      {agreeing && <p className="journey-chat-note">A time written here isn’t booked yet. Suggest or accept it above.</p>}
      {role !== 'staff' && <p className="journey-chat-note">Personal details, such as phone numbers and emails, can’t be sent here. Skycar can read this chat to help if something goes wrong.</p>}
      <button type="button" className={technician ? undefined : 'journey-text-button'} onClick={() => setShown(false)}>Close messages</button>
    </>}
    {failed && <p role="status">We couldn’t check for new messages just now. We’ll keep trying.</p>}
  </section>;
}

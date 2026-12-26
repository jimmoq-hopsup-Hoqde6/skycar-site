"use client";
// The chat between the customer and the technician on a booking. Skycar staff can read it on the operations page.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { PERSONAL_DETAILS_MESSAGE, personalDetails } from '@/domain/care/personal-details.mjs';
import { MAX_MESSAGE, readMessagesView } from '@/domain/care/messages.mjs';
import { api, JourneyApiError } from './types';
import './messages.css';

type View = ReturnType<typeof readMessagesView>;
type Role = 'customer' | 'technician' | 'staff';
/** `name`: who the messages are with. `revision` changes when the page around it refreshes. */
type Props = { role: Role; id: string; account: string; name: string; revision: number };
const OPEN_REFRESH_MS = 8000, CLOSED_REFRESH_MS = 30000;
const time = (value: string) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value));

export function Messages({ role, id, account, name, revision }: Props) {
  const url = role === 'technician' ? `/api/v1/technician/jobs/${id}/messages` : `/api/v1/care/journey/${id}/messages`;
  const [view, setView] = useState<View | null>(null);
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);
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

  // The link in the email opens the conversation.
  const ready = view?.enabled === true && (view.open || view.messages.length > 0);
  useEffect(() => {
    if (!ready || linked.current || window.location.hash !== '#messages') return;
    linked.current = true;
    queueMicrotask(() => { setShown(true); section.current?.scrollIntoView({ block: 'start' }); });
  }, [ready]);

  const last = view?.messages.at(-1)?.id ?? 0, unread = view?.unread ?? 0;
  useEffect(() => { if (shown && list.current) list.current.scrollTop = list.current.scrollHeight; }, [shown, last]);
  // Read means the open conversation is on the screen.
  useEffect(() => {
    const element = section.current;
    if (!shown || !unread || !last || !element) return;
    let sent = false;
    const mark = () => { if (!sent && document.visibilityState === 'visible') { sent = true; call({ action: 'read', up_to: last }).catch(() => { /* tried again with the next message or visit */ }); } };
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) mark(); });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [shown, unread, last, call]);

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
  const heading = role === 'staff' ? 'Customer and technician messages' : `Messages with ${name}`;
  const label = unread ? `Read ${unread} new message${unread === 1 ? '' : 's'}` : view.messages.length ? 'Open messages' : `Message ${name}`;
  return <section ref={section} id="messages" className={`${technician ? 'technician-panel' : 'journey-panel'} journey-chat`} data-unread={unread > 0 || undefined} aria-label="Messages">
    {!technician && <p className="eyebrow">MESSAGES</p>}
    <h2>{heading}</h2>
    {!shown ? <>
      <p role="status">{unread ? `You have ${unread} new message${unread === 1 ? '' : 's'}.` : view.messages.length ? `${view.messages.length} message${view.messages.length === 1 ? '' : 's'}.` : role === 'staff' ? 'No messages yet.' : 'Ask about parking, access or the job.'}</p>
      {(role !== 'staff' || view.messages.length > 0) && <button type="button" className={technician ? undefined : 'care-entry-button'} onClick={() => setShown(true)}>{label}</button>}
    </> : <>
      {view.messages.length > 0 && <ol ref={list} className="journey-chat-list" role="log" aria-label={heading} tabIndex={0}>
        {view.messages.map(item => <li key={item.id} data-mine={item.sender === role || (role === 'staff' && item.sender === 'technician') || undefined}>
          <span>{item.sender === role ? 'You' : role === 'staff' ? (item.sender === 'customer' ? 'Customer' : 'Technician') : name} · <time dateTime={item.created_at}>{time(item.created_at)}</time></span>
          <p>{item.body}</p></li>)}
      </ol>}
      {role !== 'staff' && (view.open ? <form onSubmit={send}>
        <label className={technician ? undefined : 'care-field'}>Your message<textarea value={text} maxLength={MAX_MESSAGE} rows={3} disabled={busy} required onChange={event => { setText(event.currentTarget.value); setError(''); }} /></label>
        <button type="submit" className={technician ? undefined : 'care-entry-button'} disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</button>
      </form> : <p>This chat is closed. You can still read it.</p>)}
      {error && <p role="alert">{error}</p>}
      {role !== 'staff' && <p className="journey-chat-note">Personal details, such as phone numbers and emails, can’t be sent here. Skycar can read this chat to help if something goes wrong.</p>}
      <button type="button" className={technician ? undefined : 'journey-text-button'} onClick={() => setShown(false)}>Close messages</button>
    </>}
    {failed && <p role="status">We couldn’t check for new messages just now. We’ll keep trying.</p>}
  </section>;
}

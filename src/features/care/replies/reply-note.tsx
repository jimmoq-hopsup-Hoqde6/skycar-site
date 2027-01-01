"use client";
// On every customer page: a note, and a short sound, when a technician answers (docs/REPLIES.md).
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { nextLook, readReplies, replyNote } from '@/domain/care/replies.mjs';
import { prepareSound, setSoundOn, soundOn, unlockSound } from '@/features/opening/sounds';
import { needsCustomer, readSent, stateOf } from '../sent-requests';
import { announce, isDone, MY_TURN, REPLIES_CHANGED, replyDone, REPLY_ARRIVED, REPLY_OPENED } from './signals';
import './reply-note.css';

type Answer = ReturnType<typeof readReplies>;
type Reply = Answer['replies'][number];
const ACCOUNT = '/api/v1/care/replies', TIMEOUT_MS = 10_000;
const STAFF_PAGES = /^\/(technician|operations|auth)(\/|$)/;
const jobOf = (path: string) => /^\/care\/journey\/([0-9a-f-]{36})$/i.exec(path)?.[1]?.toLowerCase() ?? null;
// Only some browsers say how good the connection is.
const weakSignal = () => { const line = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection; return !!line && (line.saveData === true || /2g/.test(line.effectiveType ?? '')); };

/** null: no answer this time. 'closed': this address has nothing for this browser. */
async function ask(url: string): Promise<Answer | 'closed' | null> {
  const stop = new AbortController(), timer = window.setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: stop.signal });
    if (response.status >= 400 && response.status < 500 && response.status !== 429) return 'closed';
    return response.ok ? readReplies((await response.json()).data) : null;
  } catch { return null; } finally { window.clearTimeout(timer); }
}

export function ReplyNote() {
  const path = usePathname(), off = STAFF_PAGES.test(path);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [listening, setListening] = useState(false);
  const [sound, setSound] = useState(true);
  // What each address last answered. An address with nothing to wait for is not asked again until the customer moves on.
  const answers = useRef(new Map<string, Answer>()), resting = useRef(new Set<string>());
  const running = useRef(false), again = useRef(false), timer = useRef(0), failures = useRef(0), began = useRef(0);
  const here = useRef(path), arrived = useRef(false), look = useRef<() => void>(() => {});

  const show = useCallback(() => {
    const seen = new Map<string, Reply>();
    for (const answer of answers.current.values()) for (const reply of answer.replies) if (!isDone(reply.id)) seen.set(reply.id, reply);
    setReplies([...seen.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)));
    return [...seen.values()];
  }, []);

  const run = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (STAFF_PAGES.test(here.current) || document.visibilityState !== 'visible' || !navigator.onLine) return;
    if (running.current) { again.current = true; return; }
    const later = (wait: number) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => look.current(), wait); };
    // The opening has its own sound, and covers the page.
    if (document.documentElement.dataset.opening === 'on') { later(2000); return; }
    const urls = [ACCOUNT, ...readSent().map(item => `/api/v1/care/journey/${item.id}/replies`)].filter(url => !resting.current.has(url));
    if (!urls.length) { setListening(false); return; }
    running.current = true;
    const page = here.current, first = arrived.current;
    const found = await Promise.all(urls.map(ask));
    running.current = false;
    found.forEach((answer, index) => {
      const url = urls[index];
      if (answer === null) return;
      if (answer === 'closed') { answers.current.delete(url); resting.current.add(url); return; }
      answers.current.set(url, answer);
      if (!answer.waiting) resting.current.add(url);
    });
    window.dispatchEvent(new CustomEvent(MY_TURN, { detail: [...answers.current.values()].some(answer => needsCustomer(stateOf(answer))) }));
    failures.current = found.includes(null) ? failures.current + 1 : 0;
    // Someone who opens a booking sees what is there. Only what comes after that is news.
    const job = jobOf(page);
    if (job && first && page === here.current && !found.includes(null)) {
      arrived.current = false;
      replyDone([...answers.current.values()].flatMap(answer => answer.replies).filter(reply => reply.job === job).map(reply => reply.id));
    }
    // Leaving for a booking while the answer was on its way: that page asks for itself.
    if (page === here.current) {
      const open = show();
      if (open.length && announce(open.map(reply => reply.id))) window.dispatchEvent(new Event(REPLY_ARRIVED));
    }
    const waiting = urls.some(url => !resting.current.has(url));
    setListening(waiting);
    if (again.current) { again.current = false; look.current(); }
    else if (waiting) later(nextLook({ minutes: (Date.now() - began.current) / 60_000, failures: failures.current, weak: weakSignal() }));
  }, [show]);
  useEffect(() => { look.current = () => void run(); }, [run]);

  // Each new page asks once. Someone without an account is only asked about again after the sign-in pages.
  useEffect(() => {
    const from = here.current; here.current = path;
    began.current = Date.now(); arrived.current = !!jobOf(path);
    if (answers.current.get(ACCOUNT)?.signed_in || /^\/auth\//.test(from)) resting.current.delete(ACCOUNT);
    const job = jobOf(path);
    if (job) { replyDone([...answers.current.values()].flatMap(answer => answer.replies).filter(reply => reply.job === job).map(reply => reply.id)); resting.current.delete(`/api/v1/care/journey/${job}/replies`); }
    const start = window.setTimeout(() => { setSound(soundOn()); show(); look.current(); }, 0);
    return () => window.clearTimeout(start);
  }, [path, show]);

  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') { began.current = Date.now(); failures.current = 0; look.current(); } else window.clearTimeout(timer.current); };
    const now = () => look.current();
    window.addEventListener('online', back); document.addEventListener('visibilitychange', back); window.addEventListener(REPLIES_CHANGED, now);
    return () => { window.clearTimeout(timer.current); window.removeEventListener('online', back); document.removeEventListener('visibilitychange', back); window.removeEventListener(REPLIES_CHANGED, now); };
  }, []);

  // Phones only allow a sound after a tap, so any tap while waiting makes the later one possible.
  useEffect(() => {
    if (!listening || !sound) return;
    void prepareSound('reply');
    const taps = ['click', 'touchend', 'keydown'] as const;
    taps.forEach(name => window.addEventListener(name, unlockSound, { passive: true }));
    return () => taps.forEach(name => window.removeEventListener(name, unlockSound));
  }, [listening, sound]);

  const done = (list: Reply[]) => { replyDone(list.map(reply => reply.id)); show(); };
  const reply = off ? undefined : replies[0];
  const note = reply && replyNote(reply), more = replies.length - 1;
  function toggle() { const next = !sound; setSound(next); setSoundOn(next); if (next) unlockSound(); }
  return <div className="reply-place" aria-live="polite">{reply && note && <section key={reply.id} className="reply-note" aria-label={reply.kind === 'paid' ? 'Your booking is paid' : 'A technician replied'}>
    <div><p className="reply-title">{note.title}</p>{more > 0 && <p>{more === 1 ? 'You have 1 more reply.' : `You have ${more} more replies.`}</p>}</div>
    <button type="button" className="reply-icon" aria-pressed={sound} aria-label="Reply sound" onClick={toggle}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/>{sound ? <path d="M15.5 9.5q2 2.5 0 5M18 7q4 5 0 10"/> : <path d="m16 10 4 4m0-4-4 4"/>}</svg></button>
    <button type="button" className="reply-icon" aria-label="Close" onClick={() => done(replies)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg></button>
    <Link className="reply-open" href={note.href} onClick={() => {
      const already = jobOf(path) === reply.job;
      done(replies.filter(item => item.job === reply.job));
      if (already) window.dispatchEvent(new CustomEvent(REPLY_OPENED, { detail: note.place }));
    }}>{note.action}</Link>
  </section>}</div>;
}

// How the open booking page and the reply note keep each other up to date, and which replies this phone has already told about.
import { playSound, soundAllowedNow, soundOn } from '@/features/opening/sounds';

/** The booking page or its chat has just seen or read something. */
export const REPLIES_CHANGED = 'skycar-replies-changed';
/** A technician has answered: the open page should fetch it now. */
export const REPLY_ARRIVED = 'skycar-reply-arrived';
/** The customer tapped the note while already on that booking. */
export const REPLY_OPENED = 'skycar-reply-opened';
/** Whether a request sent from this phone without an account waits for the customer. Its detail is true or false. */
export const MY_TURN = 'skycar-my-turn';
export const repliesChanged = () => { window.dispatchEvent(new Event(REPLIES_CHANGED)); };

const STORE = 'skycar-replies', KEEP = 200;
// For a browser that keeps nothing: once per page is the best it can do.
const here = new Map<string, 0 | 1>();
/** 0: the sound has played. 1: the customer has also opened or closed the note. Only reply numbers are kept. */
function remembered(): Map<string, 0 | 1> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    if (Array.isArray(saved)) for (const [id, state] of saved) if (typeof id === 'string' && !(here.get(id) === 1)) here.set(id, state === 1 ? 1 : 0);
  } catch { /* nothing kept */ }
  return here;
}
function remember(ids: string[], state: 0 | 1): string[] {
  const all = remembered(), fresh = ids.filter(id => !all.has(id));
  const changed = ids.filter(id => (all.get(id) ?? -1) < state);
  if (!changed.length) return fresh;
  for (const id of changed) { all.delete(id); all.set(id, state); }
  try { localStorage.setItem(STORE, JSON.stringify([...all].slice(-KEEP))); } catch { /* remembered for this page */ }
  return fresh;
}
export const replyDone = (ids: string[]) => { remember(ids, 1); };
export const isDone = (id: string) => remembered().get(id) === 1;

/** Plays the reply sound for answers this phone hasn't told about yet: once, however many there are. True if there were any. */
export function announce(ids: string[]): boolean {
  if (!remember(ids, 0).length) return false;
  // Without a tap on this page the browser keeps it silent. It must not play late either, so it is skipped.
  if (soundOn()) void soundAllowedNow().then(allowed => { if (allowed) void playSound('reply'); });
  return true;
}

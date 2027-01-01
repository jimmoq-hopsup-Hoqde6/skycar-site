"use client";

// The goal lists (docs/GOALS.md): each goal unlocks a badge, and the locked ones show what comes next.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AppIcon, type AppIconName } from '@/components/app-icon';
import { goalList, readGoalFacts } from '@/domain/goals/goals.mjs';
import { readGift } from '@/domain/goals/pack.mjs';
import { api, JourneyApiError } from '@/features/care/journey/types';
import { GarageFrame } from '@/features/garage/garage-frame';
import { TechnicianNav } from '@/features/technician/nav';
import { Reward, RewardCard, waiting } from './reward';
import '@/features/technician/inbox.css';
import './goals.css';

type Side = 'customer' | 'technician';
type List = ReturnType<typeof goalList>;
type Goal = List['goals'][number];
const SIDES = {
  customer: { api: '/api/v1/garage/goals', page: '/garage/goals' },
  technician: { api: '/api/v1/technician/goals', page: '/technician/goals' },
} as const;

async function load(side: Side, signal?: AbortSignal) {
  const { account, data } = await api(SIDES[side].api, { signal });
  if (!account) throw new Error('Your account could not be verified. Please try again.');
  return { account, list: goalList(side, readGoalFacts(side, data)), pack: data.pack ? readGift(data.pack) : null };
}

// Which badges this device has shown on the goals page. Without storage they only stay marked as new.
const seenKey = (side: Side, account: string) => `skycar-goals-seen:${side}:${account}`;
function readSeen(side: Side, account: string): string[] {
  try { const saved = JSON.parse(localStorage.getItem(seenKey(side, account)) ?? '[]'); return Array.isArray(saved) ? saved : []; } catch { return []; }
}
function saveSeen(side: Side, account: string, list: List) {
  try { localStorage.setItem(seenKey(side, account), JSON.stringify(list.goals.filter(goal => goal.unlocked).map(goal => goal.id))); } catch { /* the list still shows */ }
}

function Badge({ goal }: { goal: Goal }) {
  return <span className="goal-badge" data-metal={goal.metal} data-locked={!goal.unlocked || undefined} aria-hidden="true"><AppIcon name={goal.icon as AppIconName}/>{!goal.unlocked && <span className="goal-lock"><AppIcon name="lock"/></span>}</span>;
}
function Progress({ done, target, label }: { done: number; target: number; label: string }) {
  return <progress className="goal-progress" value={done} max={target} aria-label={label}/>;
}

function Goals({ side }: { side: Side }) {
  const [list, setList] = useState<List | null>(null);
  const [pack, setPack] = useState<Awaited<ReturnType<typeof load>>['pack']>(null);
  const [account, setAccount] = useState('');
  const [fresh, setFresh] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const { account, list: next, pack: earned } = await load(side, signal);
      if (signal?.aborted) return;
      const seen = readSeen(side, account);
      setPack(earned); setAccount(account);
      setFresh(next.goals.filter(goal => goal.unlocked && !seen.includes(goal.id)).map(goal => goal.id));
      setList(next); setError(''); setRefused(0); saveSeen(side, account, next);
    } catch (caught) {
      if (signal?.aborted) return;
      setList(null); setError(caught instanceof Error ? caught.message : 'Your goals could not be loaded.');
      setRefused(caught instanceof JourneyApiError && [401, 403].includes(caught.status) ? caught.status : 0);
    }
  }, [side]);
  useEffect(() => { const controller = new AbortController(); queueMicrotask(() => void refresh(controller.signal)); return () => controller.abort(); }, [refresh]);

  const next = list?.next;
  return <div className="goals">
    <header><h1>Your goals</h1><p>Every goal you reach unlocks a badge.</p></header>
    {error && <section className="goals-error" role="alert"><p>{refused === 403 ? `Sign in with your ${side} account to see these goals.` : error}</p>
      {refused ? <Link className="goals-button" href={`/auth/sign-in?next=${encodeURIComponent(SIDES[side].page)}`}>Sign in</Link> : <button type="button" className="goals-button" onClick={() => void refresh()}>Try again</button>}</section>}
    {!list && !error && <p role="status">Loading your goals…</p>}
    {list && <>
      {pack && (side === 'customer' ? <RewardCard side={side} pack={pack}/> : <Reward side={side} pack={pack} account={account} onSaved={() => refresh()}/>)}
      <p className="goals-count"><strong>{list.unlocked} of {list.goals.length}</strong> badges unlocked</p>
      {next ? <section className="goals-next" aria-labelledby="goals-next">
        <Badge goal={next}/><div><p>Up next</p><h2 id="goals-next">{next.goal}</h2><p>Unlocks “{next.badge}”{next.target > 1 && <> · <span className="goals-number">{next.done} of {next.target}</span></>}</p></div>
        {next.target > 1 && <Progress done={next.done} target={next.target} label={next.goal}/>}
        {next.note && <p className="goals-note">{next.note}</p>}
        {next.next && <Link className="goals-button" href={next.next.href}>{next.next.label}</Link>}
      </section> : <section className="goals-next"><div><h2>Every badge is yours</h2><p>You’ve finished the whole list. Thank you for being part of Skycar.</p></div></section>}
      <ul className="goals-list">{list.goals.map(goal => <li key={goal.id} data-locked={!goal.unlocked || undefined}>
        <Badge goal={goal}/><h2>{goal.badge}</h2><p>{goal.goal}</p>
        <p className="goals-state">{goal.unlocked ? fresh.includes(goal.id) ? <strong>New badge</strong> : 'Unlocked' : goal.target > 1 ? `${goal.done} of ${goal.target}` : 'Locked'}</p>
      </li>)}</ul>
    </>}
  </div>;
}

export function CustomerGoals() { return <GarageFrame trail="Your goals"><Goals side="customer"/></GarageFrame>; }
export function TechnicianGoals() { return <main className="technician-shell"><TechnicianNav/><Goals side="technician"/></main>; }

/** One line on My Jobs and on the technician's Profile page. Silent when it can't load: the jobs matter more. */
export function GoalsCard({ side, account }: { side: Side; account?: string }) {
  const [state, setState] = useState<{ list: List; pack: Awaited<ReturnType<typeof load>>['pack']; fresh?: Goal } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void load(side, controller.signal).then(result => {
      if (controller.signal.aborted || (account && result.account !== account)) return;
      const seen = readSeen(side, result.account);
      setState({ list: result.list, pack: result.pack, fresh: result.list.goals.findLast(goal => goal.unlocked && !seen.includes(goal.id)) });
    }).catch(() => { /* the page works without it */ });
    return () => controller.abort();
  }, [side, account]);
  if (!state) return null;
  const { list, pack, fresh } = state, shown = fresh ?? list.next ?? list.goals[list.goals.length - 1];
  // A reward waiting for its address or nearly unlocked comes first, then a new badge, then the way to the reward.
  if (pack && (waiting(pack) || (pack.earned ? waiting(pack.friends_gift) : pack.close || waiting(pack.friends_gift) || !fresh))) return <RewardCard side={side} pack={pack}/>;
  return <Link className="goals-card" href={SIDES[side].page}>
    <Badge goal={shown}/>
    <span><strong>{fresh ? `New badge: ${fresh.badge}` : 'Your goals'}</strong><small>{list.unlocked} of {list.goals.length} unlocked{!fresh && list.next && ` · Next: ${list.next.goal}`}</small></span>
    <AppIcon name="arrow"/>
  </Link>;
}

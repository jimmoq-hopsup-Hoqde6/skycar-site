"use client";

// The technician's level (docs/TECHNICIAN_LEVELS.md): where they are, what is left, and what each level brings.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AppIcon } from '@/components/app-icon';
import { barFill, LEVEL_NAMES, levelPerks, needWords, readOwnLevel, stillNeeded, STOPS, type OwnLevel } from '@/domain/technician/levels.mjs';
import { api, JourneyApiError } from '@/features/care/journey/types';
import { TechnicianNav } from './nav';
import './inbox.css';
import './level.css';

const ICONS = ['check', 'polish', 'shield'] as const;

async function load(signal: AbortSignal) {
  const { account, data } = await api('/api/v1/technician/level', { signal });
  return { account, own: readOwnLevel(data) };
}

function Medal({ level, reached = true }: { level: number; reached?: boolean }) {
  return <span className="level-medal" data-level={level} data-ahead={!reached || undefined} aria-hidden="true"><AppIcon name={ICONS[level - 1]}/></span>;
}
function Bar({ own }: { own: OwnLevel }) {
  return <span className="level-bar" aria-hidden="true"><i style={{ width: `${barFill(own)}%` }}/>{STOPS.map((stop, index) => <b key={stop} style={{ left: `${stop}%` }} data-reached={own.level > index || undefined}/>)}</span>;
}
const nextLine = (own: OwnLevel) => own.level === 3 ? 'You’ve reached the highest level.' : `${LEVEL_NAMES[own.level]} next: ${stillNeeded(own).join(', ')}.`;

export function TechnicianLevel() {
  const [own, setOwn] = useState<OwnLevel | null>(null);
  const [problem, setProblem] = useState<{ status: number; message: string } | null>(null);
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => { setProblem(null); setTurn(value => value + 1); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(result => { if (!controller.signal.aborted) setOwn(result.own); }).catch(caught => {
      if (!controller.signal.aborted) setProblem({ status: caught instanceof JourneyApiError ? caught.status : 0, message: caught instanceof Error ? caught.message : 'Your level could not be loaded.' });
    });
    return () => controller.abort();
  }, [turn]);
  const perks = own && levelPerks(own.perks), left = own ? stillNeeded(own) : [];
  return <main className="technician-shell">
    <TechnicianNav/>
    <header><h1>Your level</h1><p>Good work moves you up.</p></header>
    {problem && <section className="technician-error" role="alert"><p>{problem.message}</p>
      {[401, 403].includes(problem.status) ? <Link href="/auth/sign-in?next=%2Ftechnician%2Flevel">Sign in as a technician</Link> : problem.status === 404 ? <Link href="/technician/jobs">Return to your inbox</Link> : <button type="button" onClick={again}>Try again</button>}</section>}
    {!own && !problem && <p role="status">Loading your level…</p>}
    {own && perks && <>
      <section className="level-now" aria-labelledby="level-now">
        <Medal level={own.level}/>
        <h2 id="level-now">{LEVEL_NAMES[own.level - 1]}</h2>
        <Bar own={own}/>
        {left.length > 0 ? <><p>To become a {LEVEL_NAMES[own.level]}, you need</p><ul>{left.map(item => <li key={item}>{item}</li>)}</ul></> : <p>You’ve reached the highest level. Thank you for your great work.</p>}
      </section>
      <ol className="level-list">{LEVEL_NAMES.map((name, index) => <li key={name} data-now={own.level === index + 1 || undefined}>
        <Medal level={index + 1} reached={own.level > index}/>
        <div><h2>{name}{own.level === index + 1 && <span>You’re here</span>}</h2>
          <p>{index === 0 ? 'Every technician Skycar has approved.' : `${needWords(own.needs[index - 1])}.`}</p>
          <ul>{perks[index].map(perk => <li key={perk}><AppIcon name="check"/>{perk}</li>)}</ul></div>
      </li>)}</ol>
      <section className="technician-panel"><h2>Good to know</h2>
        <p>Saying no to a job never lowers your level, and it doesn’t start again every few months. It can only go down if your average drops, or if a finished job is refunded or has an open problem.</p>
        <p>Levels can’t be bought. Please don’t ask customers for a certain number of stars.</p></section>
    </>}
  </main>;
}

/** One line on the Profile page. Silent while levels are switched off or can't load: the jobs matter more. */
export function LevelCard({ account }: { account: string }) {
  const [own, setOwn] = useState<OwnLevel | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(result => { if (!controller.signal.aborted && result.account === account) setOwn(result.own); }).catch(() => { /* the inbox works without it */ });
    return () => controller.abort();
  }, [account]);
  return own && <Link className="level-card" href="/technician/level">
    <Medal level={own.level}/>
    <span><strong>{LEVEL_NAMES[own.level - 1]}</strong><Bar own={own}/><small>{nextLine(own)}</small></span>
    <AppIcon name="arrow"/>
  </Link>;
}

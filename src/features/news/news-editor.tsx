"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SkycarHome } from '@/components/skycar-logo';
import { areaNames, checkPost, NEWS_AREAS, NEWS_KINDS, NEWS_LIMITS, NEWS_TRADES, readPosts } from '@/domain/news/technician-news.mjs';
import { ApplicationApiError, applicationApi } from '@/features/technician/application-api';
import { NewsPost, newsDay, type Post } from './news-post';
import '@/features/technician/inbox.css';

type Draft = { id: string; editing: string | null; kind: string; audience: string; areas: Post['areas']; title: string; body: string; link: string; ends_on: string };
const PATH = '/api/v1/operations/technician-news';
const empty = (): Draft => ({ id: crypto.randomUUID(), editing: null, kind: '', audience: '', areas: [], title: '', body: '', link: '', ends_on: '' });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(new Date());
const audienceName = (audience: Post['audience']) => audience === 'all' ? 'Everyone' : NEWS_TRADES[audience];
const HINTS: Record<string, string> = {
  discount: 'Pass on the whole discount. Say how technicians get it, such as a code or a name to give in the shop.',
  spotlight: 'Ask the technician before you name them. Only mention a prize once it’s decided.',
  milestone: 'Ask the technician before you name them. Only mention a prize once it’s decided.',
};

/** Staff write news for technicians, see it as they will, publish it, change it and take it down. */
export function NewsEditor() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState('');
  const form = useRef<HTMLFormElement>(null), message = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setPosts(readPosts((await applicationApi(PATH) as { posts?: unknown } | null)?.posts)); setSignIn(false); return true; }
    catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The news could not be loaded.');
      if (caught instanceof ApplicationApiError && [401, 403].includes(caught.status)) { setSignIn(true); setPosts(null); }
      return false;
    }
  }, []);
  useEffect(() => { queueMicrotask(() => { setDraft(empty()); void load(); }); }, [load]);

  const change = (part: Partial<Draft>) => { setDraft(old => old && { ...old, ...part }); setErrors(old => Object.fromEntries(Object.entries(old).filter(([name]) => !(name in part)))); };
  const say = (words: string) => { setNotice(words); requestAnimationFrame(() => message.current?.scrollIntoView({ block: 'center' })); };
  const restart = () => { setDraft(empty()); setErrors({}); };
  const input = (from: Draft) => ({ kind: from.kind, audience: from.audience, areas: from.areas, title: from.title, body: from.body, link: from.link.trim() || null, ends_on: from.ends_on || null });

  async function send(body: object, done: string) {
    if (busy) return false;
    setBusy(true); setError(''); setNotice('');
    try { await applicationApi(PATH, body); }
    catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Please try again.');
      if (caught instanceof ApplicationApiError) { setErrors(caught.fieldErrors); setSignIn([401, 403].includes(caught.status)); }
      setBusy(false); requestAnimationFrame(() => message.current?.scrollIntoView({ block: 'center' }));
      return false;
    }
    await load(); setBusy(false); say(done);
    return true;
  }
  async function publish(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const { errors: wrong } = checkPost(input(draft));
    setErrors(wrong);
    const first = Object.keys(wrong)[0];
    if (first) { form.current?.querySelector<HTMLElement>(`[name=${first}]`)?.focus(); return; }
    // The id stays the same until it is saved, so trying again never publishes it twice.
    if (await send({ action: 'save', id: draft.id, ...input(draft) }, draft.editing ? 'Your changes are saved.' : 'Published. Technicians can read it now.')) restart();
  }
  async function remove(post: Post) {
    if (await send({ action: 'remove', id: post.id }, `“${post.title}” is taken down.`)) { setRemoving(''); if (draft?.id === post.id) restart(); }
  }
  function edit(post: Post) {
    setDraft({ id: post.id, editing: post.title, kind: post.kind, audience: post.audience, areas: post.areas, title: post.title, body: post.body, link: post.link ?? '', ends_on: post.ends_on ?? '' });
    setErrors({}); setNotice(''); setError(''); form.current?.scrollIntoView();
  }

  const wrong = (name: string) => errors[name] ? <span className="news-wrong" id={`news-${name}-wrong`}>{errors[name]}</span> : null;
  const field = (name: string) => ({ name, 'aria-invalid': !!errors[name], 'aria-describedby': errors[name] ? `news-${name}-wrong` : undefined });
  const ready = draft && checkPost(input(draft)).post;
  const existing = draft?.editing ? posts?.find(post => post.id === draft.id) : undefined;

  return <main className="technician-shell">
    <nav className="technician-nav technician-menu" aria-label="Operations navigation"><SkycarHome href="/operations/dashboard"/><Link href="/operations/dashboard">Dashboard</Link><Link href="/operations/care">Requests</Link><Link href="/operations/technicians">Technicians</Link><Link href="/operations/news" aria-current="page">News</Link><Link href="/auth/sign-out">Sign out</Link></nav>
    <header><p className="technician-eyebrow">PRIVATE OPERATIONS</p><h1>Technician news</h1><p>Only Skycar technicians can read what you publish here. Customers never see it.</p></header>
    <div ref={message}>
      {error && <section className="technician-error" role="alert"><p>{error}</p>{signIn ? <Link href="/auth/sign-in?next=%2Foperations%2Fnews">Sign in with a Skycar staff account</Link> : !posts && <button type="button" onClick={() => { setError(''); void load(); }}>Try again</button>}</section>}
      {notice && <section className="technician-panel" role="status"><p>{notice}</p></section>}
    </div>
    {!posts && !error && <p role="status">Loading the news…</p>}
    {posts && draft && <>
      <form ref={form} className="technician-panel news-form" noValidate onSubmit={publish}>
        <h2>{draft.editing ? `Change “${draft.editing}”` : 'Write news'}</h2>
        <fieldset disabled={busy}>
          <fieldset className="news-choices" aria-describedby={errors.audience && 'news-audience-wrong'}><legend>Who is it for?</legend><div>
            {(['all', 'repair', 'cleaning'] as const).map(id => <label key={id}><input type="radio" name="audience" value={id} checked={draft.audience === id} onChange={() => change({ audience: id })}/><span>{audienceName(id)}</span></label>)}
          </div>{wrong('audience')}</fieldset>
          <fieldset className="news-choices"><legend>Where?</legend><div>
            <label><input type="checkbox" checked={!draft.areas.length} onChange={() => change({ areas: [] })}/><span>Everywhere</span></label>
            {(Object.entries(NEWS_AREAS) as [Post['areas'][number], string][]).map(([id, name]) => <label key={id}><input type="checkbox" name="areas" checked={draft.areas.includes(id)} onChange={event => change({ areas: event.target.checked ? [...draft.areas, id] : draft.areas.filter(item => item !== id) })}/><span>{name}</span></label>)}
          </div><p className="technician-note">Choose one or more. Only technicians who work there see it.</p>{wrong('areas')}</fieldset>
          <fieldset className="news-choices" aria-describedby={errors.kind && 'news-kind-wrong'}><legend>What is it?</legend><div>
            {Object.entries(NEWS_KINDS).map(([id, name]) => <label key={id}><input type="radio" name="kind" value={id} checked={draft.kind === id} onChange={() => change({ kind: id })}/><span>{name}</span></label>)}
          </div>{wrong('kind')}{HINTS[draft.kind] && <p className="technician-note">{HINTS[draft.kind]}</p>}</fieldset>
          <label>Heading<input {...field('title')} value={draft.title} maxLength={NEWS_LIMITS.title} onChange={event => change({ title: event.target.value })}/>{wrong('title')}</label>
          <label>Your news<textarea {...field('body')} rows={6} value={draft.body} maxLength={NEWS_LIMITS.body} onChange={event => change({ body: event.target.value })}/>{wrong('body')}</label>
          <label>Web address, if there is one<input {...field('link')} inputMode="url" autoCapitalize="none" autoCorrect="off" value={draft.link} maxLength={NEWS_LIMITS.link} onChange={event => change({ link: event.target.value })}/>{wrong('link')}</label>
          <label>Last day to show it, if it ends<input {...field('ends_on')} type="date" min={today()} value={draft.ends_on} onChange={event => change({ ends_on: event.target.value })}/>{wrong('ends_on')}</label>
          {ready && <section aria-label="Preview" className="news-preview"><p className="technician-eyebrow">HOW TECHNICIANS WILL SEE IT</p><NewsPost post={{ ...ready, published_at: existing?.published_at ?? new Date().toISOString() }}/></section>}
          <div className="news-actions"><button type="submit">{busy ? 'Saving…' : draft.editing ? 'Save changes' : 'Publish'}</button>{draft.editing && <button type="button" className="news-quiet" onClick={restart}>Don’t change it</button>}</div>
        </fieldset>
      </form>
      <section className="technician-panel" aria-labelledby="news-published"><h2 id="news-published">Published</h2>
        {posts.length ? <ul className="news-published">{posts.map(post => <li key={post.id}>
          <strong>{post.title}</strong>
          <p className="technician-note">{NEWS_KINDS[post.kind]} · {audienceName(post.audience)} · {areaNames(post.areas)} · {newsDay(post.published_at)}{post.ends_on && (post.ends_on < today() ? ' · Ended, technicians no longer see it' : ` · Until ${newsDay(post.ends_on)}`)}</p>
          {removing === post.id
            ? <div className="news-actions"><p>Technicians will no longer see this. You can’t bring it back.</p><button type="button" disabled={busy} onClick={() => void remove(post)}>Yes, take it down</button><button type="button" disabled={busy} onClick={() => setRemoving('')}>Keep it</button></div>
            : <div className="news-actions"><button type="button" disabled={busy} aria-label={`Change: ${post.title}`} onClick={() => edit(post)}>Change</button><button type="button" disabled={busy} aria-label={`Take down: ${post.title}`} onClick={() => setRemoving(post.id)}>Take down</button></div>}
        </li>)}</ul> : <p>Nothing yet. Your first news will show here.</p>}
      </section>
    </>}
  </main>;
}

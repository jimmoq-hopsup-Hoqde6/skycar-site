"use client";
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, JourneyApiError } from '@/features/care/journey/types';
import { isNew, NEWS_TRADES, newsFor, readTechnicianNews, startingFilter } from '@/domain/news/technician-news.mjs';
import { TechnicianNav } from '@/features/technician/nav';
import { NewsPost } from './news-post';
import '@/features/technician/inbox.css';

type News = ReturnType<typeof readTechnicianNews>;
type Filter = 'all' | keyof typeof NEWS_TRADES;
const PATH = '/api/v1/technician/news';

// Which news this phone has shown already. Kept on the phone only; without storage, nothing is marked wrongly for long.
const seenKey = (account: string) => `skycar-news-seen:${account}`;
const readSeen = (account: string) => { try { return localStorage.getItem(seenKey(account)); } catch { return null; } };
const saveSeen = (account: string, at: string) => { try { localStorage.setItem(seenKey(account), at); } catch { /* the news still shows */ } };

export function TechnicianNews() {
  const [news, setNews] = useState<News | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState(false);
  const load = useCallback(async () => {
    try {
      const { account, data } = await api(PATH), next = readTechnicianNews(data);
      if (!account) throw new Error('Your technician account could not be verified.');
      setSeen(readSeen(account)); setFilter(startingFilter(next.services)); setNews(next); setError(''); setSignIn(false);
      if (next.posts.length) saveSeen(account, next.posts[0].published_at);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The news could not be loaded.');
      setSignIn(caught instanceof JourneyApiError && [401, 403].includes(caught.status));
    }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  const shown = news ? newsFor(news.posts, filter) : [];
  return <main className="technician-shell">
    <TechnicianNav current="/technician/news" />
    <header><p className="technician-eyebrow">FOR SKYCAR TECHNICIANS</p><h1>News</h1><p>Updates, new products, discounts and good work from the Skycar team.</p></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{signIn ? <Link href="/auth/sign-in?next=%2Ftechnician%2Fnews">Sign in as a technician</Link> : <button type="button" onClick={() => void load()}>Try again</button>}</section>}
    {!news && !error && <p role="status">Loading the news…</p>}
    {news && <>
      <div className="news-filters" role="group" aria-label="Show news about">
        {([['all', 'All'], ...Object.entries(NEWS_TRADES)] as [Filter, string][]).map(([id, name]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{name}</button>)}
      </div>
      {shown.length ? <ul className="news-list">{shown.map(post => <li key={post.id}><NewsPost post={post} fresh={isNew(post, seen)} /></li>)}</ul>
        : <section className="technician-panel"><h2>No news yet</h2><p>{news.posts.length ? 'There’s nothing for this trade at the moment. Choose All to see the rest.' : 'When Skycar has something to share, you’ll find it here.'}</p></section>}
    </>}
  </main>;
}

/** On the Profile page: the newest news for this technician's trade that they haven't seen. Silent when it can't load. */
export function NewsNotice({ account }: { account: string }) {
  const [fresh, setFresh] = useState<News['posts']>([]);
  useEffect(() => {
    const controller = new AbortController();
    void api(PATH, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted || result.account !== account) return;
      const { services, posts } = readTechnicianNews(result.data), seen = readSeen(account);
      setFresh(newsFor(posts, startingFilter(services)).filter(post => isNew(post, seen)));
    }).catch(() => { /* the inbox works without it */ });
    return () => controller.abort();
  }, [account]);
  if (!fresh.length) return null;
  return <section className="technician-panel" aria-labelledby="news-notice"><p className="technician-eyebrow">NEWS FROM SKYCAR</p><h2 id="news-notice">{fresh[0].title}</h2>
    <Link href="/technician/news">{fresh.length === 1 ? 'Read it' : `Read this and ${fresh.length - 1} more`}</Link></section>;
}

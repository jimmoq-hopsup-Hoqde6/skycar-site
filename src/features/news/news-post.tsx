import { areaNames, NEWS_KINDS, NEWS_TRADES, type readPosts } from '@/domain/news/technician-news.mjs';
import './news.css';

export type Post = ReturnType<typeof readPosts>[number];

const dayFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Adelaide' });
/** "31 December 2026", for a moment or for a calendar day such as 2026-12-31. */
export const newsDay = (value: string) => dayFormat.format(new Date(value.length === 10 ? `${value}T12:00:00+10:00` : value));

/** One piece of news, the same for technicians and in the staff preview. */
export function NewsPost({ post, fresh = false }: { post: Omit<Post, 'id'>; fresh?: boolean }) {
  return <article className="news-post">
    <p className="news-labels"><span className={`news-kind news-kind-${post.kind}`}>{NEWS_KINDS[post.kind]}</span>{fresh && <span className="news-kind news-new">New</span>}</p>
    <h2>{post.title}</h2>
    <p className="news-body">{post.body}</p>
    {post.link && <a className="news-link" href={post.link} target="_blank" rel="noopener noreferrer">Open {new URL(post.link).hostname.replace(/^www\./, '')}</a>}
    <p className="technician-note">{newsDay(post.published_at)} · For {post.audience === 'all' ? 'everyone' : NEWS_TRADES[post.audience].toLowerCase()}{post.areas.length > 0 && ` in ${areaNames(post.areas)}`}{post.ends_on && ` · Until ${newsDay(post.ends_on)}`}</p>
  </article>;
}

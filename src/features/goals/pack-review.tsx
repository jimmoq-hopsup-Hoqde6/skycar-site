"use client";
import { useCallback, useEffect, useState } from 'react';
import { addressLines, readPacks } from '@/domain/goals/pack.mjs';
import { applicationApi } from '@/features/technician/application-api';
import { day, dollars } from '@/features/technician/membership';
import '@/features/technician/membership.css';
import './goals.css';

type Pack = ReturnType<typeof readPacks>[number];
const NAMES = ['First gift', 'Second gift'];
const giftName = (gift: number, kind: string) => kind === 'customers' ? gift === 2 ? 'Gift for five friends' : 'Reward bar' : NAMES[gift - 1] ?? `Gift ${gift}`;
const KINDS = {
  technicians: { path: '/api/v1/operations/technician-packs', id: 'packs', title: 'Gifts to post', word: 'gift',
    rule: 'A first gift at $5,000 of turnover and a second at $15,000 in total, before GST and the Skycar fee. Technicians don’t see what it is or that it follows from turnover.' },
  customers: { path: '/api/v1/operations/customer-rewards', id: 'customer-rewards', title: 'Customer rewards to post', word: 'reward',
    rule: 'One reward once a customer has 2,000 points: one for each dollar spent on finished jobs, 50 for an extra car and 250 for a referred friend. A second, different gift once five referred friends have finished a first job. Each comes once, and customers don’t see what they are. They appear here once they’ve told us where to send it.' },
} as const;

/** Staff see who has earned a reward and where to post it, and mark it as sent (docs/GOALS.md). */
export function PackReview({ kind }: { kind: keyof typeof KINDS }) {
  const { path, id, title, word, rule } = KINDS[kind];
  const [packs, setPacks] = useState<Pack[]>([]);
  const [asking, setAsking] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    try {
      const data = await applicationApi(path) as { on?: unknown; packs?: unknown } | null, list = readPacks(data?.packs);
      // Switched off, only a pack that was already asked for still matters.
      setPacks(data?.on === true ? list : list.filter(item => item.asked_at));
    } catch (caught) { setError(caught instanceof Error ? caught.message : `The ${word}s could not be loaded.`); }
  }, [path, word]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  async function sent(item: Pack) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await applicationApi(path, { person_id: item.person_id, asked_at: item.asked_at }); setNotice(`${item.name}’s ${word} is marked as sent.`); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    setAsking(''); await load(); setBusy(false);
  }
  if (!packs.length && !error) return null;
  const open = packs.filter(item => !item.sent_at), done = packs.filter(item => item.sent_at);
  return <section className="technician-panel" id={id} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{title}</h2>
    <p>{rule}</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!open.length && !error && <p>Nothing to post right now.</p>}
    <ul className="membership-list">{open.map(item => <li key={`${item.person_id}:${item.gift}`}>
      <div><strong>{item.name}</strong> · {giftName(item.gift, kind)} · {kind === 'customers' ? `${Math.floor(item.total_cents / 100).toLocaleString('en-AU')} points` : dollars(item.total_cents)}
        {item.address ? <address className="pack-address">{addressLines(item.address).map(line => <span key={line}>{line}</span>)}</address> : <p>Hasn’t given a postal address yet. Their goals page asks for it.</p>}</div>
      {item.address && <div className="membership-actions">{asking === `${item.person_id}:${item.gift}`
        ? <><button type="button" className="membership-primary" disabled={busy} onClick={() => void sent(item)}>Yes, it’s posted</button><button type="button" disabled={busy} onClick={() => setAsking('')}>Not yet</button></>
        : <button type="button" disabled={busy} onClick={() => setAsking(`${item.person_id}:${item.gift}`)} aria-label={`Mark as sent: ${item.name}${item.gift > 1 ? `, ${giftName(item.gift, kind).toLowerCase()}` : ''}`}>Mark as sent</button>}</div>}
    </li>)}</ul>
    {!!done.length && <details><summary>Sent already ({done.length})</summary><ul>{done.map(item => <li key={`${item.person_id}:${item.gift}`}>{item.name}, {giftName(item.gift, kind).toLowerCase()}, {day(item.sent_at)}</li>)}</ul></details>}
  </section>;
}

"use client";
import { useCallback, useEffect, useState } from 'react';
import { addressLines, readPacks } from '@/domain/goals/pack.mjs';
import { applicationApi } from '@/features/technician/application-api';
import { day, dollars } from '@/features/technician/membership';
import '@/features/technician/membership.css';
import './goals.css';

type Pack = ReturnType<typeof readPacks>[number];
const NAMES = ['First gift', 'Second gift'];
const giftName = (gift: number) => NAMES[gift - 1] ?? `Gift ${gift}`;
const PATH = '/api/v1/operations/technician-packs';

/** Staff see who has earned a reward and where to post it, and mark it as sent (docs/GOALS.md). */
export function PackReview() {
  const [packs, setPacks] = useState<Pack[]>([]);
  const [asking, setAsking] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    try {
      const data = await applicationApi(PATH) as { on?: unknown; packs?: unknown } | null, list = readPacks(data?.packs);
      // Switched off, only a pack that was already asked for still matters.
      setPacks(data?.on === true ? list : list.filter(item => item.asked_at));
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Gifts could not be loaded.'); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  async function sent(item: Pack) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await applicationApi(PATH, { expert_id: item.expert_id, asked_at: item.asked_at }); setNotice(`${item.business_name}’s gift is marked as sent.`); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    setAsking(''); await load(); setBusy(false);
  }
  if (!packs.length && !error) return null;
  const open = packs.filter(item => !item.sent_at), done = packs.filter(item => item.sent_at);
  return <section className="technician-panel" id="packs" aria-labelledby="packs-title">
    <h2 id="packs-title">Gifts to post</h2>
    <p>A first gift at $5,000 of turnover and a second at $15,000 in total, before GST and the Skycar fee. Technicians don’t see what it is or that it follows from turnover.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!open.length && !error && <p>Nothing to post right now.</p>}
    <ul className="membership-list">{open.map(item => <li key={`${item.expert_id}:${item.gift}`}>
      <div><strong>{item.business_name}</strong> · {giftName(item.gift)} · {dollars(item.turnover_cents)}
        {item.address ? <address className="pack-address">{addressLines(item.address).map(line => <span key={line}>{line}</span>)}</address> : <p>Hasn’t given a postal address yet. Their goals page asks for it.</p>}</div>
      {item.address && <div className="membership-actions">{asking === item.expert_id
        ? <><button type="button" className="membership-primary" disabled={busy} onClick={() => void sent(item)}>Yes, it’s posted</button><button type="button" disabled={busy} onClick={() => setAsking('')}>Not yet</button></>
        : <button type="button" disabled={busy} onClick={() => setAsking(item.expert_id)} aria-label={`Mark as sent: ${item.business_name}`}>Mark as sent</button>}</div>}
    </li>)}</ul>
    {!!done.length && <details><summary>Sent already ({done.length})</summary><ul>{done.map(item => <li key={`${item.expert_id}:${item.gift}`}>{item.business_name}, {giftName(item.gift).toLowerCase()}, {day(item.sent_at)}</li>)}</ul></details>}
  </section>;
}

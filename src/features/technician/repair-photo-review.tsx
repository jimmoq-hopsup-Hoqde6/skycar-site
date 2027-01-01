"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { REPAIR_PARTS, repairPhotoUrl } from '@/domain/care/repair-photos.mjs';
import { api, date } from '@/features/care/journey/types';
import './repair-photo-review.css';

type Waiting = { id: string; business_name: string; allowed_at: string; before: number; after: number };
type Shown = { id: string; business_name: string; picture: string; part: string };
type Queue = { waiting: Waiting[]; shown: Shown[] };
type Box = { x: number; y: number; width: number; height: number };
type Side = 'before' | 'after';
const ENDPOINT = '/api/v1/operations/repair-photos';

/** Staff cover number plates on copies of photos the customer said yes to. Nothing is public until they press "Show". */
export function RepairPhotoReview() {
  const [queue, setQueue] = useState<Queue | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const load = useCallback(async (options?: RequestInit) => {
    const { data } = await api(ENDPOINT, options);
    if (!Array.isArray(data?.waiting) || !Array.isArray(data.shown)) throw new Error('The repair photos could not be verified. Please refresh.');
    setQueue(data);
  }, []);
  const fail = (caught: unknown) => setError(caught instanceof Error ? caught.message : 'Please try again.');
  useEffect(() => { queueMicrotask(() => void load().catch(fail)); }, [load]);
  async function decide(options: RequestInit) {
    if (busy) return;
    setBusy(true); setError('');
    try { await load({ method: 'POST', ...options }); } catch (caught) { await load().catch(() => {}); fail(caught); }
    setBusy(false);
  }
  const keepPrivate = (id: string) => decide({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  if (!error && !queue?.waiting.length && !queue?.shown.length) return null;
  return <section aria-labelledby="repair-photo-review"><h2 id="repair-photo-review">Past repairs for profiles</h2>
    {error && <p className="technician-error" role="alert">{error}</p>}
    {queue?.waiting.map(item => <Cover key={item.id} item={item} busy={busy} onShow={form => decide({ body: form })} onKeepPrivate={() => keepPrivate(item.id)} onError={fail} />)}
    {!!queue?.shown.length && <details className="technician-panel"><summary>Shown now ({queue.shown.length})</summary>
      <ul className="repair-shown">{queue.shown.map(item => <li key={item.id}>
        {/* eslint-disable-next-line @next/next/no-img-element -- The customer can take it back, so no optimizer may keep a copy. */}
        <img src={repairPhotoUrl(item.picture, 'after')} alt="" loading="lazy" /><span>{item.part} · {item.business_name}</span>
        <button type="button" className="application-secondary" disabled={busy} onClick={() => void keepPrivate(item.id)}>Take down</button>
      </li>)}</ul></details>}
  </section>;
}

function Cover({ item, busy, onShow, onKeepPrivate, onError }: { item: Waiting; busy: boolean; onShow: (form: FormData) => Promise<void>; onKeepPrivate: () => Promise<void>; onError: (caught: unknown) => void }) {
  const copies = useRef<Partial<Record<Side, HTMLCanvasElement | null>>>({});
  const [ready, setReady] = useState<Record<Side, boolean>>({ before: false, after: false });
  const [checked, setChecked] = useState(false);
  // Any change to a picture means it has to be checked again.
  const changed = useCallback((side: Side, loaded: boolean) => { setReady(now => ({ ...now, [side]: loaded })); setChecked(false); }, []);
  async function show(part: string) {
    try {
      const form = new FormData(); form.set('id', item.id); form.set('part', part); form.set('checked', 'yes');
      for (const side of ['before', 'after'] as const) form.set(side, await jpeg(copies.current[side]), `${side}.jpg`);
      await onShow(form);
    } catch (caught) { onError(caught); }
  }
  return <article className="technician-panel" aria-label={`Repair by ${item.business_name}`}>
    <p className="technician-eyebrow">CUSTOMER SAID YES {date(item.allowed_at)}</p><h3>{item.business_name}</h3>
    <p>Drag over number plates, people, house numbers and street signs to cover them.</p>
    <div className="repair-cover">{(['before', 'after'] as const).map(side => <CoverPhoto key={side} journey={item.id} side={side} count={item[side]} busy={busy} canvas={node => { copies.current[side] = node; }} onChange={changed} />)}</div>
    <form onSubmit={event => { event.preventDefault(); void show(String(new FormData(event.currentTarget).get('part'))); }}>
      <label>What was repaired?<select name="part" required defaultValue="" disabled={busy}><option value="" disabled>Choose</option>{REPAIR_PARTS.map(part => <option key={part}>{part}</option>)}</select></label>
      <label className="technician-check"><input type="checkbox" required checked={checked} disabled={busy || !ready.before || !ready.after} onChange={event => setChecked(event.target.checked)} /> I looked at both photos. No number plate, person, house number or street sign can be seen.</label>
      <button type="submit" className="application-submit" disabled={busy || !ready.before || !ready.after}>Show on their profile</button>
    </form>
    <button type="button" className="application-secondary" disabled={busy} onClick={() => void onKeepPrivate()}>Don’t show this repair</button>
  </article>;
}

function jpeg(canvas: HTMLCanvasElement | null | undefined) {
  return new Promise<Blob>((resolve, reject) => {
    if (!canvas) return reject(new Error('The photos are still loading.'));
    canvas.toBlob(blob => blob && blob.size <= 900_000 ? resolve(blob) : reject(new Error('This photo could not be prepared.')), 'image/jpeg', .8);
  });
}

/** One photo drawn on a canvas with solid boxes over it. The copy is taken from the canvas, so what is under a box is gone. */
function CoverPhoto({ journey, side, count, busy, canvas, onChange }: { journey: string; side: Side; count: number; busy: boolean; canvas: (node: HTMLCanvasElement | null) => void; onChange: (side: Side, loaded: boolean) => void }) {
  const node = useRef<HTMLCanvasElement | null>(null), start = useRef<{ x: number; y: number } | null>(null);
  const [slot, setSlot] = useState(1), [image, setImage] = useState<ImageBitmap | null>(null), [boxes, setBoxes] = useState<Box[]>([]), [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); let bitmap: ImageBitmap | undefined;
    void (async () => {
      try {
        const response = await fetch(`/api/v1/care/journey/${journey}/photos/${slot}?kind=${side === 'before' ? 'arrival' : 'completion'}`, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
        if (!response.ok) throw new Error();
        bitmap = await createImageBitmap(await response.blob());
        if (controller.signal.aborted) bitmap.close(); else setImage(bitmap);
      } catch { if (!controller.signal.aborted) setFailed(true); }
    })();
    return () => { controller.abort(); bitmap?.close(); };
  }, [journey, side, slot]);
  useEffect(() => {
    const element = node.current; if (!element || !image) return;
    const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
    element.width = Math.round(image.width * scale); element.height = Math.round(image.height * scale);
    const context = element.getContext('2d'); if (!context) return;
    context.drawImage(image, 0, 0, element.width, element.height);
    context.fillStyle = '#2b2f33';
    for (const box of boxes) context.fillRect(box.x, box.y, box.width, box.height);
    onChange(side, true);
  }, [image, boxes, side, onChange]);
  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    const at = (value: number, size: number, pixels: number) => Math.min(pixels, Math.max(0, value / size * pixels));
    return { x: at(event.clientX - area.left, area.width, event.currentTarget.width), y: at(event.clientY - area.top, area.height, event.currentTarget.height) };
  };
  const box = (from: { x: number; y: number }, to: { x: number; y: number }): Box => ({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(from.x - to.x), height: Math.abs(from.y - to.y) });
  function choose(next: number) { setImage(null); setBoxes([]); setFailed(false); setSlot(next); onChange(side, false); }
  return <figure>
    <figcaption>{side === 'before' ? 'Before' : 'After'}</figcaption>
    {failed ? <p role="alert">This photo couldn’t be loaded. Refresh to try again.</p>
      : <canvas ref={element => { node.current = element; canvas(element); }} role="img" aria-label={`${side === 'before' ? 'Before' : 'After'} photo. Drag to cover part of it.`}
        onPointerDown={event => { if (busy || !image) return; event.currentTarget.setPointerCapture(event.pointerId); start.current = point(event); setBoxes(now => [...now, box(start.current!, start.current!)]); }}
        onPointerMove={event => { const from = start.current; if (!from) return; const to = point(event); setBoxes(now => [...now.slice(0, -1), box(from, to)]); }}
        onPointerUp={() => { start.current = null; setBoxes(now => now.filter(item => item.width > 3 && item.height > 3)); }}
        onPointerCancel={() => { start.current = null; setBoxes(now => now.slice(0, -1)); }} />}
    <div className="repair-cover-tools">
      {count > 1 && Array.from({ length: count }, (_, i) => <button key={i} type="button" aria-pressed={slot === i + 1} disabled={busy} onClick={() => choose(i + 1)}>Photo {i + 1}</button>)}
      <button type="button" disabled={busy || !boxes.length} onClick={() => setBoxes(now => now.slice(0, -1))}>Undo</button>
    </div>
  </figure>;
}

"use client";
/* eslint-disable @next/next/no-img-element -- Local blob previews are never sent to the image optimizer. */
import { useEffect, useRef, useState } from 'react';
import { preparePhoto } from './prepare-photo';

// One request carries every photo, so together they stay under this, however many there are.
const TOTAL_BYTES = 2_450_000;

export function PhotoPreview({file,label,onShown}: {file: File; label: string; onShown?: () => void}) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const element = image.current;
    if (element) element.src = url;
    return () => { if (element) element.removeAttribute('src'); URL.revokeObjectURL(url); };
  },[file]);
  return <img ref={image} alt={`${label} uploaded photo`} onLoad={onShown}/>;
}
/** A photo that was added. The tick appears once the customer can see the picture. */
function AddedPhoto({file,label,name,number,locked,onRemove}: {file: File; label: string; name: string; number: number; locked: boolean; onRemove: () => void}) {
  const [shown,setShown] = useState<File | null>(null);
  return <><PhotoPreview file={file} label={label} onShown={() => setShown(file)}/>
    <div><span>{name}{shown === file && <small className="damage-photo-added">✓ Added</small>}</span><button type="button" disabled={locked} aria-label={`Remove photo ${number}`} onClick={onRemove}>×</button></div></>;
}
const WORDS = {
  damage: { title: 'Show us what needs attention', help: 'Clear photos help explain the work. Include a wide view, the affected area and a close-up.', labels: ['Whole car','Affected area','Close-up'], add: 'Add damage photos' },
  other: { title: 'Show us what needs doing', help: 'Add at least one clear photo. A photo of the whole thing and a close-up help technicians give you the right price. Add more sides or spots if there are any, up to ten photos.', labels: ['The whole thing','Where the work is','Close-up'], add: 'Add photos' },
  arrival: { title: 'Show what you’ll work on before you start', help: 'Take a wide view and a close-up of the area you’ll work on, before you touch anything.', labels: ['Wide view','Area to work on','Close-up'], add: 'Add before photos' },
  completion: { title: 'Show the completed work', help: 'Include a clear view of the finished work and a close-up. These photos support the completion record.', labels: ['Wide view','Affected area','Close-up'], add: 'Add completion photos' },
  interior: { title: 'Show us the inside', help: 'Open the doors and take two or three photos, so technicians can see how much cleaning it needs.', labels: ['Front seats','Back seats','Boot'], add: 'Add photos of the inside' },
} as const;
type Props = { purpose?: keyof typeof WORDS; files: File[]; disabled: boolean; onChange: (files: File[]) => void; onProcessing: (value: boolean) => void };
/** A chosen photo that isn't added yet: still being prepared, or failed and waiting for the customer. */
type Waiting = { id: number; file: File; problem: string; retry: boolean };
const NOT_SHOWN = 'This photo can’t be shown, so it wasn’t added.';
export function DamagePhotos({purpose='damage',files,disabled,onChange,onProcessing}: Props) {
  const words = WORDS[purpose];
  const [error,setError] = useState('');
  const [processing,setProcessing] = useState(false);
  const max = purpose === 'other' ? 10 : 3;
  const input = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const [waiting,setWaiting] = useState<Waiting[]>([]);
  const lastId = useRef(0), dropped = useRef(new Map<number,() => void>());
  // The photos as chosen, so making one smaller twice doesn't lose detail twice.
  const originals = useRef(new WeakMap<File,File>());
  const latest = useRef(files);
  useEffect(() => { latest.current = files; },[files]);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // Nothing goes on while a photo is being added or has failed: the customer tries again or removes it first.
  const holding = processing || waiting.length > 0;
  useEffect(() => { onProcessing(holding); },[holding,onProcessing]);
  // The page switches this part off while it holds, but "Try again" and "Remove" must keep working then.
  const locked = disabled && !holding;
  function change(next: File[]) { latest.current = next; onChange(next); }
  function drop(id: number) { dropped.current.get(id)?.(); setWaiting(list => list.filter(item => item.id !== id)); }
  function fail(id: number, file: File, problem: string, retry = true) {
    setWaiting(list => [...list.filter(item => item.id !== id),{ id,file,problem,retry }]);
  }
  async function prepare(items: Waiting[]) {
    if (processing) return;
    setProcessing(true); onProcessing(true);
    // A photo that never finishes loading can be removed, and doesn't hold up the others.
    const gone = new Map(items.map(item => [item.id,new Promise<null>(resolve => dropped.current.set(item.id,() => resolve(null)))]));
    try {
      for (const { id,file } of items) {
        let ready: File | null;
        try { ready = await Promise.race([gone.get(id)!,preparePhoto(file,`${purpose}-${latest.current.length+1}.jpg`)]); }
        catch (caught) {
          if (!active.current) return;
          fail(id,file,caught instanceof Error && caught.message.startsWith('This photo is too large') ? caught.message : NOT_SHOWN);
          continue;
        }
        if (!active.current) return;
        if (!ready) continue;
        originals.current.set(ready,file);
        change([...latest.current,ready]); setWaiting(list => list.filter(item => item.id !== id));
      }
      if (max > 3 && latest.current.reduce((sum,file) => sum + file.size,0) > TOTAL_BYTES) {
        const share = Math.floor(TOTAL_BYTES / latest.current.length);
        for (const file of [...latest.current]) {
          if (file.size <= share) continue;
          const original = originals.current.get(file) ?? file;
          let smaller: File | null = null;
          try { smaller = await preparePhoto(original,file.name,false,share); originals.current.set(smaller,original); }
          catch { /* it comes back below as a photo to try again or remove */ }
          if (!active.current) return;
          if (!latest.current.includes(file)) continue;
          change(latest.current.flatMap(kept => kept !== file ? [kept] : smaller ? [smaller] : []));
          if (!smaller) fail(++lastId.current,original,NOT_SHOWN);
        }
      }
    } finally {
      for (const { id } of items) dropped.current.delete(id);
      if (active.current) { setProcessing(false); if (input.current) input.current.value = ''; }
    }
  }
  function add(selected: File[]) {
    if (processing || locked || !selected.length) return;
    setError('');
    if (selected.length + files.length + waiting.length > max) { setError(`Choose up to ${max === 10 ? 'ten' : 'three'} photos. Remove one to add another.`); if (input.current) input.current.value = ''; return; }
    const items = selected.map(file => {
      const usable = ['image/jpeg','image/png','image/webp'].includes(file.type) && file.size <= 15_000_000;
      return { id: ++lastId.current,file,problem: usable ? '' : 'not usable',retry: usable };
    });
    setWaiting(list => [...list,...items]);
    const usable = items.filter(item => item.retry);
    if (usable.length) void prepare(usable); else if (input.current) input.current.value = '';
  }
  function again(item: Waiting) {
    if (processing) return;
    setWaiting(list => list.map(other => other.id === item.id ? { ...other,problem: '' } : other));
    void prepare([item]);
  }
  const names = [...words.labels.map((label,index) => `${index+1}. ${label}`),...Array.from({ length: Math.max(0,max-words.labels.length) },(_,extra) => `Photo ${words.labels.length+extra+1}`)];
  const labels = [...words.labels,...names.slice(words.labels.length)];
  const failed = waiting.filter(item => item.problem);
  return <section className="damage-photos" aria-labelledby="damage-photo-title">
    <div className="damage-photo-heading"><h3 id="damage-photo-title">{words.title}</h3><span>{['completion','arrival','other'].includes(purpose)?'Required':'Optional'} · {files.length}/{max}</span></div>
    <p>{words.help}</p>
    <div className="damage-photo-grid">{labels.slice(0,Math.max(words.labels.length,files.length+waiting.length)).map((label,index) => { const pending = waiting[index-files.length]; return files[index] ? <div className="damage-photo-card" key={label}><AddedPhoto file={files[index]} label={label} name={names[index]} number={index+1} locked={locked} onRemove={() => change(files.filter((_,i) => i !== index))}/></div>
      : index >= files.length && pending ? <div className="damage-photo-card damage-photo-waiting" key={label} data-failed={pending.problem ? 'yes' : undefined}>
        <p>{!pending.problem ? 'Adding photo…' : pending.retry ? pending.problem : 'This photo wasn’t added.'}</p>
        <div>{pending.problem && pending.retry && <button type="button" disabled={processing} onClick={() => again(pending)}>Try again</button>}<button type="button" onClick={() => drop(pending.id)}>Remove</button></div></div>
      : <div className="damage-photo-card" key={label}>
      {purpose === 'other' ? <svg viewBox="0 0 160 100" role="img" aria-label={`${label} photo guide`}><rect width="160" height="100" rx="12" fill="#18191a"/><path d="M12 28V12H28M132 12H148V28M148 72V88H132M28 88H12V72" fill="none" stroke="#f2f4f5" strokeWidth="2"/><path d="M80 38v24M68 50h24" stroke="#828384" strokeWidth="2"/></svg> : purpose === 'interior' ? <svg viewBox="0 0 160 100" role="img" aria-label={`${label} photo guide`}><rect width="160" height="100" rx="12" fill="#18191a"/>{index === 2 ? <path d="M38 74V44q0-8 8-8h68q8 0 8 8v30ZM38 58h84M72 58v-8h16v8" fill="#303132" stroke="#828384" strokeWidth="2"/> : (index ? [34,64,94] : [40,88]).map(x => <path key={x} d={`M${x} 78V44q0-6 6-6h${index ? 14 : 20}q6 0 6 6v34ZM${x+5} 38v-8q0-5 5-5h${index ? 6 : 12}q5 0 5 5v8`} fill="#303132" stroke="#828384" strokeWidth="2"/>)}<path d="M12 28V12H28M132 12H148V28M148 72V88H132M28 88H12V72" fill="none" stroke="#f2f4f5" strokeWidth="2"/></svg> : <svg viewBox="0 0 160 100" role="img" aria-label={`${label} photo guide`}><defs><clipPath id={`photo-frame-${index}`}><rect x="0" y="0" width="160" height="100" rx="12"/></clipPath></defs><g clipPath={`url(#photo-frame-${index})`}><g transform={`translate(${index === 0 ? 0 : index === 1 ? -65 : -170},${index === 0 ? 0 : index === 1 ? -15 : -105}) scale(${[1,1.8,3][index]})`}><path d="M18 60L28 46L57 40L68 24H105L125 45L145 51V72H18Z" fill="#303132" stroke="#828384" strokeWidth="2"/><path d="M63 42L73 29H101L114 42Z" fill="#101112" stroke="#828384"/><circle cx="44" cy="71" r="11" fill="#0a0b0c" stroke="#828384" strokeWidth="3"/><circle cx="122" cy="71" r="11" fill="#0a0b0c" stroke="#828384" strokeWidth="3"/><path d="M83 54L93 58L85 61L99 64" fill="none" stroke="#f2f4f5" strokeWidth="2"/></g><path d="M12 28V12H28M132 12H148V28M148 72V88H132M28 88H12V72" fill="none" stroke="#f2f4f5" strokeWidth="2"/></g></svg>}
      <div><span>{names[index]}</span></div>
    </div>; })}</div>
    <label className="damage-upload"><span>{processing ? 'Preparing photos…' : '＋ Add photos or take a picture'}</span><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={locked || processing || files.length + waiting.length >= max} aria-label={words.add} onChange={event => add(Array.from(event.target.files || []))}/></label>
    <p className="care-help">JPEG, PNG or WebP. Photos are resized before upload and saved privately with your request.</p>
    {failed.length > 0 && <p className="care-entry-warning" role="alert">{failed.length === 1 ? `One photo wasn’t added. ${failed[0].retry ? 'Try it again or remove it' : 'Remove it'}` : `${failed.length} photos weren’t added. Try them again or remove them`}, then you can go on.{failed.some(item => !item.retry) && ' Use a JPEG, PNG or WebP photo under 15 MB. Export HEIC photos as JPEG first.'}</p>}
    {error && <p className="care-entry-warning" role="alert">{error}</p>}
  </section>;
}

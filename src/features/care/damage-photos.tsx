"use client";
/* eslint-disable @next/next/no-img-element -- Local blob previews are never sent to the image optimizer. */
import { useEffect, useRef, useState } from 'react';
import { preparePhoto } from './prepare-photo';

export function PhotoPreview({file,label}: {file: File; label: string}) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const element = image.current;
    if (element) element.src = url;
    return () => { if (element) element.removeAttribute('src'); URL.revokeObjectURL(url); };
  },[file]);
  return <img ref={image} alt={`${label} uploaded photo`}/>;
}
const WORDS = {
  damage: { title: 'Show us what needs attention', help: 'Clear photos help explain the work. Include a wide view, the affected area and a close-up.', labels: ['Whole car','Affected area','Close-up'], add: 'Add damage photos' },
  other: { title: 'Show us what needs doing', help: 'Add at least one clear photo. A photo of the whole thing and a close-up help technicians give you the right price.', labels: ['The whole thing','Where the work is','Close-up'], add: 'Add photos' },
  arrival: { title: 'Show what you’ll work on before you start', help: 'Take a wide view and a close-up of the area you’ll work on, before you touch anything.', labels: ['Wide view','Area to work on','Close-up'], add: 'Add before photos' },
  completion: { title: 'Show the completed work', help: 'Include a clear view of the finished work and a close-up. These photos support the completion record.', labels: ['Wide view','Affected area','Close-up'], add: 'Add completion photos' },
  interior: { title: 'Show us the inside', help: 'Open the doors and take two or three photos, so technicians can see how much cleaning it needs.', labels: ['Front seats','Back seats','Boot'], add: 'Add photos of the inside' },
} as const;
type Props = { purpose?: keyof typeof WORDS; files: File[]; disabled: boolean; onChange: (files: File[]) => void; onProcessing: (value: boolean) => void };
export function DamagePhotos({purpose='damage',files,disabled,onChange,onProcessing}: Props) {
  const words = WORDS[purpose];
  const [error,setError] = useState('');
  const [processing,setProcessing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  async function add(selected: File[]) {
    if (processing || disabled) return;
    setError('');
    if (selected.length + files.length > 3) { setError('Choose up to three photos. Remove one to add another.'); return; }
    setProcessing(true); onProcessing(true);
    try {
      const next: File[] = [];
      for (const file of selected) {
        if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 15_000_000) throw new Error('Use JPEG, PNG or WebP photos under 15 MB. Export HEIC photos as JPEG first.');
        next.push(await preparePhoto(file,`${purpose}-${files.length+next.length+1}.jpg`));
      }
      if (active.current) onChange([...files,...next]);
    } catch (caught) { if (active.current) setError(caught instanceof Error ? caught.message : 'Could not read this photo. Please try another.'); }
    finally { if (active.current) { setProcessing(false); onProcessing(false); if (input.current) input.current.value = ''; } }
  }
  return <section className="damage-photos" aria-labelledby="damage-photo-title">
    <div className="damage-photo-heading"><h3 id="damage-photo-title">{words.title}</h3><span>{['completion','arrival','other'].includes(purpose)?'Required':'Optional'} · {files.length}/3</span></div>
    <p>{words.help}</p>
    <div className="damage-photo-grid">{words.labels.map((label,index) => <div className="damage-photo-card" key={label}>
      {files[index] ? <PhotoPreview file={files[index]} label={label}/> : purpose === 'other' ? <svg viewBox="0 0 160 100" role="img" aria-label={`${label} photo guide`}><rect width="160" height="100" rx="12" fill="#18191a"/><path d="M12 28V12H28M132 12H148V28M148 72V88H132M28 88H12V72" fill="none" stroke="#f2f4f5" strokeWidth="2"/><path d="M80 38v24M68 50h24" stroke="#828384" strokeWidth="2"/></svg> : purpose === 'interior' ? <svg viewBox="0 0 160 100" role="img" aria-label={`${label} photo guide`}><rect width="160" height="100" rx="12" fill="#18191a"/>{index === 2 ? <path d="M38 74V44q0-8 8-8h68q8 0 8 8v30ZM38 58h84M72 58v-8h16v8" fill="#303132" stroke="#828384" strokeWidth="2"/> : (index ? [34,64,94] : [40,88]).map(x => <path key={x} d={`M${x} 78V44q0-6 6-6h${index ? 14 : 20}q6 0 6 6v34ZM${x+5} 38v-8q0-5 5-5h${index ? 6 : 12}q5 0 5 5v8`} fill="#303132" stroke="#828384" strokeWidth="2"/>)}<path d="M12 28V12H28M132 12H148V28M148 72V88H132M28 88H12V72" fill="none" stroke="#f2f4f5" strokeWidth="2"/></svg> : <svg viewBox="0 0 160 100" role="img" aria-label={`${label} photo guide`}><defs><clipPath id={`photo-frame-${index}`}><rect x="0" y="0" width="160" height="100" rx="12"/></clipPath></defs><g clipPath={`url(#photo-frame-${index})`}><g transform={`translate(${index === 0 ? 0 : index === 1 ? -65 : -170},${index === 0 ? 0 : index === 1 ? -15 : -105}) scale(${[1,1.8,3][index]})`}><path d="M18 60L28 46L57 40L68 24H105L125 45L145 51V72H18Z" fill="#303132" stroke="#828384" strokeWidth="2"/><path d="M63 42L73 29H101L114 42Z" fill="#101112" stroke="#828384"/><circle cx="44" cy="71" r="11" fill="#0a0b0c" stroke="#828384" strokeWidth="3"/><circle cx="122" cy="71" r="11" fill="#0a0b0c" stroke="#828384" strokeWidth="3"/><path d="M83 54L93 58L85 61L99 64" fill="none" stroke="#f2f4f5" strokeWidth="2"/></g><path d="M12 28V12H28M132 12H148V28M148 72V88H132M28 88H12V72" fill="none" stroke="#f2f4f5" strokeWidth="2"/></g></svg>}
      <div><span>{index+1}. {label}</span>{files[index] && <button type="button" disabled={disabled || processing} aria-label={`Remove photo ${index+1}`} onClick={() => onChange(files.filter((_,i) => i !== index))}>×</button>}</div>
    </div>)}</div>
    <label className="damage-upload"><span>{processing ? 'Preparing photos…' : '＋ Add photos or take a picture'}</span><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={disabled || processing || files.length === 3} aria-label={words.add} onChange={event => void add(Array.from(event.target.files || []))}/></label>
    <p className="care-help">JPEG, PNG or WebP. Photos are resized before upload and saved privately with your request.</p>
    {error && <p className="care-entry-warning" role="alert">{error}</p>}
  </section>;
}

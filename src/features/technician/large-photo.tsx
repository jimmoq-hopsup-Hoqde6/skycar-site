"use client";
/* eslint-disable @next/next/no-img-element -- The picture is a local object URL of a private photo. */
// A job photo filling the screen, so a technician can see the damage properly. Tap it to zoom in.
import { useEffect, useRef, useState } from 'react';
import type { JobPhotoCheck } from '@/domain/quoting/photo-scan';
import { Rings } from '@/features/quoting/rings';
import './large-photo.css';

export function LargePhoto({ src, label, check, onClose }: { src: string; label: string; check?: JobPhotoCheck; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), stage = useRef<HTMLDivElement>(null), close = useRef(onClose);
  // Where to look when zoomed in, as a share of the photo.
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const node = dialog.current!; node.showModal();
    // The page hides the job while it checks the sign-in. An open dialog nobody can see would block the page, so it closes.
    const page = node.closest('.technician-private');
    const hidden = new MutationObserver(() => { if (page!.hasAttribute('inert')) close.current(); });
    if (page) hidden.observe(page, { attributes: true, attributeFilter: ['inert'] });
    return () => { hidden.disconnect(); node.close(); };
  }, []);
  useEffect(() => {
    const box = stage.current!;
    if (spot) box.scrollTo(box.scrollWidth * spot.x - box.clientWidth / 2, box.scrollHeight * spot.y - box.clientHeight / 2);
  }, [spot]);
  const zoom = (at: { x: number; y: number }) => setSpot(current => current ? null : at);
  return <dialog ref={dialog} className="large-photo" aria-label={label} onClose={onClose}>
    <div className="large-photo-bar"><button type="button" onClick={() => zoom({ x: 0.5, y: 0.5 })}>{spot ? 'Zoom out' : 'Zoom in'}</button><button type="button" onClick={onClose}>Close</button></div>
    <div ref={stage} className="large-photo-stage" data-zoomed={spot ? 'yes' : undefined} onClick={event => {
      const box = event.currentTarget.querySelector('img')!.getBoundingClientRect(), share = (value: number) => Math.min(1, Math.max(0, value));
      zoom({ x: share((event.clientX - box.left) / box.width), y: share((event.clientY - box.top) / box.height) });
    }}><div className="ringed"><img src={src} alt={`${label}, large`} />{check && <Rings marks={check.marks} numbered />}</div></div>
  </dialog>;
}

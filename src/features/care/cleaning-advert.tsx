"use client";
// The invitation to regular cleaning (D-042): on the first page, in the Garage and after a finished repair. Closing it hides it on this phone for a month.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppIcon } from '@/components/app-icon';
import './cleaning-advert.css';

const KEY = 'skycar.cleaning-advert.closed', REST = 30 * 86400000;
const WORDS = {
  home: ['Always a clean car', 'Have it cleaned every 2 or 4 weeks, at your home or work. Skip or stop any time.'],
  garage: ['Keep your car clean', 'A regular clean every 2 or 4 weeks. We remind you, and you only pay for the ones you book.'],
  repaired: ['Your paint looks new. Keep it that way', 'Add a regular clean every 2 or 4 weeks, at your home or work.'],
} as const;

export function CleaningAdvert({ place, car }: { place: keyof typeof WORDS; car?: string }) {
  // Not shown until the phone has said whether it was closed, so it never flashes up again.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let closed = 0;
    try { closed = Number(localStorage.getItem(KEY)) || 0; } catch { /* storage is blocked: show it */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage can only be read after the page has loaded
    setShown(Date.now() - closed > REST);
  }, []);
  if (!shown) return null;
  const [title, text] = WORDS[place];
  return <aside className="clean-advert" aria-labelledby="clean-advert-title"><AppIcon name="care"/>
    <h2 id="clean-advert-title">{title}</h2><p>{text}</p>
    <Link className="clean-advert-go" href={`/care/plans${car ? `?car=${car}` : ''}`}>See cleaning plans <AppIcon name="arrow"/></Link>
    <button type="button" className="clean-advert-close" aria-label="Hide this for a month" onClick={() => { setShown(false); try { localStorage.setItem(KEY, String(Date.now())); } catch { /* it comes back next time */ } }}>×</button>
  </aside>;
}

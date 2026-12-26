'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { garageColour, garageYears } from '@/domain/garage/car-looks';
import { GarageCarPicture } from './car-picture';
import type { Vehicle } from './types';

const TRIES = 5;

/** A picture of the same make, model and colour. Skycar's drawing shows until it arrives, and stays when there is none. */
export function SamplePicture({ vehicle, id }: { vehicle: Vehicle; id: string }) {
  const [url, setUrl] = useState(''), [askColour, setAskColour] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let made = '', timer: ReturnType<typeof setTimeout> | undefined;
    async function load(tries: number) {
      const response = await fetch(`/api/v1/garage/vehicles/${vehicle.id}/picture`, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
      if (response.status === 202 && tries > 1) { timer = setTimeout(() => void load(tries - 1).catch(() => {}), (Number(response.headers.get('Retry-After')) || 10) * 1000); return; }
      if (response.status !== 200) return setAskColour(response.headers.get('X-Skycar-Picture') === 'colour');
      const blob = await response.blob();
      if (controller.signal.aborted || !blob.type.startsWith('image/')) return;
      made = URL.createObjectURL(blob); setAskColour(false); setUrl(made);
    }
    void load(TRIES).catch(() => { /* the drawing stays */ });
    return () => { controller.abort(); clearTimeout(timer); if (made) URL.revokeObjectURL(made); };
  }, [vehicle.id, vehicle.revision]);
  const label = [garageColour(vehicle), garageYears(vehicle), vehicle.make, vehicle.model].filter(Boolean).join(' ');
  return <div className="sample-picture">
    {url ? <Image unoptimized fill src={url} alt={`Sample picture: ${label}`} onError={() => setUrl('')}/> : <GarageCarPicture car={vehicle} id={id}/>}
    {url ? <small>Sample picture, not your own car</small> : askColour && !vehicle.archived_at ? <small>Add your car’s colour to see a matching picture</small> : null}
  </div>;
}

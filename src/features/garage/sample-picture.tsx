'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { garageColour, garageYears } from '@/domain/garage/car-looks';
import { GarageCarPicture } from './car-picture';
import { GarageScene } from './garage-scene';
import type { Vehicle } from './types';

/** A picture of the same make and model, in the car's own colour or marked as white. Skycar's drawing shows until it arrives, and stays when there is none. */
export function SamplePicture({ vehicle, id }: { vehicle: Vehicle; id: string }) {
  const [url, setUrl] = useState(''), [shownIn, setShownIn] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let made = '';
    async function load() {
      const response = await fetch(`/api/v1/garage/vehicles/${vehicle.id}/picture`, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
      if (response.status !== 200) return;
      const blob = await response.blob();
      if (controller.signal.aborted || !blob.type.startsWith('image/')) return;
      made = URL.createObjectURL(blob); setShownIn(response.headers.get('X-Skycar-Shown-In')); setUrl(made);
    }
    void load().catch(() => { /* the drawing stays */ });
    return () => { controller.abort(); if (made) URL.revokeObjectURL(made); };
  }, [vehicle.id, vehicle.revision]);
  const label = [url && shownIn || garageColour(vehicle), garageYears(vehicle), vehicle.make, vehicle.model].filter(Boolean).join(' ');
  return <GarageScene>
    {url ? <Image className="garage-sample-car" unoptimized fill src={url} alt={`Sample picture: ${label}`} onError={() => setUrl('')}/> : <GarageCarPicture car={vehicle} id={id}/>}
    {url && <small>{shownIn ? `Shown in ${shownIn}. ` : ''}Sample picture, not your own car</small>}
  </GarageScene>;
}

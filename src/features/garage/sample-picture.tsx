'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { garageColour, garageYears } from '@/domain/garage/car-looks';
import { reflection } from '@/domain/garage/reflection.mjs';
import { GarageCarPicture } from './car-picture';
import { GarageScene } from './garage-scene';
import type { Vehicle } from './types';

/** Draws the car's soft reflection from the picture that is already there, so nothing more is downloaded. Without one the car just stands on the floor. */
function reflect(image: HTMLImageElement, canvas: HTMLCanvasElement | null) {
  if (!canvas || !image.naturalWidth) return;
  const width = canvas.width = Math.min(600, image.naturalWidth), height = canvas.height = Math.round(width * image.naturalHeight / image.naturalWidth);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  context.drawImage(image, 0, 0, width, height);
  const mirrored = reflection(context.getImageData(0, 0, width, height).data, width, height);
  context.clearRect(0, 0, width, height);
  if (mirrored) context.putImageData(new ImageData(mirrored, width, height), 0, 0);
}

/** A picture of the same make and model, in the car's own colour or marked as white. Skycar's drawing shows until it arrives, and stays when there is none. */
export function SamplePicture({ vehicle, id }: { vehicle: Vehicle; id: string }) {
  const [url, setUrl] = useState(''), [shownIn, setShownIn] = useState<string | null>(null), floor = useRef<HTMLCanvasElement>(null);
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
    {url ? <><canvas className="garage-sample-car garage-reflection" ref={floor} width={0} height={0} aria-hidden="true"/><Image className="garage-sample-car" unoptimized fill src={url} alt={`Sample picture: ${label}`} onLoad={event => reflect(event.currentTarget, floor.current)} onError={() => setUrl('')}/></> : <GarageCarPicture car={vehicle} id={id}/>}
    {url && <small>{shownIn ? `Shown in ${shownIn}. ` : ''}Sample picture, not your own car</small>}
  </GarageScene>;
}

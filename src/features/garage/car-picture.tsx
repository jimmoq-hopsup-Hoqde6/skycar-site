import { garageColour, garageStyle, type GarageCar } from '@/domain/garage/car-looks';
import { VEHICLE_NAMES } from '@/domain/quoting/vehicles';
import { CarPicture } from '@/features/quoting/car-paint';

/** Skycar's drawing in the car's own style and colour, for a car without a photo. Never a guess: until both are known there is no car. */
export function GarageCarPicture({ car, id }: { car: Pick<GarageCar, 'body_style' | 'colour'>; id: string }) {
  const style = garageStyle(car), colour = garageColour(car);
  if (!style || !colour) return <p className="garage-no-picture">Add your car’s type and colour, or a photo, to see it here.</p>;
  return <svg className="garage-drawn-car" viewBox="0 0 1000 562.5" role="img" aria-label={`Drawing of ${/^[aeiou]/.test(colour) ? 'an' : 'a'} ${colour} ${VEHICLE_NAMES[style]}`}>
    <CarPicture vehicle={style} view="right" colour={colour} id={`paint-${id}`}/>
  </svg>;
}

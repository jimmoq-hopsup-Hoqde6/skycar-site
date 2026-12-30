import { garageColour, garageStyle, type GarageCar } from '@/domain/garage/car-looks';
import { VEHICLE_NAMES } from '@/domain/quoting/vehicles';
import { CarPicture } from '@/features/quoting/car-paint';
import { parkedAt, SCENE } from './garage-scene';

/** Skycar's drawing in the car's own style and colour, parked in the Skycar garage, for a car without a photo. Never a guess: until both are known the garage is empty. */
export function GarageCarPicture({ car, id }: { car: Pick<GarageCar, 'body_style' | 'colour'>; id: string }) {
  const style = garageStyle(car), colour = garageColour(car);
  if (!style || !colour) return <p className="garage-no-picture">Add your car’s type and colour, or a photo, to see it here.</p>;
  const { floor, transform } = parkedAt(style);
  return <svg className="garage-drawn-car" viewBox={`0 0 ${SCENE.width} ${SCENE.height}`} role="img" aria-label={`Drawing of ${/^[aeiou]/.test(colour) ? 'an' : 'a'} ${colour} ${VEHICLE_NAMES[style]}`}>
    <defs>
      {/* Read upside down: strongest where the wheels stand, gone a little further down the shiny floor. */}
      <linearGradient id={`shine-${id}`} x1="0" x2="0" y1={floor} y2={floor - 90} gradientUnits="userSpaceOnUse"><stop stopColor="#fff" stopOpacity=".26"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
      <mask id={`floor-${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="562.5"><rect width="1000" height={floor} fill={`url(#shine-${id})`}/></mask>
    </defs>
    <g transform={transform}>
      <g transform={`translate(0 ${2 * floor}) scale(1 -1)`} aria-hidden="true"><g mask={`url(#floor-${id})`}><use href={`#car-${id}`}/></g></g>
      <g id={`car-${id}`}><CarPicture vehicle={style} view="right" colour={colour} id={`paint-${id}`} cutOut/></g>
    </g>
  </svg>;
}

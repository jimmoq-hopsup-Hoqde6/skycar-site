import { garageColour, garageStyle, type GarageCar } from '@/domain/garage/car-looks';
import { VEHICLE_NAMES } from '@/domain/quoting/vehicles';
import { CarPicture } from '@/features/quoting/car-paint';

/** Skycar's drawing in the car's own style and colour, for a car without a photo. A sedan stands in when the style isn't known. */
export function GarageCarPicture({ car, id }: { car: Pick<GarageCar, 'body_style' | 'colour'>; id: string }) {
  const style = garageStyle(car), colour = garageColour(car);
  return <svg className="garage-drawn-car" viewBox="0 0 1000 562.5" role="img" aria-label={style ? `Drawing of a ${colour ? `${colour} ` : ''}${VEHICLE_NAMES[style]}` : 'Drawing of a car'}>
    <CarPicture vehicle={style ?? 'sedan'} view="right" colour={colour} id={`paint-${id}`}/>
  </svg>;
}

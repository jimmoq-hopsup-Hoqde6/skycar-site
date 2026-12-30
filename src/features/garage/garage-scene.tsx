import type { ReactNode } from 'react';
import type { Vehicle } from '@/domain/quoting/vehicles';

/** The Skycar garage behind a car: public/images/garage-scene.webp, made by scripts/garage/render-garage.py. Never behind the customer's own photo. */
export const SCENE = { width: 1500, height: 1000 };
/** Where the wheels of a car seen from the side touch the floor. */
const FLOOR = 830;
// Each cut-out car in its 1280 x 720 picture: left, right and floor, printed by scripts/garage/cut-out-cars.py. The last number is its width in the scene.
const CARS: Record<Vehicle, readonly [number, number, number, number]> = {
  suv: [41, 1238, 582, 1230], sedan: [84, 1195, 532, 1230], hatch: [81, 1201, 613, 1050], ute: [41, 1239, 583, 1260], van: [32, 1232, 646, 1120],
};

/** Puts a car drawn in CarPicture's 1000 x 562.5 frame on the garage floor. `floor` is the height the wheels stand at in that frame. */
export function parkedAt(vehicle: Vehicle) {
  const [left, right, floor, width] = CARS[vehicle], frame = 1000 / 1280, scale = width / ((right - left) * frame);
  return { floor: floor * frame, transform: `translate(${(SCENE.width / 2 - (left + right) / 2 * frame * scale).toFixed(1)} ${(FLOOR - floor * frame * scale).toFixed(1)}) scale(${scale.toFixed(4)})` };
}

export const GarageScene = ({ children }: { children: ReactNode }) => <div className="garage-scene">{children}</div>;

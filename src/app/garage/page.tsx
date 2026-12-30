import { Garage } from '@/features/garage/garage';
import { carScanMode } from '@/server/vehicle/identify-http';
export const metadata = { title: 'Your Garage | Skycar' };
export const dynamic = 'force-dynamic';
export default function GaragePage() { return <Garage plateLookup={carScanMode()} />; }

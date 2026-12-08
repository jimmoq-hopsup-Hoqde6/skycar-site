import { ImageResponse } from 'next/og';
import { BrandMark } from './brand-mark';

export const contentType = 'image/png';
const SIZES = { small: 192, large: 512, maskable: 512 } as const;

export function generateImageMetadata() {
  return Object.entries(SIZES).map(([id, px]) => ({ id, size: { width: px, height: px }, contentType }));
}

export default async function Icon({ id }: { id: Promise<string> | string }) {
  const key = (await id) as keyof typeof SIZES;
  const px = SIZES[key] ?? 512;
  // Maskable icons keep the mark inside the central safe zone (Android crops to circles/squircles).
  return new ImageResponse(<BrandMark size={px} padding={key === 'maskable' ? px * 0.14 : 0} />, { width: px, height: px });
}

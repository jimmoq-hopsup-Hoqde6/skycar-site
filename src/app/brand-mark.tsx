import { MARK_PATH } from '@/components/skycar-logo';

// Skycar app icon: the logo mark on the dark background. Drawn in code so every icon size stays sharp
// and there are no image files to keep in sync.
export function BrandMark({ size, padding = 0 }: { size: number; padding?: number }) {
  const width = (size - padding * 2) * 0.72;
  return (
    <div style={{ width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(160deg, #1d2023, #060708)' }}>
      <svg width={width} height={width * 0.6} viewBox="0 0 40 24">
        <defs><linearGradient id="ice" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#b4bbc2" /></linearGradient></defs>
        <path d={MARK_PATH} fill="url(#ice)" />
      </svg>
    </div>
  );
}

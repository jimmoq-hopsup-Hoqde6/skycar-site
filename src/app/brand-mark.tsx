// Skycar app mark: lowercase "s" with the brand's cyan dot on the dark background. Drawn in code so
// every icon size stays sharp and there are no image files to keep in sync.
export function BrandMark({ size, padding = 0 }: { size: number; padding?: number }) {
  const inner = size - padding * 2;
  return (
    <div style={{ width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0a1420' }}>
      <div style={{ width: inner, height: inner, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
        <div style={{ color: '#ffffff', fontSize: inner * 0.72, fontWeight: 800, letterSpacing: -inner * 0.03, lineHeight: 1, marginTop: -inner * 0.08, display: 'flex' }}>s</div>
        <div style={{ position: 'absolute', width: inner * 0.13, height: inner * 0.13, borderRadius: inner, background: '#74e3ec', right: inner * 0.22, bottom: inner * 0.27 }} />
      </div>
    </div>
  );
}

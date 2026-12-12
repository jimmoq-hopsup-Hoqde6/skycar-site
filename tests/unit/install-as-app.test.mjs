import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// #171: Skycar can be added to a phone's home screen.
test('web app manifest names Skycar, opens standalone and lists all icons', () => {
  const manifest = readFileSync('src/app/manifest.ts', 'utf8');
  for (const needle of ["name: 'Skycar'", "display: 'standalone'", "start_url: '/garage'", "theme_color: '#0a1420'", "'/icon/small'", "'/icon/large'", "purpose: 'maskable'"]) {
    assert.ok(manifest.includes(needle), needle);
  }
  const icon = readFileSync('src/app/icon.tsx', 'utf8');
  assert.match(icon, /small: 192, large: 512, maskable: 512/);
  assert.match(readFileSync('src/app/apple-icon.tsx', 'utf8'), /width: 180, height: 180/);
  assert.match(readFileSync('src/app/layout.tsx', 'utf8'), /appleWebApp: \{ capable: true, title: "Skycar"/);
});

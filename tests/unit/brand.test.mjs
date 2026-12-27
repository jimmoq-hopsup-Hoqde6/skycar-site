import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { emailBrand } from '../../src/server/notifications/brand.mjs';

test('no page types the logo by hand: SkycarHome and SkycarLogo are the only ones', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src'], { cwd: new URL('../..', import.meta.url), encoding: 'utf8' }).trim().split('\n').filter(file => file.endsWith('.tsx'));
  const typed = files.filter(file => {
    let page; try { page = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'); } catch { return false; }
    return /skycar\s*<(span|i)>●|<(b|strong|Link[^>]*)>\s*skycar\s*<\//i.test(page);
  });
  assert.deepEqual(typed, []);
});

test('emails load the logo from the Skycar site they link to and still name Skycar without pictures', () => {
  const html = emailBrand('https://skycar.example/care/journey/1?a=1');
  assert.match(html, /src="https:\/\/skycar\.example\/images\/brand\/skycar-email\.png"/);
  assert.match(html, /alt="SKYCAR"/);
});

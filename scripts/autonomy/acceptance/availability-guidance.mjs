import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const path = 'src/features/technician/availability.tsx';
const source = readFileSync(join(process.env.SKYCAR_CANDIDATE_ROOT || '/workspace', path));
const paragraphs = [...source.toString('utf8').matchAll(/<h2>Dated exceptions<\/h2><p className="technician-note">([^<]+)<\/p>/g)];
assert.equal(paragraphs.length, 1);
const text = paragraphs[0][1];
const sha256 = createHash('sha256').update(source).digest('hex');
if (process.argv.includes('--check')) {
  assert.equal(sha256, 'a69d54173a14122966aa6a327333614a7c01c9bb916d56f6868b57b547d8dc6d');
} else {
  const [challenge] = JSON.parse(readFileSync(0, 'utf8'));
  assert.equal(challenge.case, 'dated_hours_guidance');
  process.stdout.write(JSON.stringify({version: 1, responses: [{...challenge, path, text, sha256}]}));
}

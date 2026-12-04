// Fixed trusted observer. Candidate Markdown is never imported, rendered or executed.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root = process.env.SKYCAR_CANDIDATE_ROOT || '/workspace';
const path = 'docs/autonomy/tasks/month-one-canary.md';
const raw = readFileSync(root + '/' + path);
const sha256 = createHash('sha256').update(raw).digest('hex');
if (process.argv.includes('--check')) {
  if (sha256 !== '8d1a70fee517fe6f1a393b81a5214e29d5055e22ef94ac4847c18450ae4ddcde' || raw.length !== 591) {
    throw new Error('Canary differs from exact reviewed bytes');
  }
  process.stdout.write('Reviewed canary bytes verified\n');
} else {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (!Array.isArray(input) || input.length !== 4) throw new Error('Invalid canary challenge');
  process.stdout.write(JSON.stringify({version:1,responses:input.map(item=>({
    case:item.case,nonce:item.nonce,path,sha256,bytes:raw.length
  }))}));
}

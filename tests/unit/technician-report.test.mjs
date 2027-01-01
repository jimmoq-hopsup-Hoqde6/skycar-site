import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { readReportCommand, readReports } from '../../src/domain/care/technician-report.mjs';
import { createTechnicianReportHandlers } from '../../src/server/operations/technician-reports-http.mjs';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const report = { id, request_id: id, expert_id: id, technician: 'Sample', reason: 'sexual', details: '', reported_at: '2027-01-02T00:00:00Z', others: 0, closed_at: null, note: null };

test('a report needs a reason, and words only for "Something else"', () => {
  assert.deepEqual(readReportCommand({ expert_id: id, reason: 'sexual', details: '  ' }), { expert_id: id, reason: 'sexual', details: '' });
  for (const wrong of [{ reason: 'other' }, { reason: 'toString' }, { reason: 'safety', details: 'x'.repeat(2001) }, { expert_id: 'me' }, { extra: 1 }])
    assert.throws(() => readReportCommand({ expert_id: id, reason: 'safety', details: '', ...wrong }));
});

test('staff read and close reports; a broken answer is an error, not an empty list', async () => {
  const closed = [];
  const api = createTechnicianReportHandlers({ list: async () => ({ open: 1, items: [report] }), close: async (...args) => { closed.push(args); return { open: 0, items: [] }; } });
  const post = body => api.close(new Request('https://skycar.test/api/v1/operations/technician-reports', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://skycar.test' }, body: JSON.stringify(body) }));
  const listed = await api.list(new Request('https://skycar.test/api/v1/operations/technician-reports'));
  assert.equal((await listed.json()).data.open, 1);
  assert.match(listed.headers.get('cache-control'), /no-store/);
  assert.equal((await post({ id, note: ' ' })).status, 400);
  assert.equal((await post({ id, note: ' Called them. ' })).status, 200);
  assert.deepEqual(closed, [[id, 'Called them.']]);
  const broken = createTechnicianReportHandlers({ list: async () => ({ items: [] }), close: async () => null });
  assert.equal((await broken.list(new Request('https://skycar.test/api/v1/operations/technician-reports'))).status, 503);
  assert.throws(() => readReports({ open: 1, items: [{ ...report, closed_at: '2027-01-02T00:00:00Z' }] }));
});

// The technician must never see that a report was made (D-065), so nothing on their side may even touch one.
test('no technician page, API or server code mentions reports', () => {
  for (const folder of ['src/features/technician', 'src/server/technician', 'src/domain/technician', 'src/app/technician', 'src/app/api/v1/technician'])
    for (const file of readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()))
      assert.doesNotMatch(readFileSync(`${file.parentPath}/${file.name}`, 'utf8'), /technician[-_]report|report[-_]technician/, file.name);
  assert.doesNotMatch(readFileSync('src/server/care/journey/repository.ts', 'utf8'), /technician[-_]report/, 'the booking answer never says it either');
});

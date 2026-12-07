import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// #183: owner's rule — 1st problem report = fix visit with the same technician, 2nd = support ticket.
test('follow-ups are tracked from the existing issue event and shown to operations', () => {
  const migration = readFileSync('supabase/migrations/20261209090000_care_completion_followups.sql', 'utf8');
  assert.match(migration, /case when previous = 0 then 'fix_visit' else 'support_ticket' end/);
  assert.match(migration, /new\.type <> 'completion_issue_reported'/);
  assert.doesNotMatch(migration, /create (or replace )?function public\.care_customer_completion_review_command/, 'the review command is not re-created');
  assert.match(readFileSync('src/app/api/v1/operations/care/route.ts', 'utf8'), /completionFollowups\(db\)/);
  assert.match(readFileSync('src/app/operations/care/page.tsx', 'utf8'), /<OperationsFollowups\/>/);
  assert.match(readFileSync('src/features/care/journey/customer.tsx', 'utf8'), /Skycar arranges for your technician to come back and fix it/);
});

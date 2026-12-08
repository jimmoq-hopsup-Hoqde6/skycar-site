import test from 'node:test';
import assert from 'node:assert/strict';
import { upcomingReminders, dueText, adelaideToday } from '../../src/domain/garage/reminders.mjs';

const vehicles = [
  { id: 'v1', make: 'Kia', model: 'Cerato', archived_at: null },
  { id: 'v2', make: 'Ford', model: 'Ranger', archived_at: null },
  { id: 'v3', make: 'Old', model: 'Car', archived_at: '2026-01-01T00:00:00Z' },
];

test('coming up: overdue and next 60 days, soonest first; archived cars and far dates left out', () => {
  const rows = [
    { vehicle_id: 'v1', rego_expires_on: '2026-12-20', service_due_on: '2027-06-01', insurance_renews_on: '2026-12-01' },
    { vehicle_id: 'v2', rego_expires_on: null, service_due_on: '2027-02-05', insurance_renews_on: 'garbage' },
    { vehicle_id: 'v3', rego_expires_on: '2026-12-10', service_due_on: null, insurance_renews_on: null },
  ];
  const items = upcomingReminders(rows, vehicles, '2026-12-08');
  assert.deepEqual(items.map(i => [i.vehicle, i.label, i.days, i.overdue]), [
    ['Kia Cerato', 'Insurance renewal', -7, true],
    ['Kia Cerato', 'Rego renewal', 12, false],
    ['Ford Ranger', 'Service due', 59, false],
  ]);
});

test('due wording', () => {
  assert.deepEqual([-3, -1, 0, 1, 12].map(dueText), ['3 days overdue', '1 day overdue', 'Due today', 'Due tomorrow', 'In 12 days']);
});

test('today is worked out in Adelaide time', () => {
  // 14:00 UTC on 8 Dec is 00:30 on 9 Dec in Adelaide (UTC+10:30 in summer).
  assert.equal(adelaideToday(new Date('2026-12-08T14:00:00Z')), '2026-12-09');
  assert.equal(adelaideToday(new Date('2026-12-08T13:00:00Z')), '2026-12-08');
});

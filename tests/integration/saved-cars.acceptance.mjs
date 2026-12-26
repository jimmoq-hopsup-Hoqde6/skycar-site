import assert from 'node:assert/strict';

// Saved plate lookups, and the style, colour and years a scanned car keeps in the Garage. Disposable database only.
export function verifySavedCars({ sql, quote, auth }) {
  const table = 'public.vehicle_lookup_results';
  for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete'])
    assert.equal(sql(`select has_table_privilege('${role}', '${table}', '${action}')`), 'f');
  assert.equal(sql(`select relrowsecurity from pg_class where oid = '${table}'::regclass`), 't');
  const save = (plate, found = '{"cars":[],"style":null}') => sql(`set role service_role; insert into ${table}(plate, found) values (${plate}, ${quote(found)}::jsonb)
    on conflict (plate) do update set found = excluded.found; select count(*) from ${table}`).split('\n').at(-1);
  assert.equal(save(`repeat('a',64)`), '1'); assert.equal(save(`repeat('a',64)`), '1', 'a plate is kept once');
  assert.throws(() => save(`'TEST123'`), /check constraint/, 'a readable plate can never be stored');
  assert.throws(() => save(`repeat('b',64)`, '[]'), /check constraint/);
  sql(`truncate ${table}`);

  const owner = 'cccccccc-0000-4000-8000-00000000ca25';
  sql(`insert into auth.users(id) values (${quote(owner)})`);
  const car = { make: 'Mercedes-Benz', model: 'GLC', variant: null, year: 2015, registration: 'TEST123', registration_state: 'SA' };
  const change = (command, id, payload) => JSON.parse(sql(auth(owner, `select public.garage_mutate_vehicle('${command}',${id ? quote(id) : 'null'},${quote(JSON.stringify(payload))}::jsonb,gen_random_uuid(),gen_random_uuid())`)).split('\n')[0]);
  const looks = row => [row.year, row.year_to, row.body_style, row.colour];
  const added = change('create', null, { ...car, year_to: 2019, body_style: 'suv', colour: 'white' });
  assert.deepEqual(looks(added), [2015, 2019, 'suv', 'white']);
  const edited = change('update', added.id, { ...car, variant: '250', expected_revision: 1 });
  assert.deepEqual(looks(edited), [2015, 2019, 'suv', 'white'], 'an edit of the same car keeps its looks');
  const year = change('update', added.id, { ...car, year: 2017, expected_revision: 2 });
  assert.deepEqual(looks(year), [2017, null, 'suv', 'white'], 'a corrected year replaces the range');
  const other = change('update', added.id, { ...car, model: 'C200', expected_revision: 3 });
  assert.deepEqual(looks(other), [2015, null, null, null], 'a different model drops the old looks');
  assert.deepEqual(looks(change('create', null, car)), [2015, null, null, null], 'a car typed by hand is unchanged');
  assert.deepEqual(looks(change('create', null, { ...car, make: 'Renault', model: 'Master', body_style: 'van' })), [2015, null, 'van', null], 'a van keeps its style');
  for (const bad of [{ year_to: 2014 }, { year_to: '2019' }, { year: null, year_to: 2019 }, { body_style: 'boat' }, { colour: '<b>' }])
    assert.throws(() => change('create', null, { ...car, ...bad }), /VALIDATION_FAILED/, JSON.stringify(bad));
  sql(`delete from public.audit_events where actor_user_id=${quote(owner)}; delete from public.vehicles where owner_id=${quote(owner)}; delete from auth.users where id=${quote(owner)}`);
}

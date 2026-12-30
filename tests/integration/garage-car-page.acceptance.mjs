import assert from 'node:assert/strict';

// The Garage car page: only the owner reads or changes a car's records, and a retry never saves twice. Disposable database only.
export function verifyGarageCarPage({ sql, quote, auth }) {
  const owner = 'cccccccc-0000-4000-8000-0000000ca9a6', other = 'cccccccc-0000-4000-8000-0000000ca9a7';
  const uuid = () => sql('select gen_random_uuid()');
  sql(`insert into auth.users(id) values (${quote(owner)}),(${quote(other)})`);
  const mutate = (command, id, payload) => JSON.parse(sql(auth(owner, `select public.garage_mutate_vehicle('${command}',${id ? quote(id) : 'null'},${quote(JSON.stringify(payload))}::jsonb,gen_random_uuid(),gen_random_uuid())`)).split('\n')[0]);
  const car = mutate('create', null, { make: 'BMW', model: 'X5', variant: null, year: 2019, registration: null, registration_state: null }).id;
  const send = (command, payload, key = uuid(), actor = owner) => sql(auth(actor, `select public.garage_car_command(${quote(car)},${quote(command)},${quote(JSON.stringify(payload))}::jsonb,${quote(key)},gen_random_uuid())`));
  const count = (table, where = 'true') => Number(sql(`select count(*) from public.${table} where vehicle_id=${quote(car)} and ${where}`));
  const events = type => count('vehicle_history', `event_type=${quote(type)}`);

  for (const table of ['public.vehicle_details', 'public.vehicle_entries']) {
    for (const action of ['insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('authenticated','${table}','${action}')`), 'f');
    assert.equal(sql(`select has_table_privilege('anon','${table}','select')`), 'f');
  }
  for (const name of ['garage_save_vehicle_document(uuid,uuid,uuid,text,text,text,bigint,text,uuid,uuid)', 'garage_remove_vehicle_file(uuid,uuid,uuid,uuid)'])
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.${name}','execute')`), 'f');

  for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}','public.car_pictures','${action}')`), 'f');
  assert.equal(sql(`set role service_role; insert into public.car_pictures(look,mime_type) values ('bmw|x5|2022|grey','image/webp'),('bmw|x9|2022|grey',null); select count(*) from public.car_pictures`).split('\n').at(-1), '2');
  assert.throws(() => sql(`insert into public.car_pictures(look,mime_type) values ('bmw|x7|2022|grey','text/html')`), /check constraint/);
  sql(`insert into public.car_pictures(look,address) values ('bmw x5 suv 2019 white','https://api.carimageryapi.com/img/2e/2ee79cf6.webp')`);
  assert.throws(() => sql(`insert into public.car_pictures(look,address) values ('bmw x6 suv 2020 white','https://elsewhere.example/img/a.webp')`), /check constraint/);
  sql('truncate public.car_pictures');

  send('details', { fuel: 'diesel', rego_expires_on: '2027-12-12', service_due_km: 84000 });
  send('details', { fuel: 'diesel' });
  assert.equal(events('vehicle_details_updated'), 1, 'saving the same thing again is not a change');
  send('details', { service_due_km: null, insurer: 'Example Insurance' });
  assert.equal(sql(`select fuel||'|'||rego_expires_on||'|'||coalesce(service_due_km::text,'none')||'|'||insurer from public.vehicle_details where vehicle_id=${quote(car)}`), 'diesel|2027-12-12|none|Example Insurance');

  const key = uuid();
  send('odometer', { km: 78420, on_date: '2026-12-01' }, key); send('odometer', { km: 78420, on_date: '2026-12-01' }, key);
  assert.equal(count('vehicle_entries'), 1); assert.equal(events('odometer_added'), 1);
  assert.throws(() => send('odometer', { km: 79000, on_date: '2026-12-01' }, key), /IDEMPOTENCY_CONFLICT/);
  send('service', { on_date: '2026-03-14', km: 72310, body: 'Oil and filters' }); send('service', { on_date: '2026-03-14' });
  assert.equal(sql(`select (occurred_at at time zone 'Australia/Adelaide')::date from public.vehicle_history where vehicle_id=${quote(car)} and event_type='service_added' limit 1`), '2026-03-14', 'history shows the day of the service');
  const reminder = uuid();
  send('reminder', { on_date: '2027-02-01', body: 'New tyres' }, reminder); send('note', { body: 'Spare key in the drawer' });
  send('finish', { entry_id: reminder }); send('finish', { entry_id: reminder });
  assert.equal(events('reminder_done'), 1);
  assert.throws(() => send('finish', { entry_id: key }), /VALIDATION_FAILED/);
  send('remove', { entry_id: key }); send('remove', { entry_id: key });
  assert.equal(events('odometer_added'), 0, 'a removed reading leaves the history too');

  for (const [command, payload] of [['details', { fuel: 'steam' }], ['details', { rego_expires_on: '2027-02-30' }], ['details', { rego_expires_on: 'infinity' }], ['details', { service_due_km: '84000' }], ['details', { owner_id: other }], ['details', { vin: 'no spaces' }],
    ['odometer', { km: 5 }], ['odometer', { km: 1.5, on_date: '2026-01-01' }], ['odometer', { km: 5, on_date: '2099-01-01' }], ['note', { body: '  ' }], ['note', {}], ['reminder', { body: 'x' }], ['drop', {}], ['remove', { entry_id: 'x' }]])
    assert.throws(() => send(command, payload), /VALIDATION_FAILED/, JSON.stringify([command, payload]));

  assert.throws(() => send('note', { body: 'mine now' }, uuid(), other), /NOT_FOUND/);
  for (const table of ['vehicle_details', 'vehicle_entries']) assert.equal(sql(auth(other, `select count(*) from public.${table}`)).split('\n')[0], '0');
  assert.notEqual(sql(auth(owner, 'select count(*) from public.vehicle_entries')).split('\n')[0], '0');

  const file = uuid(), fileKey = uuid(), path = `${owner}/vehicles/${car}/${file}/document.pdf`, hash = 'a'.repeat(64);
  const save = (actor = owner, where = path) => sql(`set role service_role; select public.garage_save_vehicle_document(${quote(actor)},${quote(car)},${quote(file)},${quote(where)},'Service receipt.pdf','application/pdf',2048,${quote(hash)},${quote(fileKey)},gen_random_uuid())`);
  assert.throws(() => save(), /FILE_NOT_UPLOADED/);
  assert.throws(() => save(owner, `${other}/vehicles/${car}/${file}/document.pdf`), /VALIDATION_FAILED/);
  assert.throws(() => save(other, `${other}/vehicles/${car}/${file}/document.pdf`), /NOT_FOUND/);
  sql(`insert into storage.objects(bucket_id,name) values ('private-media',${quote(path)})`);
  save(); save();
  assert.equal(events('document_added'), 1);
  assert.equal(sql(auth(owner, `select label from public.media_assets where id=${quote(file)}`)).split('\n')[0], 'Service receipt.pdf');
  assert.equal(sql(auth(other, `select count(*) from public.media_assets where id=${quote(file)}`)).split('\n')[0], '0');
  const remove = actor => sql(`set role service_role; select public.garage_remove_vehicle_file(${quote(actor)},${quote(car)},${quote(file)},gen_random_uuid())`);
  remove(other); assert.equal(count('media_assets'), 1, 'someone else cannot remove it');
  remove(owner); assert.equal(count('media_assets'), 0); assert.equal(events('document_added'), 0);

  mutate('archive', car, { expected_revision: 1 });
  assert.throws(() => send('note', { body: 'late' }), /VEHICLE_ARCHIVED/);
  sql(`delete from storage.objects where name=${quote(path)}; delete from public.audit_events where actor_user_id=${quote(owner)}; delete from public.vehicles where owner_id=${quote(owner)}; delete from auth.users where id in (${quote(owner)},${quote(other)})`);
}

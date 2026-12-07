import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 20261210090000_garage_vehicle_reminders.sql (#170). Disposable database only.
export async function verifyGarageReminders({sql, quote, auth}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };
  const owner = randomUUID(), other = randomUUID(), car = randomUUID(), archived = randomUUID();
  sql(`insert into auth.users(id) values(${quote(owner)}),(${quote(other)});
    insert into public.vehicles(id,owner_id,make,model,year) values(${quote(car)},${quote(owner)},'Kia','Reminders',2020),(${quote(archived)},${quote(owner)},'Old','Archived',2010);
    update public.vehicles set archived_at=clock_timestamp() where id=${quote(archived)}::uuid;`);
  const set = (actor, vehicle, payload) => sql(auth(actor, `select public.garage_set_vehicle_reminders(${quote(vehicle)}::uuid,${quote(JSON.stringify(payload))}::jsonb)`)).split('\n').filter(Boolean).at(-1);
  const read = actor => sql(auth(actor, `select coalesce(string_agg(coalesce(rego_expires_on::text,'-')||'|'||coalesce(service_due_on::text,'-')||'|'||coalesce(service_due_km::text,'-')||'|'||coalesce(insurance_renews_on::text,'-'),','),'') from public.vehicle_reminders`));

  // Owner sets, partially updates and clears.
  set(owner, car, { rego_expires_on: '2026-12-20', service_due_km: 85000 });
  equal(read(owner), '2026-12-20|-|85000|-');
  set(owner, car, { insurance_renews_on: '2027-01-15' });
  equal(read(owner), '2026-12-20|-|85000|2027-01-15', 'keys left out keep their value');
  set(owner, car, { service_due_km: null });
  equal(read(owner), '2026-12-20|-|-|2027-01-15', 'null clears');

  // Privacy and ownership.
  equal(read(other), '', 'another account cannot read them');
  fails(auth(other, `select public.garage_set_vehicle_reminders(${quote(car)}::uuid,'{"rego_expires_on":"2027-01-01"}'::jsonb)`), 'NOT_FOUND', 'another account cannot set them');
  fails(auth(owner, `select public.garage_set_vehicle_reminders(${quote(archived)}::uuid,'{"rego_expires_on":"2027-01-01"}'::jsonb)`), 'NOT_FOUND', 'not on archived cars');
  fails(`begin; set local role anon; select public.garage_set_vehicle_reminders(${quote(car)}::uuid,'{}'::jsonb); commit;`, 'permission denied', 'anonymous cannot call it');
  fails(auth(owner, `insert into public.vehicle_reminders(vehicle_id,owner_id) values(${quote(car)},${quote(owner)})`), 'permission denied', 'no direct writes');

  // Validation.
  for (const [payload, label] of [
    [{ rego_expires_on: '20-12-2026' }, 'date format'], [{ rego_expires_on: '2026-02-30' }, 'impossible date'],
    [{ rego_expires_on: '1999-01-01' }, 'too old'], [{ service_due_km: -5 }, 'negative km'], [{ service_due_km: 1.5 }, 'fractional km'],
    [{ colour: 'red' }, 'unknown key'], [{ rego_expires_on: 20261220 }, 'not a string'],
  ]) fails(auth(owner, `select public.garage_set_vehicle_reminders(${quote(car)}::uuid,${quote(JSON.stringify(payload))}::jsonb)`), 'VALIDATION_FAILED', label);

  equal(sql(`select count(*) from public.audit_events where resource_id=${quote(car)} and action='garage.vehicle_reminders_updated'`), '3', 'each change audited');
  sql(`delete from public.vehicles where id=${quote(car)}::uuid`);
  equal(sql(`select count(*) from public.vehicle_reminders where vehicle_id=${quote(car)}::uuid`), '0', 'removed with the car');
  equal(sql("select count(*) from pg_class where relkind='S' and relname like 'vehicle_reminders%'"), '0', 'no new sequence');

  assert.ok(checks >= 18, `ran ${checks} checks`);
}

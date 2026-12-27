import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Where the AI ringed damage on a request's photos (#172). Disposable database only.
export function verifyRequestPhotoChecks({ sql, quote }) {
  const reject = (statement, code) => assert.throws(() => sql(statement), error => error.message.includes(code), code);
  const table = 'public.care_request_photo_checks';
  for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete']) {
    assert.equal(sql(`select has_table_privilege('${role}', '${table}', '${action}')`), 'f');
  }
  assert.equal(sql(`select string_agg(has_table_privilege('service_role', '${table}', a)::text, ',' order by a) from unnest(array['delete','insert','select','update']) a`), 'false,true,true,false');
  assert.equal(sql(`select relrowsecurity from pg_class where oid = '${table}'::regclass`), 't');

  const request = quote(randomUUID());
  sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload)
    values(${request},${quote(randomUUID())},repeat('f',64),'{"name":"Test","vehicle":"Synthetic Mazda","service":"repair","postcode":"5000"}')`);
  const save = ({ slot = 1, panel = 'left-guard', marks = '[{"kind":"dent"}]' } = {}) =>
    `begin; set local role service_role; insert into ${table}(request_id,slot,panel,marks,scan_version) values(${request},${slot},'${panel}','${marks}','v1') on conflict (request_id,slot) do nothing; commit;`;
  for (const bad of [{ slot: 0 }, { slot: 37 }, { panel: '' }, { marks: '[]' }, { marks: '{}' }, { marks: '[1,2,3,4,5,6]' }]) reject(save(bad), 'check constraint');
  for (const slot of [1, 4, 36]) sql(save({ slot }));
  assert.equal(sql(`select string_agg(slot::text, ',' order by slot) from ${table} where request_id=${request}`), '1,4,36', 'photo checks include later repairs and the last guest photo');
  sql(save({ marks: '[{"kind":"rust"}]' }));
  assert.equal(sql(`select marks->0->>'kind' from ${table} where request_id=${request} and slot=1`), 'dent', 'a retry keeps the first check');
  sql(`delete from public.care_guest_requests where id=${request}`);
  assert.equal(sql(`select count(*) from ${table} where request_id=${request}`), '0');
}

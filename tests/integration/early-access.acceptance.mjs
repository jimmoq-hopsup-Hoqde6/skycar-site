import assert from 'node:assert/strict';

// 20270207090000: people who asked to hear when rewards start.
export function verifyEarlyAccess({ sql, quote }) {
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const join = (email, visitor = 'a', perVisitor = 2, total = 100) =>
    service(`select public.early_access_join(${quote(email)},'Agreed words',repeat(${quote(visitor)},64),${perVisitor},${total})`);
  const total = () => Number(service('select public.early_access_total()'));
  for (const role of ['anon', 'authenticated', 'service_role']) for (const action of ['select', 'insert', 'update', 'delete'])
    assert.equal(sql(`select has_table_privilege('${role}','public.early_access_sign_ups','${action}')`), 'f', `${role} ${action}`);
  for (const fn of ['early_access_join(text,text,text,integer,integer)', 'early_access_total()'])
    for (const [role, allowed] of [['anon', 'f'], ['authenticated', 'f'], ['service_role', 't']])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), allowed, `${role} ${fn}`);

  assert.equal(join('Pat@example.test'), 'ok'); assert.equal(join('pat@example.test'), 'ok');
  assert.equal(total(), 1, 'the same email is kept once');
  assert.equal(sql('select email||wording from public.early_access_sign_ups'), 'pat@example.testAgreed words');
  assert.equal(join('sam@example.test'), 'ok');
  assert.equal(join('kim@example.test'), 'visitor_reached');
  assert.equal(join('pat@example.test'), 'visitor_reached', 'a known email gets the same answer as a new one');
  assert.equal(join('kim@example.test', 'b', 2, 2), 'total_reached');
  assert.equal(total(), 2);

  sql("update public.early_access_sign_ups set joined_at = joined_at - interval '25 hours'");
  assert.equal(join('kim@example.test'), 'ok', 'limits cover one day');
  assert.equal(sql('select count(*) from public.early_access_sign_ups where visitor is not null'), '1', 'the visitor is forgotten after a day');
  sql('delete from public.early_access_sign_ups');
}

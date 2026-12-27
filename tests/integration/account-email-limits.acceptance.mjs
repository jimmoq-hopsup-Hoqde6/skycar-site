import assert from 'node:assert/strict';

// The limits on sign-up and password reset emails. Disposable database only.
export async function verifyAccountEmailLimits({ sql, run }) {
  const table = 'public.account_email_uses';
  for (const role of ['anon', 'authenticated']) {
    for (const action of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}', '${table}', '${action}')`), 'f');
    assert.equal(sql(`select has_function_privilege('${role}', 'public.account_email_take(text,text,integer,integer,integer)', 'execute')`), 'f');
  }
  assert.equal(sql(`select relrowsecurity from pg_class where oid = '${table}'::regclass`), 't');
  const query = (to, from, limits) => `set role service_role; select public.account_email_take(repeat('${to}',64), repeat('${from}',64), ${limits})`;
  const take = (to, from, limits = '2, 3, 4') => sql(query(to, from, limits)).split('\n').at(-1);
  assert.deepEqual([['a', '1'], ['a', '2'], ['a', '3'], ['b', '1'], ['c', '1'], ['d', '1'], ['e', '4']].map(pair => take(...pair)),
    ['ok', 'ok', 'recipient_reached', 'ok', 'ok', 'total_reached', 'total_reached']);
  assert.equal(take('d', '1', '2, 3, 9'), 'visitor_reached');
  assert.equal(sql(`select count(*) from ${table}`), '4', 'a refused email is not counted');
  sql(`update ${table} set used_at = clock_timestamp() - interval '25 hours' where recipient = repeat('a',64)`);
  assert.equal(take('a', '5'), 'ok', 'a day later it can go again');
  assert.equal(sql(`select count(*) from ${table}`), '3', 'yesterday\'s rows are deleted');
  assert.throws(() => take('z', '1', '9, 9, 9'), /check constraint/);
  sql(`truncate ${table}`);
  const together = await Promise.all(Array.from({ length: 12 }, () => run(query('d', '6', '5, 50, 100'))));
  assert.equal(together.filter(answer => answer.endsWith('ok')).length, 5, 'requests sent together can\'t slip past the limit');
  sql(`truncate ${table}`);
}

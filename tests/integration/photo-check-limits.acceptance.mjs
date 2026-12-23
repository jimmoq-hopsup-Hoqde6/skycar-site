import assert from 'node:assert/strict';

// The shared limits on paid AI photo checks (#172). Disposable database only.
export async function verifyPhotoCheckLimits({ sql, run }) {
  const table = 'public.photo_check_uses', take = 'public.photo_check_take(text,integer,integer)';
  for (const role of ['anon', 'authenticated']) {
    for (const action of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}', '${table}', '${action}')`), 'f');
    assert.equal(sql(`select has_function_privilege('${role}', '${take}', 'execute')`), 'f');
  }
  assert.equal(sql(`select relrowsecurity from pg_class where oid = '${table}'::regclass`), 't');

  sql(`truncate ${table}`);
  const check = (visitor, perVisitor = 2, total = 3) =>
    sql(`set role service_role; select public.photo_check_take(repeat('${visitor}',64), ${perVisitor}, ${total})`).split('\n').at(-1);
  assert.deepEqual(['a', 'a', 'a', 'b', 'b', 'c'].map(visitor => check(visitor)), ['ok', 'ok', 'visitor_reached', 'ok', 'total_reached', 'total_reached']);
  assert.equal(sql(`select count(*) from ${table}`), '3', 'a refused check is not counted');

  sql(`update ${table} set used_at = clock_timestamp() - interval '25 hours' where visitor = repeat('a',64)`);
  assert.equal(check('a'), 'ok', 'a day later the visitor can check photos again');
  assert.equal(sql(`select count(*) from ${table}`), '2', 'yesterday\'s rows are deleted');
  assert.throws(() => check('z'), /check constraint/);

  sql(`truncate ${table}`);
  const together = await Promise.all(Array.from({ length: 12 }, () => run(`set role service_role; select public.photo_check_take(repeat('d',64), 5, 100)`)));
  assert.equal(together.filter(answer => answer.endsWith('ok')).length, 5, 'checks sent together can\'t slip past the limit');
  sql(`truncate ${table}`);
}

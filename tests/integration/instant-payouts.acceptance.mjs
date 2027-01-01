import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// D-054: a small fee for an instant payout, and one free each week for top technicians.
export async function verifyInstantPayouts({ sql, quote, result }) {
  assert.equal(sql(`select string_agg(has_table_privilege(r,'public.care_instant_payouts',a)::text,',') from unnest(array['anon','authenticated','service_role']) r, unnest(array['select','insert','update']) a`), Array(9).fill('false').join());
  for (const [fn, service] of [['care_instant_payout_top(uuid)', false], ['care_instant_payout_terms(uuid,integer,integer)', true], ['care_instant_payout_start(uuid,uuid,integer,integer,integer)', true],
    ['care_instant_payout_record(uuid,text,boolean)', true], ['care_instant_payout_failed(uuid,text,text)', true], ['care_instant_payout_fee_collected(uuid,text)', true],
    ['care_instant_payouts_open(uuid)', true], ['care_instant_payouts_recent(uuid)', true], ['care_instant_fees(text)', true]])
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), `false,false,${service}`, fn);

  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const expert = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Instant studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');
    select * from public.care_payout_account_save(${quote(expert)},'acct_instant',false);`);
  const startSql = (gross, fee, id = randomUUID(), bps = 150) => `select public.care_instant_payout_start(${quote(expert)},${quote(id)},${gross},${fee},${bps})`;
  const start = (...args) => service(startSql(...args));
  const terms = gross => service(`select kind||':'||fee_cents||':'||top from public.care_instant_payout_terms(${quote(expert)},${gross},150)`);
  const record = (id, payout) => service(`select public.care_instant_payout_record(${quote(id)},${payout ? quote(payout) : 'null'},${Boolean(payout)})`);
  const collect = (id, payment) => service(`select public.care_instant_payout_fee_collected(${quote(id)},${quote(payment)})`);
  const sentBack = (id, payout, account = 'acct_instant') => service(`select public.care_instant_payout_failed(${quote(id)},${quote(account)},${quote(payout)})`);
  const status = id => sql(`select status from public.care_instant_payouts where id=${quote(id)}`);
  const open = () => service(`select count(*) from public.care_instant_payouts_open(${quote(expert)})`);
  const fees = () => Number(service(`select public.care_instant_fees('all')`));

  const notReady = await result(`begin; set local role service_role; ${startSql(120000, 1800)}; commit;`);
  assert.match(notReady.output ?? '', /NOT_READY/);
  sql(`select public.care_payout_account_set_enabled('acct_instant',true)`);
  const before = fees();

  // Everyone else always pays. The fee must be the one they saw.
  assert.equal(terms(120000), 'paid:1800:false');
  assert.equal(start(120000, 0), 'changed');
  const first = randomUUID();
  assert.equal(start(120000, 1800, first), 'new');
  assert.equal(start(120000, 1800, first), 'sending', 'the same tap never starts twice');
  assert.equal(start(5000, 75), 'busy');
  assert.equal(record(first, 'po_first'), 'sent');
  assert.equal(record(first, null), 'sent', 'a late answer changes nothing');
  assert.equal(open(), '1', 'its fee is still due');
  collect(first, 'py_first');
  assert.equal(open(), '0');
  assert.equal(fees() - before, 1800);
  assert.equal(Number(service(`select public.care_instant_fees('month')`)) >= 1800, true);

  // The bank sends it back after the fee was paid: the next one has no fee, once.
  sentBack(first, 'po_first', 'acct_someone_else');
  assert.equal(status(first), 'sent', 'another account can’t undo it');
  sentBack(first, 'po_first');
  assert.equal(status(first), 'failed');
  assert.equal(terms(200000), 'redo:0:false');
  const redo = randomUUID();
  assert.equal(start(200000, 0, redo), 'new');
  record(redo, 'po_redo');
  assert.equal(terms(120000), 'paid:1800:false');

  // Top technicians: the function belongs to 20270213090000. Stand in for it when that script isn't here yet.
  const own = sql(`select to_regprocedure('public.care_top_technicians(uuid[])') is null`) === 't';
  const real = own ? null : sql(`select pg_get_functiondef('public.care_top_technicians(uuid[])'::regprocedure)`);
  sql(`create or replace function public.care_top_technicians(p_experts uuid[]) returns setof uuid language sql stable security definer set search_path='' as $$ select unnest(p_experts) $$`);
  try {
    assert.equal(terms(300000), 'free:0:true');
    const both = await Promise.all([1, 2].map(() => result(`begin; set local role service_role; ${startSql(300000, 0)}; select pg_sleep(0.2); commit;`)));
    assert.deepEqual(both.map(item => item.value.trim()).sort(), ['busy', 'new'], 'two phones can’t both use it');
    const free = sql(`select id from public.care_instant_payouts where expert_id=${quote(expert)} and kind='free'`);
    assert.equal(terms(300000), 'paid:4500:true');
    assert.equal(record(free, null), 'not_sent');
    assert.equal(terms(300000), 'free:0:true', 'one that never went out doesn’t use it up');
    const used = randomUUID();
    start(300000, 0, used); record(used, 'po_free');
    assert.equal(open(), '0', 'nothing to collect for a free one');
    assert.equal(terms(300000), 'paid:4500:true');
    // The last minute of the week before doesn't count; the first minute of this week does.
    const monday = `date_trunc('week', now() at time zone 'Australia/Adelaide') at time zone 'Australia/Adelaide'`;
    sql(`update public.care_instant_payouts set created_at=${monday} where id=${quote(used)}`);
    assert.equal(terms(300000), 'paid:4500:true');
    sql(`update public.care_instant_payouts set created_at=${monday} - interval '1 minute' where id=${quote(used)}`);
    assert.equal(terms(300000), 'free:0:true');
  } finally { sql(own ? 'drop function public.care_top_technicians(uuid[])' : real); }
}

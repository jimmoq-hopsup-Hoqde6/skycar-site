import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270211090000: surprise gifts for technicians at $5,000 and $15,000 of turnover.
export function verifyTechnicianPacks({ sql, quote }) {
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`).split('\n').filter(Boolean).at(-1);
  const reject = (statement, code) => assert.throws(() => service(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const role of ['anon', 'authenticated', 'service_role']) for (const action of ['select', 'insert', 'update', 'delete'])
    assert.equal(sql(`select has_table_privilege('${role}','public.technician_packs','${action}')`), 'f');
  for (const fn of ['technician_turnover_cents(uuid)', 'technician_pack(uuid,jsonb)', 'technician_pack_list(uuid)', 'technician_pack_sent(uuid,uuid,timestamptz)', 'technician_packs_to_tell(integer)', 'technician_pack_told(uuid,integer)', 'technician_pack_now(uuid)', 'technician_pack_member(uuid)'])
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', fn);

  const user = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${quote(id)}); delete from public.user_roles where user_id=${quote(id)}; insert into public.user_roles(user_id,role) values(${quote(id)},${quote(role)})`); return id; };
  const technician = name => {
    const who = user('technician'), expert = randomUUID();
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},${quote(name)},'Synthetic pack technician',array['repair'],array['5000'],current_date+60);
      insert into public.care_technician_accounts(expert_id,user_id) values(${quote(expert)},${quote(who)})`);
    return { user: who, expert };
  };
  const admin = user('admin'), one = technician('Pack one'), two = technician('Pack two');
  // cents is the technician's own price. The database adds Skycar's fee and GST for the customer; turnover leaves both out.
  const job = (cents, { paid = true, review = 'confirmed', state = 'completed', by = one } = {}) => {
    const id = randomUUID(), offer = randomUUID(), token = id.replaceAll('-', '');
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('f',64),'{"service":"repair"}');
      insert into public.care_journeys(id,guest_request_id,expert_id,state,starts_at,ends_at) values(${quote(id)},${quote(id)},${quote(by.expert)},'${state}',now()-interval '3 hours',now()-interval '1 hour');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        select ${quote(offer)},id,expert_id,'Pack studio','Repairer','Bumper scratch repair',${cents},'selected',starts_at,starts_at,ends_at from public.care_journeys where id=${quote(id)};
      update public.care_journeys set selected_quote_id=${quote(offer)}${review ? `,completion_review_state=${quote(review)}` : ''} where id=${quote(id)}`);
    const total = Number(sql(`select total_price_cents from public.care_reviewed_quotes where id=${quote(offer)}`)); assert.ok(total > cents || cents === 1);
    if (paid) sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) values(${quote(id)},${quote(offer)},${total},'held','cs_test_${token}','pi_${token}',now())`);
    return { id, token, total };
  };
  const own = who => JSON.parse(service(`select public.technician_pack(${quote(who)})`));
  const address = { name: 'Sam Example', street: '1 Test Street', suburb: 'Adelaide', state: 'SA', postcode: '5000' };
  const ask = (who, where = address) => `select public.technician_pack(${quote(who)},${quote(JSON.stringify(where))}::jsonb)`;
  const list = () => JSON.parse(service(`select public.technician_pack_list(${quote(admin)})`)).filter(item => item.business_name.startsWith('Pack '));
  const sent = (item, actor = admin) => `select public.technician_pack_sent(${quote(actor)},${quote(item.expert_id)},${quote(item.asked_at)})`;

  // Not paid, not confirmed yet, or not finished: none of these count.
  job(300000); job(400000, { paid: false }); job(400000, { review: 'awaiting_review' }); job(400000, { state: 'scheduled', review: null }); job(600000, { by: two, paid: false });
  assert.deepEqual(own(one.user), { turnover_cents: 300000, from_cents: 0, target_cents: 500000, earned: false, address: null, sent_at: null, previous_sent_at: null });
  reject(ask(one.user), 'NOT_EARNED'); assert.deepEqual(list(), []);
  // Extra work counts; one cent short isn't enough.
  const last = job(80000);
  const extra = randomUUID();
  sql(`insert into public.care_extra_work(id,journey_id,expert_id,description,technician_price_cents,total_price_cents,status,answered_at,payment_status,stripe_checkout_session_id,stripe_payment_intent_id,paid_at)
    values(${quote(extra)},${quote(last.id)},${quote(one.expert)},'Second scratch on the same door',119999,151799,'approved',now(),'held','cs_test_x${last.token}','pi_x${last.token}',now())`);
  assert.deepEqual([own(one.user).turnover_cents, own(one.user).earned], [499999, false]);
  job(1);
  const tell = () => service(`select coalesce(jsonb_agg(t.expert_id),'[]') from public.technician_packs_to_tell(5) t`);
  assert.equal(own(one.user).earned, true);
  // Told once. Tried again after 10 minutes if the email didn't go out, never once it did or an address is there.
  sql('alter table auth.users add column if not exists email text');
  sql(`update auth.users set email='pack-one@skycar.test' where id=${quote(one.user)}`);
  assert.deepEqual(JSON.parse(tell()), [one.expert]); assert.deepEqual(JSON.parse(tell()), []);
  const later = () => sql(`update public.technician_packs set tell_at=now()-interval '11 minutes' where expert_id=${quote(one.expert)}`);
  later(); assert.deepEqual(JSON.parse(tell()), [one.expert]);
  service(`select public.technician_pack_told(${quote(one.expert)},1)`); later(); assert.deepEqual(JSON.parse(tell()), []);
  assert.deepEqual(list().map(item => [item.business_name, item.address, item.asked_at]), [['Pack one', null, null]]);

  service(ask(one.user)); service(ask(one.user));
  const [first] = list(); assert.deepEqual(first.address, address);
  service(ask(one.user, { ...address, street: '2 Other Street' }));
  reject(sent(first), 'ADDRESS_CHANGED');
  // A refund after it was earned takes nothing back.
  service(`select public.care_refund_sync('pi_${last.token}','[{"id":"re_${last.token}","status":"succeeded","amount":${last.total},"attempt":null}]'::jsonb)`);
  assert.deepEqual([own(one.user).turnover_cents, own(one.user).earned], [300001, true]);

  const [second] = list();
  assert.equal(second.address.street, '2 Other Street');
  for (const who of [one.user, two.user, randomUUID()]) { reject(sent(second, who), 'FORBIDDEN'); reject(`select public.technician_pack_list(${quote(who)})`, 'FORBIDDEN'); }
  service(sent(second)); service(sent(second));
  const [done] = list();
  assert.equal(done.address, null, 'the address is gone'); assert.ok(done.sent_at);
  assert.equal(sql(`select count(*) from public.audit_events where action='technician_pack.sent' and resource_id=${quote(one.expert)}`), '1');
  // Then the second gift, at $15,000 in total. The bar starts where the first one ended.
  reject(ask(one.user), 'NOT_EARNED');
  const next = own(one.user); assert.deepEqual([next.from_cents, next.target_cents, next.earned, next.address, next.sent_at], [500000, 1500000, false, null, null]); assert.ok(next.previous_sent_at);
  job(1199998); assert.equal(own(one.user).earned, false); assert.equal(list().length, 1);
  job(1); assert.equal(own(one.user).earned, true);
  assert.deepEqual(list().map(item => [item.gift, item.address, !!item.sent_at]), [[2, null, false], [1, null, true]]);
  assert.deepEqual(JSON.parse(tell()), [one.expert], 'told about the second one too');
  service(ask(one.user)); reject(sent({ ...done, asked_at: '2020-01-01T00:00:00Z' }), 'ADDRESS_CHANGED');
  service(sent(list()[0])); assert.deepEqual(list().map(item => !!item.sent_at), [true, true]);
  reject(ask(one.user), 'ALREADY_SENT'); assert.equal(own(one.user).address, null); assert.ok(own(one.user).sent_at);
  // A third gift for paying members only. No such gift exists yet, so the two lists and the membership are stood in for here.
  const names = ['technician_pack_targets()', 'technician_pack_members_from()', 'technician_pack_member(uuid)'];
  const real = names.map(name => sql(`select pg_get_functiondef('public.${name}'::regprocedure)`));
  const paying = yes => sql(`create or replace function public.technician_pack_member(p_expert uuid) returns boolean language plpgsql stable security definer set search_path = '' as $$ begin return ${yes}; end $$`);
  try {
    sql(`create or replace function public.technician_pack_targets() returns bigint[] language sql immutable set search_path = '' as $$ select array[500000, 1500000, 1500100]::bigint[] $$;
      create or replace function public.technician_pack_members_from() returns integer language sql immutable set search_path = '' as $$ select 3 $$`);
    paying(false); assert.equal(own(one.user).target_cents, 1500000); assert.ok(own(one.user).sent_at, 'others never see it'); reject(ask(one.user), 'ALREADY_SENT');
    paying(true); assert.deepEqual([own(one.user).target_cents, own(one.user).earned], [1500100, false]);
    job(100); assert.equal(own(one.user).earned, true); paying(false); assert.equal(own(one.user).target_cents, 1500000);
    paying(true); service(ask(one.user)); paying(false); assert.deepEqual([own(one.user).target_cents, own(one.user).address], [1500100, address], 'an unlocked one stays theirs');
    sql(`delete from public.technician_packs where expert_id=${quote(one.expert)} and gift=3`);
  } finally { for (const definition of real) sql(definition); }
  reject(sent({ expert_id: two.expert, asked_at: done.asked_at }), 'NOT_FOUND');
  // Half the customer's money back takes off half of the technician's price.
  const half = job(200000, { by: two });
  sql(`update public.care_payments set partial_refunded_cents=${half.total / 2}, partial_refund_noted_at=now() where journey_id=${quote(half.id)}`);
  assert.equal(own(two.user).turnover_cents, 100000);
  reject(`select public.technician_pack(${quote(admin)})`, 'FORBIDDEN');
}

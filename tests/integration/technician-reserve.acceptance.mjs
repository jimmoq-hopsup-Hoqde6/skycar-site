import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// D-025: 10% of each payout is kept, up to $1,000, from technicians who agreed.
export async function verifyTechnicianReserve({ sql, quote, result }) {
  for (const table of ['care_reserve_agreements', 'care_reserve_holds', 'care_reserve_movements', 'care_reserve_entries'])
    assert.equal(sql(`select string_agg(has_table_privilege(r,'public.${table}',a)::text,',' order by r,a) from unnest(array['anon','authenticated','service_role']) r, unnest(array['insert','select']) a`),
      `false,false,false,false,false,${table === 'care_reserve_holds'}`, table);
  for (const [fn, service] of [['care_reserve_hold(uuid,uuid,boolean,boolean)', true], ['care_technician_reserve(uuid,boolean)', true], ['care_list_reserves(uuid)', true],
    ['care_reserve_move(uuid,uuid,uuid,text,integer,uuid,text)', true], ['care_reserves_total()', true], ['care_reserve_balance(uuid)', false], ['care_reserve_release(uuid)', false], ['care_reserve_view(uuid)', false]])
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), `false,false,${service}`, fn);

  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const refused = async (statement, code) => { const answer = await result(`begin; set local role service_role; ${statement}; commit;`); assert.match(answer.output ?? '', new RegExp(code)); };
  const totalBefore = Number(service('select public.care_reserves_total()'));
  const [staff, tech, expert] = Array.from({ length: 3 }, randomUUID);
  const guest = JSON.stringify({ name: 'Reserve Owner', phone: '0400000000', email: 'owner@reserve.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });
  sql(`insert into auth.users(id) values(${quote(staff)}),(${quote(tech)});
    insert into public.user_roles(user_id,role) values(${quote(staff)},'admin'),(${quote(tech)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Reserve studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(tech)},${quote(expert)});
    select * from public.care_payout_account_save(${quote(expert)},'acct_reserve',false);
    select public.care_payout_account_set_enabled('acct_reserve',true);`);
  let count = 0;
  // A finished, signed-off job with its payout prepared. Prices are the technician's, in cents.
  const job = (price, daysAgo = 1) => {
    const id = randomUUID(), chosen = randomUUID(), starts = -400 * ++count - 2000;
    const at = hours => quote(new Date(Date.now() + hours * 3600000).toISOString());
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('a',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},'in_progress','{}',${quote(expert)},${at(starts)},${at(starts + 2)},'[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Reserve studio','Synthetic','Synthetic booked quote',${price},'selected',${at(starts - 1)},${at(starts)},${at(starts + 2)});
      update public.care_journeys set selected_quote_id=${quote(chosen)} where id=${quote(id)};
      insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
        select ${quote(id)},${quote(chosen)},total_price_cents,'held','cs_test_reserve${count}','pi_reserve${count}',now() from public.care_reviewed_quotes where id=${quote(chosen)};
      update public.care_journeys set state='completed',completion_review_state='awaiting_review' where id=${quote(id)};
      update public.care_journeys set completion_review_state='confirmed' where id=${quote(id)};
      insert into public.care_journey_events(journey_id,type,occurred_at) values(${quote(id)},'work_completed',clock_timestamp()-interval '${daysAgo} days');
      insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(id)},jsonb_build_object('expert_id',${quote(expert)}::text));`);
    const payout = service(`select payout_id from public.care_payout_prepare(${quote(id)})`);
    assert.match(payout, /^[0-9a-f-]{36}$/);
    return { id, payout };
  };
  const holdSql = (j, on = true, reconcile = false) => `select public.care_reserve_hold(${quote(j.payout)},null,${on},${reconcile})`;
  const hold = (...args) => Number(service(holdSql(...args)));
  const send = j => service(`select public.care_payout_claim(${quote(j.payout)}); select public.care_payout_record_attempt(${quote(j.payout)},null,'tr_${j.payout.replaceAll('-', '')}','transferred')`);
  const view = (agree = false) => JSON.parse(service(`select public.care_technician_reserve(${quote(tech)},${agree})`));
  const move = (kind, amount, journey, id = randomUUID(), note = 'Paid another studio') => `select public.care_reserve_move(${quote(staff)},${quote(id)},${quote(expert)},${quote(kind)},${amount},${journey ? quote(journey) : 'null'},${quote(note)})`;

  // Paid in full until they agree, and that decision sticks to the payout.
  const first = job(60000);
  assert.equal(hold(first), 0, 'no agreement, nothing kept');
  assert.equal(view().agreed_at, null);
  assert.deepEqual([view(true).percent, view(true).cap_cents], [10, 100000]);
  assert.equal(hold(first), 0, 'the same payout always gets the same answer');

  // $60 from a $600 job, only counted once the payout has gone through.
  const second = job(60000);
  assert.equal(hold(second), 6000);
  assert.equal(hold(second, false), 6000, 'a retry after switching off still sends the same amount');
  assert.equal(view().balance_cents, 0);
  send(second);
  assert.equal(view().balance_cents, 6000);
  assert.equal(hold(job(60000), false), 0, 'switched off');
  assert.equal(hold(job(60000), true, true), 0, 'an earlier send may have used the full amount');

  // The cap, with two payouts at once for the last of it.
  const big = job(850000);
  assert.equal(hold(big), 85000);
  const [a, b] = [job(60000), job(60000)];
  const both = await Promise.all([a, b].map(j => result(`begin; set local role service_role; ${holdSql(j)}; commit;`)));
  assert.deepEqual(both.map(item => Number(item.value)).sort((x, y) => x - y), [3000, 6000], 'together never over $1,000');
  assert.equal(hold(job(60000)), 0, 'full');
  // A payout that will never go out, because the customer is refunded, gives its room back.
  service(`select public.care_refund_begin(${quote(big.id)},${quote(staff)},'Synthetic refund')`);
  assert.equal(hold(job(60000)), 6000);
  [a, b].forEach(send);
  assert.equal(view().balance_cents, 15000);
  assert.equal(Number(service('select public.care_reserves_total()')) - totalBefore, 15000);

  // Using it: only for a job the customer reported, never more than there is, and saved once.
  await refused(move('used', 5000, second.id), 'VALIDATION_FAILED');
  sql(`update public.care_journeys set completion_review_state='issue_reported',completion_issue_details='The clear coat is peeling again' where id=${quote(second.id)}`);
  await refused(move('used', 15001, second.id), 'RESERVE_TOO_SMALL');
  await refused(move('used', 5000, second.id).replace(staff, tech), 'FORBIDDEN');
  const id = randomUUID();
  service(move('used', 5000, second.id, id)); service(move('used', 5000, second.id, id));
  await refused(move('used', 4000, second.id, id), 'IDEMPOTENCY_CONFLICT');
  assert.equal(view().balance_cents, 10000);
  const topUp = job(1200000);
  assert.equal(hold(topUp), 84000, 'later payouts top it up: $1,000 less $100 there and $60 on its way');

  // Giving it back: not while a problem is open or a promise still runs.
  const listed = () => JSON.parse(service(`select public.care_list_reserves(${quote(staff)})`)).find(item => item.expert_id === expert);
  assert.deepEqual([listed().open_jobs, listed().jobs.map(item => item.id)], [1, [second.id]]);
  await refused(move('released', 1000, null), 'RESERVE_STILL_NEEDED');
  sql(`update public.care_work_problems set status='closed',outcome='fixed',before_evidence='[{}]',after_evidence='[{}]',closed_at=clock_timestamp() where journey_id=${quote(second.id)}`);
  assert.equal(listed().open_jobs, 0);
  await refused(move('released', 1000, null), 'RESERVE_STILL_NEEDED');
  assert.ok(Date.parse(listed().release_from) > Date.now() + 700 * 86400000, 'two years after the last repair');
  sql(`update public.care_journey_events set occurred_at=occurred_at-interval '3 years' where journey_id in (select id from public.care_journeys where expert_id=${quote(expert)})`);
  service(move('released', 10000, null, randomUUID(), 'Bank transfer to the technician'));
  assert.equal(view().balance_cents, 0);
  assert.deepEqual(view().entries.map(item => item.kind).filter(kind => kind !== 'kept').sort(), ['released', 'used']);
  await refused(`select public.care_list_reserves(${quote(tech)})`, 'FORBIDDEN');
  await refused(`select public.care_technician_reserve(${quote(staff)},true)`, 'FORBIDDEN');
}

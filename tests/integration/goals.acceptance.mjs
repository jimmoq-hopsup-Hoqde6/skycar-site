import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270209090000: the numbers behind the goal lists.
export function verifyGoals({ sql, quote }) {
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`).split('\n').filter(Boolean).at(-1);
  const reject = statement => assert.throws(() => service(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes('FORBIDDEN'));
  for (const [fn, server] of [['goals_job_counts(uuid)', 'f'], ['goals_customer(uuid)', 't'], ['goals_technician(uuid)', 't']]) {
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', fn);
    assert.equal(sql(`select has_function_privilege('service_role','public.${fn}','execute')`), server, fn);
  }
  const user = role => {
    const id = randomUUID();
    sql(`insert into auth.users(id) values(${quote(id)}); delete from public.user_roles where user_id=${quote(id)}; insert into public.user_roles(user_id,role) values(${quote(id)},${quote(role)})`);
    return id;
  };
  const customer = user('customer'), stranger = user('customer'), worker = user('technician'), idle = user('technician'), vehicle = randomUUID();
  const expertOf = who => {
    const id = randomUUID();
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(id)},'Goal studio','Synthetic goal technician',array['repair','cleaning'],array['5000'],current_date+60);
      insert into public.care_technician_accounts(expert_id,user_id) values(${quote(id)},${quote(who)})`);
    return id;
  };
  const expert = expertOf(worker); expertOf(idle);
  sql(`insert into public.vehicles(id,owner_id,make,model) values(${quote(vehicle)},${quote(customer)},'Kia','Goal')`);
  const mine = who => JSON.parse(service(`select public.goals_customer(${quote(who)})`));
  const work = who => JSON.parse(service(`select public.goals_technician(${quote(who)})`));
  assert.deepEqual(mine(customer), { cars: 1, jobs: 0, services: 0, ratings: 0, saved: 0 });
  assert.deepEqual(work(worker), { photo: 0, hours: 0, jobs: 0, ratings: 0 });

  const journey = (id, kind, state) => sql(`insert into public.care_journeys(id,${kind}_request_id,expert_id,state,starts_at,ends_at) values(${quote(id)},${quote(id)},${quote(expert)},'${state}',now()-interval '3 hours',now()-interval '1 hour')`);
  const account = (state = 'completed') => {
    const id = randomUUID();
    sql(`insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes,service_postcode,service_postcode_source)
      values(${quote(id)},${quote(customer)},${quote(vehicle)},'repair','Synthetic goal scratch','flexible',now()+interval '1 hour',30,'5000','submit')`);
    journey(id, 'account', state); return id;
  };
  const guest = () => {
    const id = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('f',64),'{"service":"cleaning"}')`);
    journey(id, 'guest', 'completed'); return id;
  };
  const rate = (id, stars) => sql(`insert into public.care_technician_reviews(journey_id,expert_id,stars,comment) values(${quote(id)},${quote(expert)},${stars},'')`);

  const first = account(); account('scheduled'); rate(first, 2);
  assert.deepEqual(mine(customer), { cars: 1, jobs: 1, services: 1, ratings: 1, saved: 0 }, 'a booked job isn’t finished, and a low rating counts');
  // Booked without an account: the technician's straight away, the customer's once it is in their Garage.
  const clean = guest();
  assert.equal(mine(customer).jobs, 1); assert.equal(work(worker).jobs, 2);
  sql(`insert into public.care_guest_owners(request_id,user_id,mine) values(${quote(clean)},${quote(customer)},false)`);
  assert.equal(mine(customer).jobs, 1, '“Not mine” stays out');
  sql(`update public.care_guest_owners set mine=true where request_id=${quote(clean)}`);
  assert.deepEqual([mine(customer).jobs, mine(customer).services], [2, 2]);
  sql(`insert into public.care_saved_technicians(customer_id,expert_id,journey_id) values(${quote(customer)},${quote(expert)},${quote(first)}) on conflict do nothing`);
  assert.equal(mine(customer).saved, 1);

  // A refunded job and one with an open problem don't count, for either side.
  const refunded = account(), quoteId = randomUUID(); rate(refunded, 5);
  sql(`insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      select ${quote(quoteId)},id,expert_id,'Goal studio','Repairer','Bumper scratch repair',20000,'selected',starts_at,starts_at,ends_at from public.care_journeys where id=${quote(refunded)};
    insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
      values(${quote(refunded)},${quote(quoteId)},20000,'held','cs_test_goal${quoteId.slice(0, 8)}','pi_goal${quoteId.slice(0, 8)}',now())`);
  assert.equal(work(worker).jobs, 3); assert.equal(work(worker).ratings, 2);
  service(`select public.care_refund_sync('pi_goal${quoteId.slice(0, 8)}','[{"id":"re_goal","status":"succeeded","amount":20000,"attempt":null}]'::jsonb)`);
  assert.equal(work(worker).jobs, 2); assert.equal(work(worker).ratings, 1); assert.equal(mine(customer).jobs, 2);
  const problem = account();
  assert.equal(work(worker).jobs, 3);
  sql(`update public.care_journeys set completion_review_state='issue_reported',completion_issue_details='Synthetic problem with the finish' where id=${quote(problem)}`);
  assert.equal(work(worker).jobs, 2); assert.equal(mine(customer).jobs, 2);

  const photo = randomUUID();
  sql(`insert into public.care_technician_photos(id,user_id) values(${quote(photo)},${quote(worker)})`);
  assert.equal(work(worker).photo, 0, 'waiting for approval');
  sql(`update public.care_technician_photos set status='approved',decided_at=now() where id=${quote(photo)}`);
  assert.equal(work(worker).photo, 1);

  // Nobody else's numbers, and only the right kind of account.
  assert.deepEqual(mine(stranger), { cars: 0, jobs: 0, services: 0, ratings: 0, saved: 0 });
  assert.deepEqual(work(idle), { photo: 0, hours: 0, jobs: 0, ratings: 0 });
  reject(`select public.goals_customer(${quote(worker)})`); reject(`select public.goals_technician(${quote(customer)})`); reject('select public.goals_customer(null)');
  sql(`update public.care_technician_accounts set active=false where user_id=${quote(idle)}`);
  reject(`select public.goals_technician(${quote(idle)})`);
}

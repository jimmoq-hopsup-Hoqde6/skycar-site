import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Synthetic technicians: rating, completed jobs and the next free day a customer sees beside a quote.
export function verifyTechnicianProfiles({ sql, quote }) {
  const id = () => randomUUID();
  const service = statement => `begin; set local role service_role; ${statement}; commit;`;
  for (const fn of ['public.care_technician_profiles(uuid[])', 'public.care_technician_next_available(uuid)']) {
    assert.equal(sql(`select string_agg(has_function_privilege(r, ${quote(fn)}, 'execute')::text, ',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true');
  }
  const [expert, tech, fresh] = [id(), id(), id()];
  sql(`insert into auth.users(id) values('${tech}');
    insert into public.user_roles(user_id,role) values('${tech}','technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values
      ('${expert}','Profile studio','Synthetic repairer',array['repair'],array['5000'],current_date+400),
      ('${fresh}','New studio','Synthetic repairer',array['repair'],array['5000'],current_date+400);
    insert into public.care_technician_accounts(expert_id,user_id) values('${expert}','${tech}')`);
  const read = (...ids) => JSON.parse(sql(service(`select public.care_technician_profiles(array[${ids.map(quote).join(',')}]::uuid[])`)));
  const next = () => read(expert)[expert].next_available;
  const day = n => sql(`select (now() at time zone 'Australia/Adelaide')::date + ${n}`);

  // New technicians: no invented rating, jobs or availability. Unknown ids are absent.
  const empty = { rating_average: null, rating_count: 0, jobs_completed: 0, next_available: null };
  assert.deepEqual(read(expert, fresh, id()), { [expert]: empty, [fresh]: empty });
  assert.deepEqual(JSON.parse(sql(service(`select public.care_technician_profiles('{}')`))), {});

  // 09:00-17:00 every day from tomorrow (today is closed so the test does not depend on the clock).
  sql(`insert into public.care_technician_availability(expert_id,revision) values('${expert}',1);
    insert into public.care_technician_availability_windows(expert_id,weekday,starts_minute,ends_minute)
      select '${expert}', d, 540, 1020 from generate_series(1,7) d;
    insert into public.care_technician_availability_exception_days(expert_id,exception_date) values('${expert}','${day(0)}')`);
  assert.equal(next(), day(1));

  function journey(state, from, to, dayOffset, extra = '') {
    const request = id(), q = id();
    const at = time => `(('${day(dayOffset)} ${time}')::timestamp at time zone 'Australia/Adelaide')`;
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload)
        values('${request}','${id()}',repeat('e',64),'{"name":"Private Person","vehicle":"Synthetic","service":"repair","postcode":"5000"}');
      insert into public.care_journeys(id,guest_request_id,expert_id,state,customer_details,starts_at,ends_at${extra && ',completion_review_state,completion_issue_details,completion_evidence'})
        values('${request}','${request}','${expert}','${state}','{"postcode":"5000"}',${at(from)},${at(to)}${extra});
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values('${q}','${request}','${expert}','Profile studio','Repairer','Bumper scratch repair',20000,'selected',${at(from)},${at(from)},${at(to)});
      update public.care_journeys set selected_quote_id='${q}' where id='${request}'`);
    return { request, q };
  }
  // Tomorrow keeps two gaps of 1h59 and 1h: not enough. A two-hour gap is.
  const morning = journey('scheduled', '10:59', '16:00', 1);
  assert.equal(next(), day(2));
  sql(`update public.care_journeys set starts_at=starts_at+interval '1 minute' where id='${morning.request}'`);
  assert.equal(next(), day(1));
  sql(`update public.care_journeys set starts_at=starts_at-interval '1 minute' where id='${morning.request}'`);
  // A requested appointment also holds the day; a cancelled one releases it.
  const requested = journey('booking_requested', '09:00', '17:00', 2);
  assert.equal(next(), day(3));
  sql(`update public.care_journeys set state='cancelled' where id='${requested.request}'`);
  assert.equal(next(), day(2));
  // A closed day is skipped.
  sql(`insert into public.care_technician_availability_exception_days(expert_id,exception_date) values('${expert}','${day(2)}')`);
  assert.equal(next(), day(3));
  // No date after the insurance ends, or without an active technician login.
  sql(`update public.care_experts set insurance_valid_until='${day(2)}' where id='${expert}'`);
  assert.equal(next(), null);
  sql(`update public.care_experts set insurance_valid_until='${day(300)}' where id='${expert}';
    update public.care_technician_accounts set active=false where expert_id='${expert}'`);
  assert.equal(next(), null);
  sql(`update public.care_technician_accounts set active=true where expert_id='${expert}'`);

  // Completed jobs: confirmed and awaiting count; a reported issue and a refund do not.
  const evidence = `'[{"slot":1,"mime_type":"image/jpeg","size_bytes":256,"sha256":"${'e'.repeat(64)}"}]'::jsonb`;
  const done = journey('completed', '09:00', '12:00', -3, `,'confirmed',null,${evidence}`);
  journey('completed', '09:00', '12:00', -4, `,'awaiting_review',null,${evidence}`);
  journey('completed', '09:00', '12:00', -5, `,'issue_reported','Private concern about paint',${evidence}`);
  const refunded = journey('completed', '09:00', '12:00', -6, `,'confirmed',null,${evidence}`);
  assert.equal(read(expert)[expert].jobs_completed, 3);
  const token = randomUUID().replaceAll('-', '');
  sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
    select '${refunded.request}','${refunded.q}',total_price_cents,'held','cs_test_${token}','pi_${token}',now() from public.care_reviewed_quotes where id='${refunded.q}'`);
  sql(service(`select public.care_refund_sync('pi_${token}','[{"id":"re_${token}","status":"succeeded","amount":25300,"attempt":null}]'::jsonb)`));
  sql(`insert into public.care_technician_reviews(journey_id,expert_id,stars,comment) values('${done.request}','${expert}',4,'Private Person was happy')`);
  const profile = read(expert)[expert];
  assert.deepEqual(profile, { rating_average: 4, rating_count: 1, jobs_completed: 2, next_available: day(3) });
  sql(`update public.care_experts set active=false where id='${expert}'`);
  assert.deepEqual(read(expert), {});
}

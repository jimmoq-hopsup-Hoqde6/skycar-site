import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// One rain alert per appointment time, to both sides, and only while the booking is going ahead. Disposable database only.
export function verifyRainAlerts({ sql, quote }) {
  for (const table of ['care_weather_forecasts', 'care_rain_alerts']) {
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select bool_or(has_table_privilege('${role}','public.${table}',a)) from unnest(array['select','insert','update','delete']) a`), 'f');
    assert.equal(sql(`select string_agg(has_table_privilege('service_role','public.${table}',a)::text,',' order by a) from unnest(array['delete','insert','select','update']) a`), 'false,false,true,false');
    assert.equal(sql(`select relrowsecurity from pg_class where oid='public.${table}'::regclass`), 't');
  }
  for (const fn of ['care_save_weather_forecast(text,jsonb)', 'care_rain_watch(integer)', 'care_record_rain_alert(uuid,timestamptz,integer,numeric)']) {
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true', fn);
  }
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  service(`select public.care_save_weather_forecast('5000','[1]')`); service(`select public.care_save_weather_forecast('5000','[1,2]')`);
  assert.equal(sql(`select count(*)||':'||max(jsonb_array_length(periods)) from public.care_weather_forecasts where postcode='5000'`), '1:2');
  reject(`select public.care_save_weather_forecast('50000','[1]')`, 'check constraint');
  reject(`select public.care_save_weather_forecast('5000','[]')`, 'check constraint');

  const [tech, expert] = [randomUUID(), randomUUID()];
  sql(`insert into auth.users(id,email) values(${quote(tech)},'rain-tech@example.test'); insert into public.user_roles(user_id,role) values(${quote(tech)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Rain studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(tech)},${quote(expert)});`);
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const job = (hours, state = 'scheduled') => {
    const id = randomUUID(), chosen = randomUUID(), starts = at(hours), ends = at(hours + 1);
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('f',64),'{"name":"Rain Test","email":"rain-customer@example.test","postcode":"5000","vehicle":"Synthetic Corolla","service":"repair"}');
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at) values(${quote(id)},${quote(id)},'booking_requested','{"postcode":"5000"}',${quote(expert)},${quote(starts)},${quote(ends)});
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Rain studio','Synthetic','Synthetic rain quote',20000,'selected',${quote(at(hours - 0.5))},${quote(starts)},${quote(ends)});
      update public.care_journeys set selected_quote_id=${quote(chosen)},state=${quote(state)} where id=${quote(id)};`);
    return { id, chosen, starts, ends };
  };
  const watched = j => sql(`select count(*) from public.care_rain_watch(500) where journey_id=${quote(j.id)}`) === '1';
  const alert = (j, starts = j.starts) => service(`select public.care_record_rain_alert(${quote(j.id)},${quote(starts)},70,4.2)`);
  const events = j => sql(`select count(*) from public.care_journey_events where journey_id=${quote(j.id)} and type='rain_expected'`);

  const soon = job(24), far = job(72), asked = job(26, 'booking_requested'), refunded = job(28), moved = job(30);
  assert.deepEqual([soon, far, asked].map(watched), [true, false, false]);
  assert.equal(alert(far), 'f'); assert.equal(alert(asked), 'f'); assert.equal(alert(soon, at(25)), 'f');
  assert.equal(alert(soon), 't'); assert.equal(alert(soon), 'f');
  assert.equal(watched(soon), false); assert.equal(events(soon), '1');
  assert.equal(sql(`select string_agg(kind||':'||(expert_id is not null)::text,',' order by kind) from public.care_journey_notifications where journey_id=${quote(soon.id)} and kind like 'rain%'`), 'rain_expected:false,rain_expected_technician:true');

  sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) values(${quote(refunded.id)},${quote(refunded.chosen)},20000,'held','cs_test_rain','pi_testrain',now())`);
  assert.equal(watched(refunded), true, 'a paid booking is watched');
  sql(`select * from public.care_refund_begin(${quote(refunded.id)},${quote(sql(`select user_id from public.user_roles where role='admin' limit 1`))},'The customer asked for a refund.')`);
  assert.equal(watched(refunded), false); assert.equal(alert(refunded), 'f');

  // A new time can be alerted again, and the emails about the old time are not sent.
  assert.equal(alert(moved), 't');
  sql(`update public.care_journeys set starts_at=${quote(at(32))},ends_at=${quote(at(33))} where id=${quote(moved.id)}`);
  assert.equal(watched(moved), true);
  sql(`update public.care_journey_notifications set available_at=now()+interval '1 day' where status='pending' and journey_id not in (${quote(soon.id)},${quote(moved.id)})`);
  const claimed = sql(`select kind||':'||coalesce(email,'-') from public.care_claim_journey_notifications(50) where kind like 'rain%' order by 1`).split('\n');
  assert.deepEqual(claimed, ['rain_expected:-', 'rain_expected:rain-customer@example.test', 'rain_expected_technician:-', 'rain_expected_technician:rain-tech@example.test']);

  // The earlier rules still hold.
  reject(`insert into public.care_journey_events(journey_id,type) values(${quote(soon.id)},'made_up')`, 'type_check');
  reject(`insert into public.care_journey_notifications(journey_id,kind) values(${quote(soon.id)},'rain_expected')`, 'recipient_check');
  reject(`insert into public.care_journey_notifications(journey_id,kind) values(${quote(soon.id)},'job_invited')`, 'recipient_check');
}

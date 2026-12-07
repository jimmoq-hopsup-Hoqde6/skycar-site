import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 20261207090000_care_journey_email_outbox.sql (#52). Disposable database only.
export async function verifyJourneyEmailOutbox({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };
  const asService = statement => `begin;set local role service_role;${statement};commit;`;
  const claim = limit => {
    const out = sql(asService(`select coalesce(jsonb_agg(to_jsonb(c)),'[]'::jsonb)::text from public.care_claim_journey_notifications(${limit}) c`));
    return JSON.parse(out.split('\n').filter(Boolean).at(-1));
  };
  const finish = (id, outcome, message = null, error = null) =>
    sql(asService(`select public.care_finish_journey_notification(${quote(id)}::uuid,${quote(outcome)},${message ? quote(message) : 'null'},${error ? quote(error) : 'null'})`)).split('\n').filter(Boolean).at(-1);
  const event = (journey, type) => sql(`insert into public.care_journey_events(journey_id,type) values(${quote(journey)},${quote(type)})`);
  const rows = journey => sql(`select coalesce(string_agg(kind||':'||status,',' order by created_at,id),'') from public.care_journey_notifications where journey_id=${quote(journey)}::uuid`);

  // The local auth shim has no email column; hosted Supabase does.
  sql('alter table auth.users add column if not exists email text');
  // Earlier tests queue rows of their own; park them so this test claims only its own.
  sql("update public.care_journey_notifications set status='skipped' where status in ('pending','sending') and claimed_at is null");
  sql("update public.care_journey_notifications set status='skipped',claimed_at=null where status='sending'");

  // ---- 1. Access: no API role reads the table; only service_role runs claim/finish. ------------------
  equal(sql("select string_agg(r||':'||has_table_privilege(r,'public.care_journey_notifications','select')::text,',' order by r) from unnest(array['anon','authenticated']) r"),
    'anon:false,authenticated:false');
  for (const fn of ['care_claim_journey_notifications(integer)', 'care_finish_journey_notification(uuid,text,text,text)']) {
    equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`),
      'anon:false,authenticated:false,service_role:true', fn);
  }
  equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.care_journey_queue_notification()','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`),
    'anon:false,authenticated:false,service_role:false');

  // ---- 2. Account journey: events queue the right kinds, once. --------------------------------------
  const customer = randomUUID(), vehicle = randomUUID(), account = randomUUID();
  sql(`insert into auth.users(id,email) values(${quote(customer)},'outbox.customer@example.com');
    insert into public.vehicles(id,owner_id,make,model,year) values(${quote(vehicle)},${quote(customer)},'Kia','Outbox',2020);
    insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes)
      values(${quote(account)},${quote(customer)},${quote(vehicle)},'repair','Synthetic outbox request','flexible',clock_timestamp()+interval '1 hour',30);
    insert into public.care_journeys(id,account_request_id,state) values(${quote(account)},${quote(account)},'review');`);
  event(account, 'details_updated');
  event(account, 'booking_requested');
  event(account, 'work_started');
  equal(rows(account), '', 'events the customer does not need an email for queue nothing');
  event(account, 'quote_issued');
  event(account, 'quote_issued');
  equal(rows(account), 'quote_ready:pending', 'a burst of quotes queues one email');
  event(account, 'booking_confirmed');
  event(account, 'work_completed');
  event(account, 'booking_cancelled');
  equal(rows(account), 'quote_ready:pending,booking_confirmed:pending,job_completed:pending,booking_cancelled:pending');
  equal(sql("select count(*) from pg_class where relkind='S' and relname like 'care_journey_notifications%'"), '0', 'no new sequence');
  equal(sql(`select count(*) from information_schema.columns where table_schema='public' and table_name='care_journey_notifications' and column_name ~ 'email|name|phone|subject|body'`), '0',
    'the outbox stores no address or message text');

  // ---- 3. Claim resolves the address at send time and locks rows. -----------------------------------
  sql(`update auth.users set email='outbox.updated@example.com' where id=${quote(customer)}::uuid`);
  const claimed = claim(2);
  equal(claimed.map(r => [r.kind, r.email, r.service, r.attempts]), [['quote_ready', 'outbox.updated@example.com', 'repair', 1], ['booking_confirmed', 'outbox.updated@example.com', 'repair', 1]],
    'the current address is used, not a stored copy');
  equal(rows(account), 'quote_ready:sending,booking_confirmed:sending,job_completed:pending,booking_cancelled:pending');
  equal(claim(2).map(r => r.kind), ['job_completed', 'booking_cancelled'], 'claimed rows are not handed out twice');
  equal(claim(5), [], 'nothing left');
  fails(asService('select * from public.care_claim_journey_notifications(0)'), 'VALIDATION_FAILED');
  fails(asService('select * from public.care_claim_journey_notifications(51)'), 'VALIDATION_FAILED');

  // ---- 4. Finish: sent, retry with back-off, give up after five tries, skipped. ----------------------
  const [quoteRow, confirmRow] = claimed;
  equal(finish(quoteRow.id, 'sent', 'msg_1'), 'sent');
  equal(sql(`select status||'|'||(sent_at is not null)||'|'||provider_message_id||'|'||coalesce(last_error,'-') from public.care_journey_notifications where id=${quote(quoteRow.id)}::uuid`), 'sent|true|msg_1|-');
  fails(asService(`select public.care_finish_journey_notification(${quote(quoteRow.id)}::uuid,'sent',null,null)`), 'INVALID_TRANSITION', 'a finished row cannot be finished again');
  equal(finish(confirmRow.id, 'retry', null, 'PROVIDER_HTTP_503'), 'pending');
  equal(sql(`select (available_at > clock_timestamp())::text||'|'||last_error from public.care_journey_notifications where id=${quote(confirmRow.id)}::uuid`), 'true|PROVIDER_HTTP_503', 'retry waits');
  equal(claim(5), [], 'a backed-off row is not due yet');
  sql(`update public.care_journey_notifications set attempts=4,available_at=clock_timestamp() where id=${quote(confirmRow.id)}::uuid`);
  equal(claim(5).map(r => [r.id, r.attempts]), [[confirmRow.id, 5]]);
  equal(finish(confirmRow.id, 'retry', null, 'PROVIDER_TIMEOUT'), 'failed', 'the fifth failed try gives up');
  fails(asService(`select public.care_finish_journey_notification(${quote(confirmRow.id)}::uuid,'retry',null,'has spaces')`), 'VALIDATION_FAILED', 'error codes only');
  fails(asService(`select public.care_finish_journey_notification(${quote(confirmRow.id)}::uuid,'delivered',null,null)`), 'VALIDATION_FAILED');

  // A worker that died mid-send: the row becomes due again after 10 minutes.
  const stuck = sql(`select id from public.care_journey_notifications where journey_id=${quote(account)}::uuid and kind='job_completed'`);
  sql(`update public.care_journey_notifications set claimed_at=clock_timestamp()-interval '11 minutes' where id=${quote(stuck)}::uuid`);
  equal(claim(5).map(r => [String(r.id), r.attempts]), [[stuck, 2]], 'a stale claim is reclaimed');

  // ---- 5. Guest journey: address from the guest request. ---------------------------------------------
  const guest = randomUUID();
  sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(guest)},gen_random_uuid(),${quote('d'.repeat(64))},
      ${quote(JSON.stringify({name: 'Guest', email: 'outbox.guest@example.com', phone: '0400000000', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic', service: 'cleaning', description: 'Synthetic guest clean'}))}::jsonb);
    insert into public.care_journeys(id,guest_request_id,state) values(${quote(guest)},${quote(guest)},'review');`);
  event(guest, 'booking_confirmed');
  equal(claim(5).map(r => [r.kind, r.email, r.service]), [['booking_confirmed', 'outbox.guest@example.com', 'cleaning']]);

  // ---- 6. No address: the worker marks it skipped. --------------------------------------------------
  const silent = randomUUID(), silentVehicle = randomUUID(), silentRequest = randomUUID();
  sql(`insert into auth.users(id) values(${quote(silent)});
    insert into public.vehicles(id,owner_id,make,model,year) values(${quote(silentVehicle)},${quote(silent)},'Kia','Silent',2020);
    insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes)
      values(${quote(silentRequest)},${quote(silent)},${quote(silentVehicle)},'cleaning','Synthetic silent request','flexible',clock_timestamp()+interval '1 hour',30);
    insert into public.care_journeys(id,account_request_id,state) values(${quote(silentRequest)},${quote(silentRequest)},'review');`);
  event(silentRequest, 'work_completed');
  const [noAddress] = claim(5);
  equal(noAddress.email, null);
  equal(finish(noAddress.id, 'skipped', null, 'NO_VALID_ADDRESS'), 'skipped');

  assert.ok(checks >= 30, `ran ${checks} checks`);
}

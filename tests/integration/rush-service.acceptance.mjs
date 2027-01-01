import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { invoiceView } from '../../src/domain/care/invoice.mjs';
import { careJobPrice } from '../../src/domain/care/pricing.mjs';
import { OPEN_WEEK, publishAvailability, tomorrowAt } from './availability-fixture.mjs';

// 20270213090000_care_rush_service.sql (D-047): a window or the 24-hour service, times with a price, top technicians first.
export async function verifyRushService({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const refused = (statement, code) => assert.throws(() => last(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const at = hours => `clock_timestamp()+interval '${hours} hours'`;
  sql("update public.care_job_dispatches set status='closed'");

  // ---- Only the trusted server. ----
  for (const table of ['care_request_days', 'care_quote_times', 'care_rush_settings', 'care_rush_jobs']) {
    assert.equal(sql(`select string_agg(has_table_privilege(r,'public.${table}',a)::text,',' order by r,a) from unnest(array['anon','authenticated','service_role']) r, unnest(array['insert','select','update']) a`),
      'false,false,false,false,false,false,false,true,false', table);
    assert.equal(sql(`select relrowsecurity from pg_class where oid='public.${table}'::regclass`), 't');
  }
  const ours = sql(`select string_agg(p.oid::regprocedure::text,';') from pg_proc p where p.pronamespace='public'::regnamespace and (proname like 'care_rush%' or proname in
    ('care_request_days_save','care_reviewed_quote_rush','care_payout_rush','care_top_technicians','care_saved_technician_time_rush','care_time_is_free','care_quote_times_save','care_technician_quote_with_times','care_open_quote_times','care_choose_quote_time'))`).split(';');
  assert.equal(ours.length, 21);
  for (const fn of ours) assert.equal(sql(`select has_function_privilege('anon','${fn}','execute')||','||has_function_privilege('authenticated','${fn}','execute')`), 'false,false', fn);
  // The functions changed in place kept their owner-only rights.
  for (const fn of ['care_dispatch_job(uuid,text[])', 'care_issue_invoices(text,text,boolean,integer)'])
    assert.equal(sql(`select has_function_privilege('anon','public.${fn}','execute')||','||has_function_privilege('service_role','public.${fn}','execute')`), 'false,true', fn);

  // ---- People and jobs. A postcode no other test uses. ----
  let place = '5176';
  const technician = (name, { top = false } = {}) => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id) values(${q(user)});insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
        values(${q(expert)},${quote(name)},'Synthetic rush technician',array['repair','cleaning'],array[${quote(place)}],current_date+120,true,array['paint','pdr','wheels','cleaning']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    if (top) for (let n = 0; n < 50; n++) {
      // 49 finished jobs are not enough. The fiftieth is, with exactly 4.8 from five ratings.
      if (n === 49) assert.equal(sql(`select count(*) from public.care_top_technicians(array[${q(expert)}])`), '0');
      const id = guest({ dispatched: false }).id;
      sql(`insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence,completion_review_state)
        values(${q(id)},${q(id)},'completed','{}',${q(expert)},now()-interval '90 hours',now()-interval '88 hours','[{}]','confirmed');
        ${n < 5 ? `insert into public.care_technician_reviews(journey_id,expert_id,stars,comment) values(${q(id)},${q(expert)},${n ? 5 : 4},'');` : ''}`);
    }
    return { user, expert };
  };
  const guest = ({ dispatched = true, kind = 'repair' } = {}) => {
    const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('d',64),
      ${quote(JSON.stringify({ name: 'Rush Guest', email: 'guest@rush.test', phone: '0400000000', suburb: 'Synthetic', postcode: place, vehicle: 'Synthetic Mazda', service: kind, description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))});
      ${dispatched ? '' : `update public.care_job_dispatches set status='closed' where request_id=${q(id)};`}`);
    return { id, key };
  };
  const days = (job, window, day = 'null') => last(`select public.care_request_days_save(${q(job.id)},${quote(window)},${day})`);
  const rush = options => { const job = guest(options); days(job, 'rush'); return job; };
  const dispatch = job => JSON.parse(last(`select public.care_dispatch_job(${q(job.id)})`));
  const asked = job => sql(`select coalesce(string_agg(expert_id::text,',' order by expert_id),'') from public.care_technician_invitations where journey_id=${q(job.id)} and active`).split(',').filter(Boolean);
  const run = () => Number(last('select public.care_rush_run(200)'));
  const field = (job, columns) => sql(`select concat_ws(',',${columns}) from public.care_rush_jobs where request_id=${q(job.id)}`);
  const late = job => sql(`update public.care_rush_jobs set deadline=clock_timestamp()-interval '1 minute' where request_id=${q(job.id)}`);
  const price = { scope_summary: 'Repair: Front bumper.', total_price_cents: 50000 };
  const send = (who, job, times, key = randomUUID()) => JSON.parse(last(times
    ? `select public.care_technician_quote_with_times(${q(who.user)},${q(key)},${q(job.id)},${quote(JSON.stringify(price))}::jsonb,(${times}))`
    : `select public.care_technician_job_command(${q(who.user)},${q(key)},'quote',${q(job.id)},${quote(JSON.stringify(price))}::jsonb)`));
  const times = (...pairs) => `select jsonb_build_array(${pairs.map(([from, to]) => `jsonb_build_object('starts_at',${from},'ends_at',${to})`).join()})`;
  const quoted = id => JSON.parse(sql(`select jsonb_build_object('tech',technician_price_cents,'total',total_price_cents,'rush',rush_cents,'gst',rush_gst_cents) from public.care_reviewed_quotes where id=${q(id)}`));
  const state = job => sql(`select state from public.care_journeys where id=${q(job.id)}`);
  const choose = (job, quoteId) => last(`select public.care_journey_command('select_quote',${q(job.id)},null,${q(job.key)},gen_random_uuid(),${quote(JSON.stringify({ quote_id: quoteId, address: '1 Test Street' }))}::jsonb)`);
  const tapSql = (job, quoteId, from, key = randomUUID()) => `select public.care_choose_quote_time(${q(job.id)},null,${q(job.key)},${q(key)},${quote(JSON.stringify({ quote_id: quoteId, address: '1 Test Street' }))}::jsonb,${from})`;
  const open = id => JSON.parse(last(`select coalesce(jsonb_agg(to_jsonb(t)),'[]') from public.care_open_quote_times(array[${q(id)}]) t`));
  const base = careJobPrice(50000).total_cents;

  // ---- When the customer needs it. ----
  const today = "(clock_timestamp() at time zone 'Australia/Adelaide')::date";
  const week = guest();
  for (const [window, day] of [['week', `${today}-1`], ['week', `${today}+8`], ['fortnight', `${today}+15`], ['rush', today], ['soon', 'null']])
    refused(`select public.care_request_days_save(${q(week.id)},${quote(window)},${day})`, 'VALIDATION_FAILED');
  refused("select public.care_request_days_save(gen_random_uuid(),'week',null)", 'NOT_FOUND');
  days(week, 'week', `${today}+3`); days(week, 'fortnight');
  assert.equal(sql(`select time_window||','||(last_day=${today}+7)||','||(preferred_day=${today}+3) from public.care_request_days where request_id=${q(week.id)}`), 'week,true,true', 'the first answer stays');
  refused(`select public.care_request_days_save(${q(guest({ kind: 'cleaning' }).id)},'rush',null)`, 'VALIDATION_FAILED');

  // ---- No top technician nearby: everyone at once. ----
  const plain = [technician('rush-plain-1'), technician('rush-plain-2')];
  const ids = people => people.map(person => person.expert).sort();
  const alone = rush(); dispatch(alone);
  assert.deepEqual(asked(alone).sort(), ids(plain));
  assert.equal(field(alone, "everyone_at is not null,deadline=(select created_at from public.care_job_dispatches where request_id=care_rush_jobs.request_id)+interval '24 hours',technician_cents,gst_cents"), 't,t,8000,800');

  // ---- A top technician has the first hour, then everyone is asked, even when there is a price already. ----
  const star = technician('rush-star', { top: true });
  assert.equal(last(`select string_agg(t::text,',') from public.care_top_technicians(array[${[star, ...plain].map(person => q(person.expert))}]) t`), star.expert);
  const first = rush();
  assert.equal(dispatch(first).added, 1); assert.deepEqual(asked(first), [star.expert]);
  assert.equal(field(first, "top_until between clock_timestamp()+interval '59 minutes' and clock_timestamp()+interval '60 minutes',everyone_at is null"), 't,t');
  assert.equal(dispatch(first).added, 0, 'still their hour'); run(); assert.equal(asked(first).length, 1);
  send(star, first);
  sql(`update public.care_rush_jobs set top_until=clock_timestamp()-interval '1 second' where request_id=${q(first.id)}`);
  assert.ok(run() >= 1); assert.equal(dispatch(first).added, 2);
  assert.deepEqual(asked(first).sort(), ids([star, ...plain]));
  // They all said no: nobody waits for the hour to end.
  const declined = rush(); dispatch(declined);
  last(`select public.care_technician_job_command(${q(star.user)},gen_random_uuid(),'decline',${q(declined.id)},'{}')`);
  assert.equal(dispatch(declined).added, 2);
  // Any other job goes to everyone at once, as before.
  const normal = guest(); days(normal, 'flexible'); dispatch(normal);
  assert.equal(asked(normal).length, 3);

  // ---- A saved technician asked first has the same hour. ----
  const saved = rush();
  sql(`update public.care_job_dispatches set asked_first=${q(plain[0].expert)} where request_id=${q(saved.id)}`);
  assert.equal(dispatch(saved).status, 'first');
  assert.equal(sql(`select (d.asked_first_until=r.top_until)||','||(r.top_until<clock_timestamp()+interval '61 minutes') from public.care_job_dispatches d join public.care_rush_jobs r using(request_id) where request_id=${q(saved.id)}`), 'true,true');

  // ---- The price: the extra is on top, without a fee, and the technician's own price stays as it is. ----
  const [one, two] = plain;
  const dear = send(one, alone).quote_id;
  assert.deepEqual(quoted(dear), { tech: 50000, total: base + 8800, rush: 8000, gst: 800 });
  assert.deepEqual(quoted(send(one, normal).quote_id), { tech: 50000, total: base, rush: 0, gst: 0 });
  for (const wrong of ['rush_cents=0', 'total_price_cents=total_price_cents-1', 'rush_cents=0,rush_gst_cents=0', 'rush_cents=9000'])
    assert.throws(() => sql(`update public.care_reviewed_quotes set ${wrong} where id=${q(dear)}`), /INVALID_TRANSITION/);

  // ---- The customer takes it off. Only the customer. ----
  refused(`select public.care_rush_stop(${q(alone.id)},null,gen_random_uuid())`, 'NOT_FOUND');
  assert.equal(last(`select public.care_rush_stop(${q(alone.id)},null,${q(alone.key)})`), 't');
  assert.equal(last(`select public.care_rush_stop(${q(alone.id)},null,${q(alone.key)})`), 'f');
  assert.deepEqual(quoted(dear), { tech: 50000, total: base, rush: 0, gst: 0 });
  assert.equal(quoted(send(two, alone).quote_id).rush, 0);

  // ---- Times with a price. ----
  const job = guest(); dispatch(job);
  const key = randomUUID(), offered = times([tomorrowAt(9), tomorrowAt(12)], [tomorrowAt(33), tomorrowAt(36)]);
  const priced = send(one, job, offered, key);
  assert.equal(send(one, job, offered, key).replayed, true);
  assert.equal(open(priced.quote_id).length, 2);
  refused(`select public.care_technician_quote_with_times(${q(one.user)},gen_random_uuid(),${q(job.id)},${quote(JSON.stringify(price))}::jsonb,(${times([tomorrowAt(9), tomorrowAt(9)])}))`, 'VALIDATION_FAILED');
  refused(`select public.care_technician_quote_with_times(${q(one.user)},gen_random_uuid(),${q(job.id)},${quote(JSON.stringify(price))}::jsonb,(${times(...Array.from({ length: 4 }, (_, n) => [tomorrowAt(9 + n * 24), tomorrowAt(10 + n * 24)]))}))`, 'VALIDATION_FAILED');
  refused(tapSql(job, priced.quote_id, tomorrowAt(10)), 'SLOT_UNAVAILABLE');
  assert.equal(state(job), 'quotes_ready', 'nothing is half booked');
  // Two customers tap the same time of the same technician at once: one gets it, the other is free to choose again.
  const rival = guest(); dispatch(rival);
  const rivalQuote = send(one, rival, offered).quote_id, tap = randomUUID();
  const both = await Promise.all([result(service(tapSql(job, priced.quote_id, tomorrowAt(9), tap))), result(service(tapSql(rival, rivalQuote, tomorrowAt(9))))]);
  assert.equal(both.filter(each => each.error).length, 1); assert.match(both.find(each => each.error).output, /SLOT_UNAVAILABLE/);
  assert.deepEqual([state(job), state(rival)].sort(), ['quotes_ready', 'scheduled']);
  const won = state(job) === 'scheduled' ? job : rival, lost = won === job ? rival : job, lostQuote = won === job ? rivalQuote : priced.quote_id;
  assert.equal(open(lostQuote).length, 1, 'the time is gone from the other price');
  assert.equal(sql(`select starts_at=${tomorrowAt(9)} from public.care_journeys where id=${q(won.id)}`), 't');
  assert.equal(sql(`select count(*) from public.care_waits where journey_id=${q(won.id)} and kind='booking'`), '0');
  assert.equal(last(`select public.care_time_held_until(${q(won.id)}) > clock_timestamp()`), 't', 'held for an hour until it is paid (D-056)');
  if (won === job) assert.equal(JSON.parse(last(tapSql(job, priced.quote_id, tomorrowAt(9), tap))).replayed, true, 'sent twice, booked once');
  // A blocked day takes the time away too, and a time that was taken never stops a price.
  sql(`insert into public.care_technician_busy_times(id,expert_id,starts_at,ends_at) values(gen_random_uuid(),${q(one.expert)},${tomorrowAt(24)},${tomorrowAt(48)})`);
  assert.equal(open(lostQuote).length, 0);
  assert.equal(open(send(one, lost, offered).quote_id).length, 0);
  refused(tapSql(lost, lostQuote, tomorrowAt(33)), '');

  // ---- A time after the 24 hours takes the extra off. ----
  const later = rush(); dispatch(later); sql(`update public.care_rush_jobs set top_until=clock_timestamp() where request_id=${q(later.id)}`); dispatch(later);
  const laterQuote = send(two, later, times([at(30), at(33)])).quote_id;
  assert.equal(quoted(laterQuote).rush, 8000);
  const laterAt = open(laterQuote)[0].starts_at;
  last(tapSql(later, laterQuote, `${quote(laterAt)}::timestamptz`));
  assert.equal(field(later, 'status,ended_reason'), 'ended,later_time'); assert.equal(quoted(laterQuote).total, base);

  // ---- Paid in time. ----
  let hour = 2;
  const booked = who => {
    const made = rush(); dispatch(made); sql(`update public.care_rush_jobs set top_until=clock_timestamp() where request_id=${q(made.id)}`); dispatch(made);
    const from = hour; hour += 2;
    const id = send(who, made, times([at(from), at(from + 1)])).quote_id;
    last(tapSql(made, id, `${quote(open(id)[0].starts_at)}::timestamptz`));
    return { ...made, quoteId: id };
  };
  const pay = made => {
    const cents = Number(last(`select amount_cents from public.care_payment_start(${q(made.id)})`));
    sql(`update public.care_payments set status='held',stripe_checkout_session_id=${quote(`cs_test_${made.id.replaceAll('-', '')}`)},stripe_payment_intent_id=${quote(`pi_${made.id.replaceAll('-', '')}`)},held_at=clock_timestamp() where journey_id=${q(made.id)}`);
    return cents;
  };
  const start = made => sql(`update public.care_journeys set arrival_evidence='[{}]',state='in_progress' where id=${q(made.id)}`);
  const finish = (made, who) => sql(`update public.care_journeys set state='completed',completion_evidence='[{}]' where id=${q(made.id)};update public.care_journeys set completion_review_state='confirmed' where id=${q(made.id)};
    insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(made.id)},jsonb_build_object('expert_id',${quote(who.expert)}::text));
    insert into public.care_journey_events(journey_id,type,occurred_at) values(${q(made.id)},'completion_confirmed',now());`);
  const payout = made => sql(`select coalesce(amount_cents::text,blocked) from public.care_payout_prepare(${q(made.id)})`);
  const invoice = made => { last("select public.care_issue_invoices('Example Pty Ltd','51 824 753 556',true,200)"); const row = sql(`select to_jsonb(i) from public.care_invoices i where journey_id=${q(made.id)}`); return row ? JSON.parse(row) : null; };
  sql(`select public.care_payout_account_save(${q(two.expert)},'acct_rushtwo',true),public.care_payout_account_set_enabled('acct_rushtwo',true)`);

  const good = booked(two);
  assert.equal(state(good), 'scheduled'); assert.equal(field(good, 'status'), 'active');
  assert.equal(pay(good), base + 8800);
  start(good); late(good); run();
  assert.equal(field(good, 'status,refund_status is null'), 'active,t', 'started in time, so it stays');
  finish(good, two);
  assert.equal(payout(good), '63800', 'the technician gets $500 and $80, with GST on both');
  assert.equal(sql(`select technician_price_cents||','||gst_cents from public.care_payouts where journey_id=${q(good.id)}`), '58000,5800');
  const bill = invoice(good);
  assert.equal(bill.document.total_cents, base + 8800); assert.match(bill.document.lines[0].description, /Includes the 24-hour service\.$/); invoiceView(bill);

  // ---- Paid, but the work starts too late: the extra goes back and isn't paid out. ----
  const missed = booked(two); pay(missed); late(missed); start(missed);
  assert.equal(field(missed, 'status,ended_reason,refund_status'), 'ended,too_late,due');
  assert.equal(quoted(missed.quoteId).total, base);
  const refunds = () => JSON.parse(last(`select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.care_rush_refunds(50) r`));
  const due = refunds().find(row => row.journey_id === missed.id);
  assert.equal(due.amount_cents, 8800);
  finish(missed, two);
  assert.equal(invoice(missed), null, 'the invoice waits for the refund');
  last(`select public.care_rush_refund_save(${q(missed.id)},'re_rush1','pending')`);
  assert.equal(refunds().find(row => row.journey_id === missed.id).refund_id, 're_rush1');
  assert.equal(last(`select public.care_refund_sync(${quote(due.payment_intent)},'[{"id":"re_rush1","status":"succeeded","amount":8800,"attempt":null}]')`), 'partial');
  last(`select public.care_rush_refund_save(${q(missed.id)},'re_rush1','done')`);
  assert.equal(refunds().filter(row => row.journey_id === missed.id).length, 0);
  assert.equal(payout(missed), '55000');
  const reduced = invoice(missed);
  assert.equal(reduced.document.total_cents, base); assert.equal(reduced.document.card_cents, base); assert.doesNotMatch(reduced.document.lines[0].description, /24-hour/); invoiceView(reduced);

  // ---- Nobody starts at all: the schedule ends it. An open card form keeps its price until it is paid. ----
  const open24 = booked(two); last(`select * from public.care_payment_start(${q(open24.id)})`);
  sql(`update public.care_payments set stripe_checkout_session_id='cs_test_rushopen' where journey_id=${q(open24.id)}`);
  late(open24); run(); assert.equal(field(open24, 'status'), 'active');
  assert.equal(last(`select public.care_rush_settle(${q(open24.id)},true)`), 't');
  assert.equal(last(`select amount_cents from public.care_payment_start(${q(open24.id)})`), String(base));
  const idle = booked(two); pay(idle); late(idle); run();
  assert.equal(field(idle, 'refund_status'), 'due');
  last(`select public.care_rush_refund_save(${q(idle.id)},null,'staff')`);
  assert.equal(field(idle, 'refund_status'), 'staff');
  // A voucher paid nearly everything: the card can't give back $88, so a person looks at it.
  const voucher = booked(two); pay(voucher);
  sql(`update public.care_payments set amount_cents=5000,credit_cents=${base + 3800} where journey_id=${q(voucher.id)}`); late(voucher); run();
  assert.equal(field(voucher, 'refund_status'), 'staff');
  const waiting = rush(); dispatch(waiting); late(waiting); run();
  assert.equal(field(waiting, 'ended_reason,refund_status is null'), 'too_late,t');
}

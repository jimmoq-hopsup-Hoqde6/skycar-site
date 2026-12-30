import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { publishAvailability, weekOf } from './availability-fixture.mjs';

// 20270206090000_care_cleaning_plans.sql (D-042): a clean repeated every 2 or 4 weeks, booked and paid visit by visit.
export async function verifyCleaningPlans({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const json = statement => JSON.parse(last(statement) || 'null');
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const HOME = '5171', WEEK = 7 * 86400000;
  sql("update public.care_job_dispatches set status='closed'");

  for (const role of ['anon', 'authenticated']) {
    for (const table of ['care_cleaning_plans', 'care_cleaning_plan_visits']) assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'care_cleaning_p%' and has_function_privilege('${role}',oid,'execute')`), '0');
  }

  const user = randomUUID(), expert = randomUUID();
  sql(`insert into auth.users(id,email) values(${q(user)},'plan-cleaner@example.com');
    insert into public.user_roles(user_id,role) values(${q(user)},'technician');
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
      values(${q(expert)},'plan-cleaner','Synthetic cleaner',array['cleaning'],array['${HOME}'],current_date+90,true,array['cleaning']);
    insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
  sql(publishAvailability(quote, user, weekOf('08:00', '17:00')));
  // Seven packages in three sizes fit on one list; more is refused.
  const all = ['exterior', 'basic_interior', 'inside_out', 'deep_interior', 'exterior_detail', 'full_detail', 'pre_sale'].flatMap(pack => ['small', 'medium', 'large'].map(size => ({ package: pack, size, price_cents: 7200, minutes: 60 })));
  assert.equal(json(`select public.care_technician_cleaning_prices(${q(user)},${quote(JSON.stringify(all))}::jsonb)`).prices.length, 21);
  reject(`select public.care_technician_cleaning_prices(${q(user)},${quote(JSON.stringify([...all, all[0]]))}::jsonb)`, 'VALIDATION_FAILED');

  const guest = email => {
    const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('d',64),
      ${quote(JSON.stringify({ name: 'Plan Guest', email, phone: '0400000000', suburb: 'Synthetic', postcode: HOME, vehicle: 'Synthetic Mazda', service: 'cleaning', description: 'Basic interior clean.', preferred_window: 'flexible', consent: true }))})`);
    return { id, key };
  };
  const as = who => `${q(who.id)},null,${q(who.key)}`;
  const choose = (who, pack = 'basic_interior') => last(`select public.care_cleaning_choose(${as(who)},${quote(pack)},'medium','Synthetic scope of the clean')`);
  const plan = (who, action, weeks = null) => `select public.care_cleaning_plan_command(${as(who)},${quote(action)},${weeks})`;
  const view = who => json(`select public.care_cleaning_plan(${q(who.id)})`);
  const source = who => `select public.care_cleaning_plan_source(${as(who)})`;
  const opened = (id, who) => `select public.care_cleaning_plan_opened(${q(id)},${q(who.id)})`;
  const book = who => {
    last(`select public.care_dispatch_job(${q(who.id)})`); last(`select public.care_cleaning_refresh(${q(who.id)})`);
    const id = sql(`select id from public.care_reviewed_quotes where journey_id=${q(who.id)} and status='issued'`);
    const at = json(`select public.care_cleaning_times(${as(who)},${q(id)})`)[2];
    last(`select public.care_cleaning_book(${as(who)},gen_random_uuid(),${q(id)},${quote(at)}::timestamptz,'1 Synthetic Street')`);
    return Date.parse(at);
  };
  const pay = who => {
    const payment = json(`select to_jsonb(p) from public.care_payment_start(${q(who.id)}) p`), session = `cs_test_${who.id.replaceAll('-', '')}`;
    last(`select public.care_payment_attach_session(${q(payment.payment_id)},${quote(session)})`);
    assert.equal(last(`select public.care_payment_mark_held(${q(payment.payment_id)},${quote(session)},${quote(`pi_${who.id.replaceAll('-', '')}`)},${payment.amount_cents},'aud')`), 'held');
  };
  const adelaide = time => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(time);

  // ---- Chosen before booking; only regular cleans repeat; only the customer. ----
  const first = guest('plan.guest@example.com');
  reject(plan(first, 'repeat', 2), 'VALIDATION_FAILED');
  choose(first, 'full_detail'); reject(plan(first, 'repeat', 2), 'VALIDATION_FAILED');
  choose(first); last(plan(first, 'repeat', 2)); last(plan(first, 'repeat')); last(plan(first, 'repeat', 2));
  for (const bad of [plan(first, 'repeat', 3), plan(first, 'start'), plan(first, 'charge', 2)]) reject(bad, 'VALIDATION_FAILED');
  reject(plan({ ...first, key: randomUUID() }, 'repeat', 2), 'NOT_FOUND');
  for (const early of [plan(first, 'start', 2), plan(first, 'skip'), plan(first, 'stop'), source(first)]) reject(early, 'INVALID_TRANSITION');
  const at = book(first);
  assert.equal(view(first), null, 'nothing starts before the first clean is paid');
  pay(first);
  const started = view(first);
  assert.deepEqual([started.every_weeks, started.active, started.latest, started.next_visit, started.expert_id, started.address], [2, true, true, null, expert, '1 Synthetic Street']);
  assert.equal(adelaide(Date.parse(started.next_at)), adelaide(at), 'the same weekday and time');
  assert.ok(Math.abs(Date.parse(started.next_at) - at - 2 * WEEK) <= 3600000);

  // ---- Skip, change, stop and start again. ----
  assert.ok(Math.abs(Date.parse(json(plan(first, 'skip')).next_at) - at - 4 * WEEK) <= 3600000);
  assert.ok(Math.abs(Date.parse(json(plan(first, 'start', 4)).next_at) - at - 4 * WEEK) <= 3600000, 'a new rhythm starts from the last visit');
  assert.equal(json(plan(first, 'stop')).active, false);
  reject(source(first), 'INVALID_TRANSITION'); reject(plan(first, 'skip'), 'INVALID_TRANSITION');
  assert.equal(json(plan(first, 'start', 2)).active, true);

  // ---- One reminder for each visit, a week before. ----
  const due = () => JSON.parse(sql(service('select coalesce(jsonb_agg(to_jsonb(d)),\'[]\') from public.care_cleaning_plans_due() d')).split('\n').filter(Boolean).at(-1)).filter(d => d.journey_id === first.id);
  assert.deepEqual(due(), [], 'too early');
  const shift = days => sql(`update public.care_journeys set starts_at=starts_at-interval '${days} days', ends_at=ends_at-interval '${days} days' where id=${q(first.id)}`);
  shift(9);
  const [reminder] = due();
  assert.equal(reminder.email, 'plan.guest@example.com');
  last(`select public.care_cleaning_plan_reminded(${q(reminder.plan_id)},${quote(reminder.next_at)}::timestamptz)`);
  assert.deepEqual(due(), [], 'reminded once');
  last(plan(first, 'stop')); assert.deepEqual(due(), []); last(plan(first, 'start', 2));

  // ---- The next visit is one request, however often it is asked for, and becomes the latest once paid. ----
  const from = json(source(first));
  assert.deepEqual([from.existing, from.package, from.size, from.payload.email, Number(from.visits)], [null, 'basic_interior', 'medium', 'plan.guest@example.com', 1]);
  const second = guest('plan.guest@example.com');
  choose(second);
  const both = await Promise.all([1, 2].map(() => result(service(opened(from.plan_id, second)))));
  assert.ok(both.every(r => !r.error));
  assert.equal(json(source(first)).existing, second.id);
  assert.equal(json(source(first)).existing_key, second.key);
  assert.equal(view(first).next_visit, second.id);
  assert.deepEqual([view(second).latest, view(second).last_visit], [false, first.id]);
  const next = book(second); pay(second);
  assert.deepEqual([view(second).latest, view(second).next_visit, view(first).latest, view(first).last_visit], [true, null, false, second.id]);
  assert.ok(Math.abs(Date.parse(view(first).next_at) - next - 2 * WEEK) <= 3600000);
  assert.equal(sql(`select count(*) from public.care_cleaning_plans p join public.care_cleaning_plan_visits v on v.plan_id=p.id where v.request_id=${q(first.id)}`), '1');

  // A next visit the customer cancelled can be asked for again.
  const third = guest('plan.guest@example.com'); choose(third); last(opened(from.plan_id, third)); last(`select public.care_dispatch_job(${q(third.id)})`);
  sql(`update public.care_journeys set state='cancelled' where id=${q(third.id)}`);
  assert.equal(json(source(second)).existing, null);

  // ---- Paid once without a plan: it can still be made regular afterwards, unless it is a detail. ----
  const once = guest('plan.once@example.com'); choose(once); book(once); reject(plan(once, 'start', 4), 'INVALID_TRANSITION'); pay(once);
  assert.equal(view(once), null);
  assert.equal(json(plan(once, 'start', 4)).every_weeks, 4);
  const sale = guest('plan.sale@example.com'); choose(sale, 'pre_sale'); book(sale); pay(sale);
  reject(plan(sale, 'start', 4), 'INVALID_TRANSITION');
}

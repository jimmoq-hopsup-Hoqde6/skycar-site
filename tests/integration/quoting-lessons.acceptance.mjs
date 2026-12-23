import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// What the AI quoting service learns from, and what must never leave Skycar (#204).
export function verifyQuotingLessons({ sql, quote }) {
  const key = () => quote(randomUUID());
  const service = statement => `begin; set local role service_role; ${statement}; commit;`;
  const reject = (statement, code) => assert.throws(() => sql(statement), error => error.message.includes(code), code);
  const fn = 'public.care_quoting_lessons(text,integer)';
  assert.equal(sql(`select string_agg(has_function_privilege(r, '${fn}', 'execute')::text, ',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true');
  for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete']) {
    assert.equal(sql(`select has_table_privilege('${role}', 'public.care_onsite_prices', '${action}')`), 'f');
  }
  assert.equal(sql(`select string_agg(has_table_privilege('service_role', 'public.care_onsite_prices', a)::text, ',' order by a) from unnest(array['delete','insert','select','update']) a`), 'false,true,true,false');
  assert.equal(sql(`select relrowsecurity from pg_class where oid = 'public.care_onsite_prices'::regclass`), 't');

  const [job, first, second] = [key(), key(), key()];
  const [replaced, picked, passed] = [key(), key(), key()];
  const secret = ['Zephyrine Quill', '0400 111 222', 'zq@example.com', '9 Hidden Lane', 'S123ABC', 'Mazda', '"5083"', 'Secret studio', 'Ask for Zephyrine'];
  const contact = JSON.stringify({ name: secret[0], phone: secret[1], email: secret[2], address: secret[3], vehicle: `Mazda ${secret[4]}`, description: secret[8], service: 'repair', postcode: '5083' });
  const row = (id, expert, price, status, minutes) => `(${id},${job},${expert},'Secret studio','Repairer','Ask for Zephyrine',${price},'${status}',now()+interval '1 day',now()+interval '2 days',now()+interval '3 days',now()-interval '${minutes} minutes')`;
  sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${job},${key()},repeat('e',64),${quote(contact)});
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      select e,'Secret studio','Synthetic repairer',array['repair'],array['5083'],current_date+30 from unnest(array[${first},${second}]::uuid[]) e;
    insert into public.care_journeys(id,guest_request_id,state,customer_details,created_at) values(${job},${job},'quotes_ready',${quote(contact)},'2026-12-31T20:00:00Z');
    insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at,created_at)
      values ${row(replaced, first, 60000, 'superseded', 9)}, ${row(picked, first, 90000, 'selected', 5)}, ${row(passed, second, 58000, 'superseded', 7)}`);
  const areas = '[{"panel":"left-guard","parts":["left-guard"],"damage":"dent","photos":2,"note":"Ask for Zephyrine"}]';
  const estimate = '{"basis":"technician","source":"service","status":"estimated","pricing_version":"v1","low_cents":54500,"high_cents":63600,"lines":[{"note":"Ask for Zephyrine"}]}';

  // The selected damage is kept even when there was no estimate.
  const page = (after, limit) => JSON.parse(sql(service(`select public.care_quoting_lessons(${after},${limit})`)));
  // Earlier tests leave many jobs behind, so always read to the end.
  const lessons = (limit = 200) => {
    const all = [];
    for (let next = page('null', limit); next.length; next = page(quote(next.at(-1).lesson_id), limit)) all.push(...next);
    return all;
  };
  const id = sql(`select left(encode(sha256(convert_to('skycar-lesson:'||${job},'UTF8')),'hex'),32)`);
  const lesson = () => lessons().find(item => item.lesson_id === id);
  sql(service(`insert into public.care_request_estimates(request_id,areas) values(${job},'${areas}')`));
  assert.deepEqual([lesson().estimate, lesson().areas, lesson().outcome], [null, [{ panel: 'left-guard', parts: ['left-guard'], damage: 'dent', photos: 2 }], 'open']);
  sql(`update public.care_request_estimates set estimate='${estimate}' where request_id=${job}`);

  const decide = (id, code, decision = 'changed') => service(`insert into public.care_quote_estimate_decisions(quote_id,decision,reason,reason_code) values(${id},'${decision}','Ask for Zephyrine',${code})`);
  reject(decide(picked, "'rust'"), 'check constraint');
  reject(decide(picked, "'other'", 'confirmed'), 'check constraint');
  sql(decide(picked, "'more_damage'"));
  sql(decide(replaced, 'null', 'confirmed'));
  const onsite = (price, code) => service(`insert into public.care_onsite_prices(journey_id,price_cents,reason_code,reason) values(${job},${price},${code},'Ask for Zephyrine') on conflict (journey_id) do nothing`);
  reject(onsite(0, "'other'"), 'check constraint');
  reject(onsite(100, "'rust'"), 'check constraint');
  reject(onsite(100, 'null'), 'null value');
  sql(onsite(95000, "'more_panels'"));
  sql(onsite(1, "'other'"));

  sql(`update public.care_journeys set state='completed',selected_quote_id=${picked},expert_id=${first} where id=${job};
    update public.care_journeys set completion_review_state='confirmed' where id=${job};
    insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
      select ${job},id,total_price_cents,'held','cs_test_lesson','pi_lesson',now() from public.care_reviewed_quotes where id=${picked}`);
  assert.deepEqual(lesson(), {
    lesson_id: id, month: '2027-01',
    areas: [{ panel: 'left-guard', parts: ['left-guard'], damage: 'dent', photos: 2 }],
    estimate: { source: 'service', status: 'estimated', pricing_version: 'v1', low_cents: 54500, high_cents: 63600 },
    quotes: [
      { price_cents: 58000, answer: null, reason: null, picked: false, replaced: false },
      { price_cents: 60000, answer: 'confirmed', reason: null, picked: false, replaced: true },
      { price_cents: 90000, answer: 'changed', reason: 'more_damage', picked: true, replaced: false },
    ],
    onsite: { price_cents: 95000, reason: 'more_panels' },
    outcome: 'completed', customer_confirmed: true, customer_paid_cents: 113850,
  });

  // Nothing that points to a person, car, place or technician, in any record.
  const text = JSON.stringify(lessons());
  for (const word of [...secret, ...[job, first, second, picked].map(value => value.slice(1, -1))]) assert.equal(text.includes(word), false, word);

  // The money follows a refund, and pages never repeat or skip a job.
  sql(`update public.care_payments set partial_refunded_cents=13850,partial_refund_noted_at=now() where journey_id=${job}`);
  assert.equal(lesson().customer_paid_cents, 100000);
  const all = lessons().map(item => item.lesson_id), paged = lessons(50).map(item => item.lesson_id);
  assert.ok(all.length > 50);
  assert.deepEqual(paged, all);
  assert.deepEqual(all, [...new Set(all)].sort());
  for (const cleaning of sql(`select left(encode(sha256(convert_to('skycar-lesson:'||j.id::text,'UTF8')),'hex'),32) from public.care_journeys j join public.care_guest_requests g on g.id=j.id where g.payload->>'service'='cleaning'`).split('\n').filter(Boolean)) {
    assert.equal(all.includes(cleaning), false);
  }
}

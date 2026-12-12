import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {careJobPrice} from '../../src/domain/care/pricing.mjs';

// 20261209090000_care_quote_pricing.sql (D-011). Disposable database only.
export async function verifyCareQuotePricing({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };

  // ---- 1. The SQL calculation matches the application calculation exactly. ----------------------------
  for (const price of [1, 2, 3, 7, 33, 99, 101, 110, 12345, 20000, 49500, 99999, 2500033, 78999999, 79000000]) {
    const app = careJobPrice(price);
    equal(sql(`select concat_ws(',',service_fee_cents,gst_cents,total_cents) from public.care_job_price(${price})`),
      [app.service_fee_cents, app.gst_cents, app.total_cents].join(','), `care_job_price(${price}) matches pricing.mjs`);
  }

  // ---- 2. API roles cannot call the pricing functions directly. ----------------------------------------
  equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.care_job_price(integer)','execute')::text,',' order by r)
    from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:false');

  // ---- 3. A new quote stores the technician's price and the customer's single total. ------------------
  const expert = randomUUID(), guest = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
       values(${quote(expert)},'Pricing expert','Synthetic pricing specialist',array['repair'],array['5000'],'2030-12-31');
     insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(guest)},gen_random_uuid(),${quote('c'.repeat(64))},
       ${quote(JSON.stringify({name:'Pricing Owner',phone:'0400000000',postcode:'5000',suburb:'Adelaide',vehicle:'Synthetic Corolla',service:'repair',description:'A synthetic pricing scratch'}))}::jsonb);
     insert into public.care_journeys(id,guest_request_id,state) values(${quote(guest)},${quote(guest)},'quotes_ready');`);
  const insert = (columns, values) => sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,expires_at,starts_at,ends_at,${columns})
    values(${quote(guest)},${quote(expert)},'Pricing expert','Synthetic','Synthetic pricing quote',clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '3 hours',${values}) returning id`).split('\n')[0];
  const row = id => sql(`select concat_ws(',',technician_price_cents,service_fee_cents,gst_cents,total_price_cents) from public.care_reviewed_quotes where id=${quote(id)}::uuid`);
  const priced = insert('total_price_cents', '20000');
  equal(row(priced), '20000,3000,2300,25300', 'technician $200 is stored with a $253 customer total');

  // ---- 4. Callers cannot supply their own breakdown or exceed the technician price cap. ----------------
  fails(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,expires_at,starts_at,ends_at,total_price_cents,technician_price_cents)
    values(${quote(guest)},${quote(expert)},'x','x','Synthetic pricing quote',clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '3 hours',20000,20000)`, 'VALIDATION_FAILED', 'supplied breakdown is rejected');
  fails(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,expires_at,starts_at,ends_at,total_price_cents)
    values(${quote(guest)},${quote(expert)},'x','x','Synthetic pricing quote',clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '3 hours',79000001)`, 'VALIDATION_FAILED', 'price above the cap is rejected');
  // ---- 5. Prices are fixed once issued; status changes still work. --------------------------------------
  fails(`update public.care_reviewed_quotes set total_price_cents=1 where id=${quote(priced)}::uuid`, 'INVALID_TRANSITION', 'total cannot change');
  fails(`update public.care_reviewed_quotes set technician_price_cents=19000 where id=${quote(priced)}::uuid`, 'INVALID_TRANSITION', 'technician price cannot change');
  sql(`update public.care_reviewed_quotes set status='withdrawn' where id=${quote(priced)}::uuid`);
  equal(sql(`select status||','||total_price_cents from public.care_reviewed_quotes where id=${quote(priced)}::uuid`), 'withdrawn,25300', 'status updates keep the price');

  // Only one current quote per expert is allowed, so the cap check runs after the first is withdrawn.
  const capped = insert('total_price_cents', '79000000');
  equal(row(capped), '79000000,11850000,9085000,99935000', 'the cap still fits the quote total limit');
  sql(`update public.care_reviewed_quotes set status='withdrawn' where id=${quote(capped)}::uuid`);

  // ---- 6. A quote issued before this migration keeps its original total and no breakdown. -------------
  sql(`alter table public.care_reviewed_quotes disable trigger care_reviewed_quote_apply_pricing`);
  const legacy = insert('total_price_cents', '49500');
  sql(`alter table public.care_reviewed_quotes enable trigger care_reviewed_quote_apply_pricing`);
  equal(row(legacy), '49500', 'legacy quote keeps its total with an empty breakdown');
  fails(`update public.care_reviewed_quotes set technician_price_cents=49500 where id=${quote(legacy)}::uuid`, 'INVALID_TRANSITION', 'legacy quote cannot be repriced');

  assert.ok(checks >= 25, `expected the pricing acceptance checks to run (${checks})`);
  return checks;
}

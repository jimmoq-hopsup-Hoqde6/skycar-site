import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// The AI estimate kept with a request, and the technician's answer to it (#203).
export function verifyRequestEstimates({ sql, quote }) {
  const key = () => quote(randomUUID());
  const service = statement => `begin; set local role service_role; ${statement}; commit;`;
  const reject = (statement, code) => assert.throws(() => sql(statement), error => error.message.includes(code), code);
  for (const table of ['care_request_estimates', 'care_quote_estimate_decisions']) {
    for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete']) {
      assert.equal(sql(`select has_table_privilege('${role}', 'public.${table}', '${action}')`), 'f');
    }
    assert.equal(sql(`select string_agg(has_table_privilege('service_role', 'public.${table}', a)::text, ',' order by a) from unnest(array['delete','insert','select','update']) a`), 'false,true,true,false');
    assert.equal(sql(`select relrowsecurity from pg_class where oid = 'public.${table}'::regclass`), 't');
  }

  const [request, expert, proposal] = [key(), key(), key()];
  sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload)
    values(${request},${key()},repeat('e',64),'{"name":"Test","vehicle":"Synthetic Mazda","service":"repair","postcode":"5000"}');
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      values(${expert},'Estimate studio','Synthetic repairer',array['repair'],array['5000'],current_date+30);
    insert into public.care_journeys(id,guest_request_id,state,customer_details) values(${request},${request},'quotes_ready','{"postcode":"5000"}');
    insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      values(${proposal},${request},${expert},'Estimate studio','Repairer','Bumper scratch repair',20000,'issued',now()+interval '1 day',now()+interval '2 days',now()+interval '3 days')`);

  const areas = '[{"panel":"left-guard","parts":["left-guard"],"damage":"dent","photos":1}]';
  const save = (estimate, list = areas) => service(`insert into public.care_request_estimates(request_id,areas,estimate) values(${request},'${list}','${estimate}') on conflict (request_id) do nothing`);
  reject(save('{"basis":"customer_total"}'), 'check constraint');
  reject(save('{}', '[]'), 'check constraint');
  sql(save('{"basis":"technician","low_cents":1}'));
  sql(save('{"basis":"technician","low_cents":2}'));
  assert.equal(sql(`select estimate->>'low_cents' from public.care_request_estimates where request_id=${request}`), '1');

  const answer = (decision, reason) => service(`insert into public.care_quote_estimate_decisions(quote_id,decision,reason) values(${proposal},'${decision}',${reason})`);
  reject(answer('changed', 'null'), 'check constraint');
  reject(answer('ignored', "'long enough'"), 'check constraint');
  sql(answer('changed', "'Dent is deeper than it looks'")); // saved before reason codes existed
  assert.equal(sql(`select decision from public.care_quote_estimate_decisions where quote_id=${proposal}`), 'changed');
}

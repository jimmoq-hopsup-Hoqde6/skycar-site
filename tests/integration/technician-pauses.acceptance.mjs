import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readPauses } from '../../src/domain/operations/technician-pause.mjs';

// 20270301100000_care_technician_pauses.sql: staff pause a technician with a reason, see their booked jobs, and can undo it.
export function verifyTechnicianPauses({ sql, quote }) {
  const q = value => value ? `${quote(value)}::uuid` : 'null';
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const json = statement => JSON.parse(sql(service(statement)).split('\n').filter(Boolean).at(-1));
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(sql(`select has_table_privilege('${role}','public.care_technician_pauses','select')`), 'f');
  for (const role of ['anon', 'authenticated']) assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
    and (p.proname like 'care_technician_pause%' or p.proname in ('care_expert_is_paused','care_invitation_needs_unpaused','care_quote_needs_unpaused')) and has_function_privilege('${role}',p.oid,'execute')`), '0');
  // The patched rule still has every condition it had.
  const rule = sql(`select prosrc from pg_proc where oid='public.care_expert_can_be_asked(uuid,text,text,uuid,text[])'::regprocedure`);
  for (const part of ['not public.care_expert_is_paused(p_expert)', 'care_expert_has_photo', 'care_expert_may_get_jobs', 'care_expert_fits_job']) assert.ok(rule.includes(part), part);

  sql('alter table auth.users add column if not exists email text');
  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${q(id)});delete from public.user_roles where user_id=${q(id)};insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const technician = name => { const expert = randomUUID(), user = person('technician');
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},${quote(name)},'Synthetic paused technician',array['repair'],array['5177'],current_date+60);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`); return { expert, user }; };
  const admin = person('admin'), one = technician('Pause Repairs'), two = technician('Pause Dents');
  const job = (state, expert = null) => { const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('e',64),'{"name":"Pause Guest","service":"repair","postcode":"5177","description":"Scratch"}');
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at) values(${q(id)},${q(id)},${quote(state)},'{"name":"Pause Guest","postcode":"5177"}',${q(expert)},${expert ? "now()+interval '1 day',now()+interval '26 hours'" : 'null,null'})`);
    return id; };
  const invite = (id, who) => sql(`insert into public.care_technician_invitations(journey_id,expert_id) values(${q(id)},${q(who.expert)})`);
  const price = (id, who) => service(`select public.care_technician_job_command(${q(who.user)},gen_random_uuid(),'quote',${q(id)},'{"scope_summary":"Repair the scratch","total_price_cents":42000}')`);
  const set = (actor, who, paused, reason = null) => `select public.care_technician_pause_set(${q(actor)},${q(who.expert)},${paused},${reason === null ? 'null' : quote(reason)})`;
  const mine = (data, who = one) => readPauses(data).find(item => item.expert_id === who.expert);
  const quotes = id => sql(`select coalesce(string_agg(status,',' order by status),'') from public.care_reviewed_quotes where journey_id=${q(id)}`);
  const state = id => sql(`select state from public.care_journeys where id=${q(id)}`);

  // Everything a new job needs, so the pause alone decides below.
  sql(`alter table public.care_technician_invitations disable trigger care_invitation_needs_photo`);
  try {
    const priced = job('review'), shared = job('review'), asked = job('review'), booked = job('scheduled', one.expert), finished = job('completed', one.expert);
    for (const id of [priced, shared, asked]) invite(id, one);
    invite(shared, two);
    sql(price(priced, one)); sql(price(shared, one)); sql(price(shared, two));

    for (const who of [one.user, null]) { reject(set(who, one, true, 'Because.'), 'FORBIDDEN'); reject(`select public.care_technician_pause_list(${q(who)})`, 'FORBIDDEN'); }
    reject(set(admin, one, true), 'VALIDATION_FAILED'); reject(set(admin, one, true, '  '), 'VALIDATION_FAILED'); reject(set(admin, one, false, 'Why'), 'VALIDATION_FAILED');
    reject(set(admin, { expert: randomUUID() }, true, 'Because.'), 'NOT_FOUND');

    const paused = mine(json(set(admin, one, true, ' Shouted at a customer. ')));
    assert.equal(paused.paused.reason, 'Shouted at a customer.');
    assert.deepEqual(paused.jobs.map(item => [item.request_id, item.customer, item.state]), [[booked, 'Pause Guest', 'scheduled']], 'finished jobs are not affected');
    assert.equal(state(booked), 'scheduled', 'a booked job is never cancelled by itself');
    assert.deepEqual([quotes(priced), state(priced)], ['withdrawn', 'review']);
    assert.deepEqual([quotes(shared), state(shared)], ['issued,withdrawn', 'quotes_ready'], 'the other technician’s price stays');
    assert.equal(mine(json(set(admin, one, true, 'Again.'))).paused.reason, 'Shouted at a customer.', 'the first reason stays');

    // No way to a new job: sent by hand, priced, or written by staff.
    const fresh = job('review');
    assert.throws(() => invite(fresh, one), /TECHNICIAN_PAUSED/); invite(fresh, two);
    assert.throws(() => sql(price(asked, one)), /NOT_FOUND/);
    assert.throws(() => sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,expires_at) values(${q(fresh)},${q(one.expert)},'Pause Repairs','Synthetic','Synthetic staff quote',100,now()+interval '1 day')`), /EXPERT_UNAVAILABLE/);
    assert.equal(sql(`select public.care_expert_can_be_asked(${q(one.expert)},'repair','5177',null,null)`), 'f');
    assert.deepEqual(json(`select public.care_technician_pause_own(${q(one.user)})`), { paused: true });
    assert.deepEqual(json(`select public.care_technician_pause_own(${q(two.user)})`), { paused: false });
    // They can still open and finish what is booked.
    assert.equal(sql(`select count(*) from public.care_technician_accounts a join public.care_experts e on e.id=a.expert_id where a.user_id=${q(one.user)} and a.active and e.active`), '1');

    // Undone: open requests come back, a closed one doesn't, and the record says who and why.
    sql(`update public.care_journeys set state='cancelled' where id=${q(asked)}`);
    const back = mine(json(set(admin, one, false)));
    assert.equal(back.paused, null);
    assert.deepEqual([back.before.length, back.before[0].reason], [1, 'Shouted at a customer.']);
    assert.equal(sql(`select count(*) from public.care_technician_invitations where expert_id=${q(one.expert)} and active and journey_id in (${q(priced)},${q(shared)})`), '2');
    assert.equal(sql(`select active from public.care_technician_invitations where expert_id=${q(one.expert)} and journey_id=${q(asked)}`), 'f');
    sql(price(priced, one)); assert.equal(state(priced), 'quotes_ready');
    json(set(admin, one, false));
    assert.equal(sql(`select string_agg(action,',' order by id) from public.audit_events where resource_id=${quote(one.expert)} and action like 'care.technician_%paused' and actor_user_id=${q(admin)}`), 'care.technician_paused,care.technician_unpaused');
  } finally { sql(`alter table public.care_technician_invitations enable trigger care_invitation_needs_photo`); }
}

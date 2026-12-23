import { ARRIVAL_EVIDENCE } from './arrival-photos.acceptance.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 20261214090000_care_refund_hardening.sql and 20261215090000_care_refund_reconciliation.sql (reviews of #197).
// Disposable database only.
export async function verifyCareRefundHardening({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };
  const service = s => `begin;set local role service_role;${s};commit;`;

  const admin = randomUUID(), tech = randomUUID(), expert = randomUUID(), run = randomUUID().replaceAll('-', '').slice(0, 10);
  sql(`insert into auth.users(id) values(${quote(admin)}),(${quote(tech)});
     insert into public.user_roles(user_id,role) values(${quote(admin)},'admin'),(${quote(tech)},'technician') on conflict do nothing;
     insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
       values(${quote(expert)},'Hardening expert','Synthetic hardening specialist',array['repair'],array['5000'],'2030-12-31');
     insert into public.care_technician_accounts(expert_id,user_id) values(${quote(expert)},${quote(tech)});
     select * from public.care_payout_account_save(${quote(expert)}::uuid,'acct_testhard${run}',true);
     select public.care_payout_account_set_enabled('acct_testhard${run}',true);`);
  let n = 0;
  // A confirmed booking whose appointment has begun, with a held $253 payment (technician $200).
  const booking = ({ held = true } = {}) => {
    const id = randomUUID(); n++;
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),${quote(String(n % 10).repeat(64))},
         '{"name":"Owner","phone":"0400000000","postcode":"5000","suburb":"Adelaide","vehicle":"Hardening fixture","service":"repair","description":"Synthetic hardening request"}');
       insert into public.care_journeys(id,guest_request_id,customer_details,state,arrival_evidence,expert_id,starts_at,ends_at)
         values(${quote(id)},${quote(id)},'{"postcode":"5000"}','scheduled','${JSON.stringify(ARRIVAL_EVIDENCE)}'::jsonb,${quote(expert)},clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour');`);
    const q = sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      values(${quote(id)},${quote(expert)},'Hardening expert','Synthetic','Synthetic hardening quote',20000,'selected',clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour') returning id`).split('\n')[0];
    sql(`update public.care_journeys set selected_quote_id=${quote(q)}::uuid where id=${quote(id)}::uuid;`);
    if (held) sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
         values(${quote(id)},${quote(q)},25300,'held','cs_test_hard${run}${n}','pi_testhard${run}${n}',clock_timestamp())`);
    return { id, quote: q, payment: held ? sql(`select id from public.care_payments where journey_id=${quote(id)}::uuid`) : null, pi: `pi_testhard${run}${n}` };
  };
  const status = b => sql(`select concat_ws(',',status,coalesce(stripe_refund_id,'-'),coalesce(refund_reason,'-'),(refunded_by is not null)::text,coalesce(refund_source,'-')) from public.care_payments where id=${quote(b.payment)}::uuid`).replaceAll(run, '');
  const reason = 'Customer cancelled before the appointment.';
  const beginRow = b => sql(`select concat_ws(',',requested_cents,coalesce(stripe_refund_id,'-'),source,resumed,coalesce(attempt_id::text,'-')) from public.care_refund_begin(${quote(b.id)}::uuid,${quote(admin)}::uuid,${quote(reason)})`).replaceAll(run, '');
  const begin = b => { const [requested, refund, source, resumed, attempt] = beginRow(b).split(','); b.attempt = attempt === '-' ? null : attempt; return `${requested},${refund},${source},${resumed}`; };
  const apply = (b, refund, st, amount, attempt = b.attempt) => sql(`select public.care_refund_apply(${quote(b.payment)}::uuid,${attempt ? `${quote(attempt)}::uuid` : 'null'},${quote(refund + run)},${quote(st)},${amount})`);
  // Stripe's refund list for the payment: [id, status, amount, attempt('me' = the booking's current attempt, or an id, or null)]
  const sync = (b, refunds, notCreated = false) => sql(`select public.care_refund_sync(${quote(b.pi)},${quote(JSON.stringify(refunds.map(([id, st, amount, attempt]) =>
    ({ id: id + run, status: st, amount, attempt: attempt === 'me' ? b.attempt : attempt ?? null }))))}::jsonb,${notCreated})`);
  const OLD = randomUUID();

  // ---- 1. Skycar refunds complete only on the current attempt's full success. ----------------------------
  const a = booking();
  equal(begin(a), '25300,-,skycar,f', 'refund begins with a new attempt');
  assert.ok(a.attempt);
  equal(apply(a, 're_testa', 'pending', 25300), 'refunding', 'pending is not completed');
  equal(status(a), `refunding,re_testa,${reason},true,skycar`, 'pending keeps the refund id, approver and reason');
  equal(apply(a, 're_testa', 'requires_action', 25300), 'refunding', 'requires_action is not completed');
  equal(begin(a), '25300,re_testa,skycar,t', 'retry resumes the same attempt and refund');
  equal(apply(a, 're_other', 'succeeded', 25300), 'refunding', 'a result for a different refund is ignored');
  equal(apply(a, 're_testa', 'succeeded', 25300, OLD), 'refunding', 'a result for a different attempt is ignored');
  equal(apply(a, 're_testa', 'succeeded', 10000), 'refunding', 'a partial success does not complete');
  equal(sync(a, [['re_testa', 'pending', 25300, 'me']]), 'refunding', 'pending in the list stays refunding');
  equal(sync(a, [['re_testa', 'succeeded', 25300, 'me']]), 'refunded', 'delayed success completes');
  equal(sync(a, [['re_testa', 'failed', 25300, 'me']]), 'refunded', 'replay after completion changes nothing');
  fails(`select public.care_refund_apply(${quote(a.payment)}::uuid,${quote(a.attempt)}::uuid,'re_x','failed',1)`, 'VALIDATION_FAILED', 'failures go through the full list');

  // ---- 2. Failures and timeouts are settled only by the current attempt (review 2). ---------------------
  const b = booking();
  begin(b);
  equal(sync(b, [['re_oldb', 'failed', 25300, OLD]]), 'refunding', 'timeout + an older failed refund: still refunding');
  equal(sync(b, [['re_oldb', 'failed', 25300, null]]), 'refunding', 'an unrelated failed refund never settles the attempt');
  equal(sync(b, [['re_partb', 'succeeded', 10000, null]]), 'refunding', 'an older partial refund never settles the attempt');
  equal(sync(b, [['re_oldb', 'failed', 25300, OLD]], true), 'held', 'Stripe refused the create and lists nothing for this attempt');
  equal(status(b), 'held,-,-,false,-', 'reverting clears the attempt, approver and reason');
  fails(`select * from public.care_refund_begin(${quote(b.id)}::uuid,${quote(admin)}::uuid,null)`, 'VALIDATION_FAILED', 'a status check on a stale page cannot start a refund');
  equal(status(b), 'held,-,-,false,-', 'the stale check changed nothing');
  begin(b); const firstAttempt = b.attempt;
  equal(sql(`select concat_ws(',',attempt_id,resumed) from public.care_refund_begin(${quote(b.id)}::uuid,${quote(admin)}::uuid,null)`), `${firstAttempt},t`, 'a status check resumes the refund in progress');
  apply(b, 're_newb', 'pending', 25300);
  equal(sync(b, [['re_newb', 'pending', 25300, 'me']], true), 'refunding', 'not_created cannot override a known refund');
  equal(sync(b, [['re_newb', 'failed', 25300, 'me']]), 'held', 'delayed failure of this attempt restores held');
  begin(b);
  assert.notEqual(b.attempt, firstAttempt, 'a new approval is a new attempt (new idempotency key)'); checks++;
  equal(sync(b, [['re_newb', 'canceled', 25300, firstAttempt], ['re_newb2', 'pending', 25300, 'me']]), 'refunding', 'out of order: old attempt cancelled, new pending');
  equal(sync(b, [['re_newb2', 'canceled', 25300, 'me'], ['re_dashb', 'pending', 25300, null]]), 'refunding', 'attempt cancelled but a dashboard refund is pending');
  equal(status(b), 'refunding,re_dashb,Refund started directly in the Stripe dashboard,false,stripe_dashboard', 'tracked as a dashboard refund');

  // ---- 3. Refunds started in the Stripe dashboard block work and payouts while pending (review 3). -------
  const c = booking();
  equal(sync(c, [['re_dashc', 'pending', 25300, null]]), 'refunding', 'pending full dashboard refund');
  equal(sql(`select concat_ws(',',status,amount_cents,refund_source,refund_requested_cents) from public.care_payment_summary(${quote(c.id)}::uuid)`), 'refunding,25300,stripe_dashboard,25300');
  equal(begin(c), '25300,re_dashc,stripe_dashboard,t', 'staff re-check resumes it without a Skycar attempt');
  equal(c.attempt, null, 'no attempt: the server only re-checks a dashboard refund');
  equal(sync(c, [['re_dashc', 'requires_action', 25300, null]]), 'refunding');
  equal(sync(c, [['re_dashc', 'failed', 25300, null]]), 'held', 'definitive failure restores held');
  equal(sync(c, [['re_dashc', 'failed', 25300, null], ['re_dashc2', 'pending', 10000, null]]), 'refunding', 'a pending partial dashboard refund also blocks');
  equal(sql(`select refund_requested_cents from public.care_payments where id=${quote(c.payment)}::uuid`), '10000', 'requested amount kept apart from succeeded totals');
  equal(sync(c, [['re_dashc', 'failed', 25300, null], ['re_dashc2', 'succeeded', 10000, null]]), 'partial', 'partial success: held with a staff follow-up');
  equal(sql(`select concat_ws(',',status,partial_refunded_cents) from public.care_payments where id=${quote(c.payment)}::uuid`), 'held,10000');
  equal(sync(c, [['re_dashc2', 'succeeded', 10000, null]]), 'partial', 'repeated event is idempotent');
  equal(begin(c), '15300,-,skycar,f', 'a staff full refund requests what is left');
  equal(sync(c, [['re_dashc2', 'succeeded', 10000, null], ['re_restc', 'succeeded', 15300, 'me']]), 'refunded', 'cumulative full refund completes');
  fails(`select public.care_refund_sync(${quote(c.pi)},'[{"id":"re_x","status":"odd","amount":1}]'::jsonb)`, 'VALIDATION_FAILED', 'refund details are validated');
  equal(sql(`select public.care_refund_sync('pi_unknownpi','[]'::jsonb)`), 'unknown');

  // ---- 4. Payout claims: tokens, leases and reconciliation (review 1). ----------------------------------
  const completeFor = b => sql(`update public.care_journeys set state='completed' where id=${quote(b.id)}::uuid;
     update public.care_journeys set completion_review_state='confirmed' where id=${quote(b.id)}::uuid;
     insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(b.id)},jsonb_build_object('expert_id',${quote(expert)}::text));`);
  const payoutFor = b => { completeFor(b); return sql(`select payout_id from public.care_payout_prepare(${quote(b.id)}::uuid)`); };
  const claim = p => sql(`select concat_ws(',',outcome,coalesce(claim_token::text,'-'),reconcile,may_send) from public.care_payout_claim(${quote(p)}::uuid)`).split(',');
  const record = (p, token, transfer, outcome) => sql(`select public.care_payout_record_attempt(${quote(p)}::uuid,${token && token !== '-' ? `${quote(token)}::uuid` : 'null'},${transfer ? quote(transfer + run) : 'null'},${quote(outcome)})`);
  const refundBlocked = (b, code, label) => fails(`select * from public.care_refund_begin(${quote(b.id)}::uuid,${quote(admin)}::uuid,${quote(reason)})`, code, label);

  // Transfer timed out, then the retry's lookup failed: refunds stay blocked throughout.
  const e = booking(); const pe = payoutFor(e);
  let [outcome, token, reconcile, maySend] = claim(pe);
  equal([outcome, reconcile, maySend], ['claimed', 'f', 't'], 'fresh claim');
  equal(claim(pe)[0], 'busy', 'a second worker cannot claim a live dispatch');
  equal(record(pe, randomUUID(), null, 'not_sent'), 'sending', 'another worker cannot release the claim');
  refundBlocked(e, 'PAYOUT_IN_FLIGHT', 'no refund while the transfer is in flight');
  equal(record(pe, token, null, 'unknown'), 'sending', 'timeout: stays sending');
  refundBlocked(e, 'PAYOUT_IN_FLIGHT', 'still blocked after the timeout');
  equal(sql(`select coalesce(blocked,status) from public.care_payout_prepare(${quote(e.id)}::uuid)`), 'sending', 'unresolved payout is offered for reconciliation');
  [outcome, token, reconcile] = claim(pe);
  equal([outcome, reconcile], ['claimed', 't'], 'the retry is a reconcile claim');
  equal(record(pe, token, null, 'unknown'), 'sending', 'failed lookup: still sending');
  refundBlocked(e, 'PAYOUT_IN_FLIGHT', 'refund stays blocked until the transfer is known');
  [outcome, token] = claim(pe);
  equal(record(pe, token, 'tr_teste', 'transferred'), 'transferred', 'lookup finds the accepted transfer');
  refundBlocked(e, 'TECHNICIAN_PAID', 'and the refund is refused for good');

  // An expired lease is reconciled by a new worker; the stale worker can only record a real transfer.
  const f = booking(); const pf = payoutFor(f);
  const [, staleToken] = claim(pf);
  sql(`update public.care_payouts set claimed_at=clock_timestamp()-interval '6 minutes' where id=${quote(pf)}::uuid`);
  const [o2, newToken, r2] = claim(pf);
  equal([o2, r2], ['claimed', 't'], 'expired lease: reconcile claim');
  equal(record(pf, staleToken, null, 'not_sent'), 'sending', 'stale worker cannot release');
  equal(record(pf, newToken, null, 'not_sent'), 'pending', 'reconcile confirmed no transfer: released');
  equal(begin(f), '25300,-,skycar,f', 'a refund may proceed once no transfer exists');
  equal(claim(pf)[0], 'blocked', 'refund first: the payout can no longer be claimed');
  equal(sql(`select coalesce(blocked,status) from public.care_payout_prepare(${quote(f.id)}::uuid)`), 'not_paid');

  // A dashboard refund while a dispatch is unresolved: the payout can still be reconciled, never re-sent.
  const g = booking(); const pg = payoutFor(g);
  const [, gToken] = claim(pg); record(pg, gToken, null, 'unknown');
  equal(sync(g, [['re_dashg', 'pending', 25300, null]]), 'refunding');
  equal(sql(`select coalesce(blocked,status) from public.care_payout_prepare(${quote(g.id)}::uuid)`), 'sending', 'still offered for reconciliation');
  const [og, gToken2, rg, sendG] = claim(pg);
  equal([og, rg, sendG], ['claimed', 't', 'f'], 'reconcile only: may not send');
  equal(record(pg, gToken2, null, 'not_sent'), 'pending');
  equal(claim(pg)[0], 'blocked', 'pending dashboard refund blocks a new payout claim');
  fails(`select public.care_payout_record_attempt(${quote(pg)}::uuid,null,null,'transferred')`, 'VALIDATION_FAILED');
  equal(sql(`select attempts from public.care_payouts where id=${quote(pe)}::uuid`), '3', 'each claim counts as an attempt');

  // ---- 5. Work start re-checks the payment inside the start transaction, for both roles. -------------
  const startTech = (b, key = randomUUID()) => service(`select public.care_technician_work_command(${quote(tech)},${quote(key)},'start',${quote(b.id)},'{}'::jsonb)`);
  const startOps = (b, key = randomUUID()) => service(`select public.care_journey_command('start',${quote(b.id)}::uuid,${quote(admin)}::uuid,null,${quote(key)}::uuid,'{}'::jsonb)`);
  for (const [role, start] of [['technician', startTech], ['operations', startOps]]) {
    const h = booking();
    equal(sql(`select status from public.care_payment_summary(${quote(h.id)}::uuid)`), 'held', `${role}: the server's read sees held`);
    begin(h); // a Skycar refund commits between the server's read and the start command
    fails(start(h), 'PAYMENT_REQUIRED', `${role}: start refused after a Skycar refund began`);
    const k = booking();
    sync(k, [['re_dashk', 'pending', 25300, null]]); // a dashboard refund is reported in between
    fails(start(k), 'PAYMENT_REQUIRED', `${role}: start refused while a dashboard refund is pending`);
    sync(k, [['re_dashk', 'failed', 25300, null]]);
    equal(JSON.parse(sql(start(k)).split('\n')[0]).state, 'in_progress', `${role}: starts once the dashboard refund failed`);
  }
  const noPayment = booking({ held: false });
  equal(JSON.parse(sql(startOps(noPayment)).split('\n')[0]).state, 'in_progress', 'journeys without a payment row are left to the server check (#194)');

  // ---- 6. Server-only access. ---------------------------------------------------------------------------
  for (const fn of ['care_refund_begin(uuid,uuid,text)', 'care_refund_apply(uuid,uuid,text,text,integer)', 'care_refund_sync(text,jsonb,boolean)',
    'care_payout_claim(uuid)', 'care_payout_record_attempt(uuid,uuid,text,text)', 'care_payout_prepare(uuid)', 'care_payment_summary(uuid)']) {
    equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.${fn}','execute')::text,',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:true', `${fn} is server only`);
  }

  assert.ok(checks >= 75, `expected the refund hardening checks to run (${checks})`);
  return checks;
}

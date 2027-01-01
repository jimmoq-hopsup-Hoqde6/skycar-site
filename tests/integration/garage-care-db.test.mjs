import test, { before } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { promisify } from "node:util";
import { assertLocalIntegrationDatabase } from "./local-integration-database.mjs";
import { verifyCareOffers } from "./care-offers.acceptance.mjs";
import { verifyCareJourney } from "./care-journey.acceptance.mjs";
import { verifyTechnicianCompletion } from "./technician-completion.acceptance.mjs";
import { verifyCustomerCompletionReview } from "./customer-completion-review.acceptance.mjs";
import { verifyCompletionLockReview } from "./completion-lock-review.acceptance.mjs";
import { verifyCompletionLockOrder } from "./completion-lock-order.acceptance.mjs";
import { verifyCustomerTechnicianRace } from "./customer-technician-race.acceptance.mjs";
import { verifyCareJourneyLockOrder } from "./care-journey-lock-order.acceptance.mjs";
import { verifyArrivalPhotos } from "./arrival-photos.acceptance.mjs";
import { verifyTechnicianWorkStart } from "./technician-work-start.acceptance.mjs";
import { verifyTechnicianQuotes } from "./technician-quotes.acceptance.mjs";
import { verifyTechnicianInbox } from "./technician-inbox.acceptance.mjs";
import { verifyTechnicianAvailability } from "./technician-availability.acceptance.mjs";
import { verifyTechnicianAvailabilityDelta } from "./technician-availability-delta.acceptance.mjs";
import { verifyMyJobsJourneyState } from "./my-jobs-journey-state.acceptance.mjs";
import { verifySequenceGrantRevoke } from "./sequence-grant-revoke.acceptance.mjs";
import { verifySupabaseAdminSequenceDefaultAcl } from "./supabase-admin-sequence-default-acl.acceptance.mjs";
import { verifyRequestPhotos } from "./request-photos.acceptance.mjs";
import { verifyRequestPhotoMarker } from "./request-photo-marker.acceptance.mjs";
import { proveLegacyBypassThenSunset, verifyCoverageEnforcement } from "./coverage-enforcement.acceptance.mjs";
import { verifyCrossLockOrder } from "./week1-cross-lock-order.acceptance.mjs";
import { verifyCrossLockStress } from "./week1-cross-lock-stress.acceptance.mjs";
import { seedRequestPostcodeBackfill, verifyRequestPostcodeRecheck } from "./request-postcode-recheck.acceptance.mjs";
import { verifyBookingAvailabilityEnforcement } from "./booking-availability-enforcement.acceptance.mjs";
import { verifyStorageReadability } from "./storage-readability.acceptance.mjs";
import { verifyJourneyEmailOutbox } from "./journey-email-outbox.acceptance.mjs";
import { verifyCareQuotePricing } from "./care-quote-pricing.acceptance.mjs";
import { verifyCreditsAndReferrals } from "./credits-referrals.acceptance.mjs";
import { verifyGiftVouchers } from "./gift-vouchers.acceptance.mjs";
import { verifyCarePayments } from "./care-payments.acceptance.mjs";
import { verifyTechnicianReviews } from "./technician-reviews.acceptance.mjs";
import { verifyJobDispatch } from "./job-dispatch.acceptance.mjs";
import { verifyTechnicianDistance } from "./technician-distance.acceptance.mjs";
import { verifyRepairPhotos } from "./repair-photos.acceptance.mjs";
import { verifyTechnicianPhotos } from "./technician-photos.acceptance.mjs";
import { seedMembershipBackfill, verifyMemberships } from "./memberships.acceptance.mjs";
import { verifyTechnicianRules } from "./technician-rules.acceptance.mjs";
import { verifyTechnicianReports } from "./technician-reports.acceptance.mjs";
import { verifyTechnicianPauses } from "./technician-pauses.acceptance.mjs";
import { verifyJobMembership } from "./job-membership.acceptance.mjs";
import { verifyRequestEstimates } from "./request-estimates.acceptance.mjs";
import { verifyQuotingLessons } from "./quoting-lessons.acceptance.mjs";
import { verifyRainAlerts } from "./rain-alerts.acceptance.mjs";
import { verifyOwnerDashboard } from "./owner-dashboard.acceptance.mjs";
import { verifyCancelTogether } from './cancel-together.acceptance.mjs';
import { verifyFinishOnTheDay } from './finish-on-the-day.acceptance.mjs';
import { verifyExtraWork } from "./extra-work.acceptance.mjs";
import { verifyInstantPayouts } from './instant-payouts.acceptance.mjs';
import { verifyTechnicianReserve } from './technician-reserve.acceptance.mjs';
import { verifyWorkProblems } from "./work-problems.acceptance.mjs";
import { verifyMessages } from "./messages.acceptance.mjs";
import { verifyTechnicianTrips } from "./technician-trips.acceptance.mjs";
import { verifyTechnicianWeek } from "./technician-week.acceptance.mjs";
import { verifyTechnicianBlockedTimes } from "./technician-blocked-times.acceptance.mjs";
import { verifyGoogleCalendar } from "./google-calendar.acceptance.mjs";
import { verifyRequestPhotoChecks } from "./request-photo-checks.acceptance.mjs";
import { verifyGaragePhotoRequests } from "./garage-photo-requests.acceptance.mjs";
import { verifyEarlyAccess } from './early-access.acceptance.mjs';
import { verifyGuestGarage } from "./guest-garage.acceptance.mjs";
import { verifyTechnicianNews } from './technician-news.acceptance.mjs';
import { verifyTechnicianPacks } from './technician-packs.acceptance.mjs';
import { verifyCustomerRewards } from './customer-rewards.acceptance.mjs';
import { verifyGoals } from './goals.acceptance.mjs';
import { verifyPayerLinks } from "./payer-links.acceptance.mjs";
import { verifyBookFreeTime } from "./book-free-time.acceptance.mjs";
import { verifyGoogleReviews } from "./google-reviews.acceptance.mjs";
import { verifySavedCars } from "./saved-cars.acceptance.mjs";
import { verifyGarageCarPage } from "./garage-car-page.acceptance.mjs";
import { verifySharedLimits } from "./photo-check-limits.acceptance.mjs";
import { verifyAccountEmailLimits } from "./account-email-limits.acceptance.mjs";
import { verifyTechnicianProfiles } from "./technician-profiles.acceptance.mjs";
import { verifyCarePayouts } from "./care-payouts.acceptance.mjs";
import { verifyCareRefunds } from "./care-refunds.acceptance.mjs";
import { verifyCareRefundHardening } from "./care-refund-hardening.acceptance.mjs";
import { verifySavedTechnicians } from "./saved-technicians.acceptance.mjs";
import { verifyCareWaits } from "./care-waits.acceptance.mjs";
import { verifyPriceFirst } from "./price-first.acceptance.mjs";
import { verifyRushService } from "./rush-service.acceptance.mjs";
import { verifyTechnicianLevels } from "./technician-levels.acceptance.mjs";
import { verifyInvoices } from "./invoices.acceptance.mjs";
import { verifyInsurerInvoices } from "./insurer-invoice.acceptance.mjs";
import { verifyTechnicianApplications } from "./technician-applications.acceptance.mjs";
import { verifyCleaningPrices } from "./cleaning-prices.acceptance.mjs";
import { verifyCleaningPlans } from "./cleaning-plans.acceptance.mjs";
import { verifyBusinessAccounts } from "./business-accounts.acceptance.mjs";

const database = process.env.GARAGE_CARE_TEST_DATABASE_URL;
if (!database) {
  throw new Error("GARAGE_CARE_TEST_DATABASE_URL is required; use a fresh disposable PostgreSQL database.");
}
assertLocalIntegrationDatabase(database);

const psqlArgs = [database, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
const sql = statement => execFileSync('psql', [...psqlArgs, '-c', statement], { encoding: 'utf8' }).trim();
const run = async statement => (await promisify(execFile)('psql', [...psqlArgs, '-c', statement], { encoding: 'utf8' })).stdout.trim();
const file = path => execFileSync('psql', [...psqlArgs, '-f', path], { encoding: 'utf8' });
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const stranger = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let checks = 0;

function quote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function auth(actor, statement) {
  return `begin; set local role authenticated; set local request.jwt.claim.sub = ${quote(actor)}; ${statement}; commit;`;
}

function garagePayload(model, revision) {
  const value = {
    make: 'Toyota', model, variant: null, year: 2022,
    registration: null, registration_state: null,
  };
  if (revision !== undefined) value.expected_revision = revision;
  return JSON.stringify(value);
}

function carePayload(vehicleId, service = 'repair') {
  return JSON.stringify({
    vehicle_id: vehicleId,
    service,
    description: service === 'repair' ? 'Scratch on rear bumper' : 'Interior cleaning request',
    preferred_window: 'flexible',
    postcode: '5000',
  });
}

function garageCreate(actor, key, model) {
  return JSON.parse(sql(auth(actor,
    `select public.garage_mutate_vehicle('create',null,${quote(garagePayload(model))}::jsonb,${quote(key)}::uuid,gen_random_uuid())`,
  )).split('\n')[0]);
}

function expectSqlError(statement, expected) {
  assert.throws(() => sql(statement), error => {
    const output = `${error.message}\n${error.stderr ?? ''}\n${error.stdout ?? ''}`;
    return output.includes(expected);
  }, `expected PostgreSQL error ${expected}`);
  checks++;
}

async function result(statement) {
  try { return { value: await run(statement) }; }
  catch (error) { return { error, output: `${error.message}\n${error.stderr ?? ''}\n${error.stdout ?? ''}` }; }
}

async function waitForQuery(tag) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (sql(`select count(*) from pg_stat_activity where pid <> pg_backend_pid() and query like ${quote(`%${tag}%`)}`) !== '0') {
      checks++;
      return;
    }
    await wait(20);
  }
  throw new Error(`Timed out waiting for transaction ${tag}`);
}

before(() => {
  assert.equal(sql("select count(*) from information_schema.tables where table_schema='public'"), '0', 'must be an empty database');
  file('tests/integration/bootstrap.sql');
  const migrations = readdirSync('supabase/migrations')
    .filter(name => name.endsWith('.sql'))
    .sort();
  assert.deepEqual(migrations, [
    '202609200001_foundation.sql',
    '202609200002_care_requests.sql',
    '202609200003_care_my_jobs.sql',
    '202609200100_garage_mutations.sql',
    '202609200300_garage_vehicle_photos.sql',
    '202609220100_care_offers.sql',
    '202609300001_staging_access_hardening.sql',
    '20261001030000_care_guest_requests.sql',
    '20261003064126_care_connected_journey.sql',
    '20261004090000_technician_inbox.sql',
    '20261004124000_technician_quotes.sql',
    '20261004133000_technician_work_start.sql',
    '20261004140000_technician_completion.sql',
    '20261004150000_customer_completion_review.sql',
    '20261020183000_completion_review_security_fix.sql',
    '20261020183001_completion_review_replay_authority.sql',
    '20261101024732_completion_review_final_lock_authority.sql',
    '20261101062300_technician_availability.sql',
    '20261101062400_my_jobs_journey_status.sql',
    '20261101063000_technician_availability_enforcement_delta.sql',
    '20261101120000_care_journey_command_lock_order.sql',
    '20261101130000_request_photo_flag_and_upload_quota.sql',
    '20261101133000_revoke_public_sequence_grants.sql',
    '20261101140000_revoke_supabase_admin_sequence_default_acl.sql',
    '20261101150000_request_photo_marker_legacy_state_and_cleanup.sql',
    '20261101160000_care_service_coverage_enforcement.sql',
    '20261108120000_care_legacy_create_sunset.sql',
    '20261115090000_care_booking_availability_enforcement.sql',
    '20261115100000_care_request_postcode_and_update_recheck.sql',
    '20261115110000_care_photo_storage_visibility.sql',
    '20261207090000_care_journey_email_outbox.sql',
    '20261209090000_care_quote_pricing.sql',
    '20261211090000_care_payments.sql',
    '20261212090000_care_payouts.sql',
    '20261212100000_care_payout_requires_technician_completion.sql',
    '20261212115751_care_technician_reviews.sql',
    '20261213090000_care_refunds.sql',
    '20261214090000_care_refund_hardening.sql',
    '20261215090000_care_refund_reconciliation.sql',
    '20261216090000_care_reviews_exclude_refunds.sql',
    '20261223090000_care_request_estimates.sql',
    '20261223110000_care_technician_profiles.sql',
    '20261224090000_care_technician_applications.sql',
    '20261224100000_care_job_dispatch.sql',
    '20261225090000_care_quoting_lessons.sql',
    '20261225100000_care_memberships.sql',
    '20261225110000_care_work_problems.sql',
    '20261226090000_care_request_photo_checks.sql',
    '20261227090000_photo_check_limits.sql',
    '20261228090000_vehicle_lookup_limits.sql',
    '20261228100000_vehicle_lookup_results.sql',
    '20261228110000_garage_vehicle_looks.sql',
    '20261229090000_care_aftercare.sql',
    '20261230090000_care_saved_technicians.sql',
    '20270102090000_care_arrival_photos.sql',
    '20270103090000_business_accounts.sql',
    '20270104080000_care_credits.sql',
    '20270104090000_care_gift_vouchers.sql',
    '20270105090000_care_referrals.sql',
    '20270106090000_care_rain_alerts.sql',
    '20270107090000_care_technician_blocked_times.sql',
    '20270107100000_care_google_calendar.sql',
    '20270108090000_care_technician_trips.sql',
    '20270109090000_care_extra_work.sql',
    '20270110090000_care_invoices.sql',
    '20270111090000_care_owner_dashboard.sql',
    '20270112090000_care_dashboard_vouchers_extras.sql',
    '20270113090000_care_finish_on_the_day.sql',
    '20270114090000_garage_vans.sql',
    '20270115090000_garage_car_page.sql',
    '20270116090000_care_invoice_after_sign_off.sql',
    '20270117090000_care_list_payment_due.sql',
    '20270118090000_care_referral_amounts.sql',
    '20270119090000_car_pictures.sql',
    '20270120090000_care_technician_reserve.sql',
    '20270121090000_care_cleaning_prices.sql',
    '20270122090000_care_messages.sql',
    '20270123090000_care_cancel_together.sql',
    '20270124090000_care_technician_distance.sql',
    '20270125090000_care_messages_from_quote.sql',
    '20270126090000_care_technician_job_filters.sql',
    '20270127090000_care_technician_photos.sql',
    '20270128090000_care_waits.sql',
    '20270129090000_care_contractor_applications.sql',
    '20270130090000_account_email_limits.sql',
    '20270131090000_care_price_first.sql',
    '20270201090000_paired_repair_photos.sql',
    '20270202090000_care_other_jobs.sql',
    '20270203090000_care_garage_photo_requests.sql',
    '20270204090000_car_picture_library.sql',
    '20270205090000_care_guest_garage.sql',
    '20270206090000_care_cleaning_plans.sql',
    '20270207090000_early_access.sql',
    '20270208090000_technician_news.sql',
    '20270209090000_goals.sql',
    '20270210090000_care_job_membership.sql',
    '20270211090000_technician_packs.sql',
    '20270211100000_customer_rewards.sql',
    '20270212090000_care_referral_points_only.sql',
    '20270213090000_care_rush_service.sql',
    '20270214090000_care_technician_week.sql',
    '20270215090000_care_repair_photos.sql',
    '20270217090000_care_insurer_invoices.sql',
    '20270218090000_care_payer_links.sql',
    '20270219090000_care_job_photo_rules.sql',
    '20270220090000_care_technician_levels.sql',
    '20270221090000_care_instant_payouts.sql',
    '20270222090000_care_google_review_reminders.sql',
    '20270223090000_care_book_free_time.sql',
    '20270228090000_care_technician_rules.sql',
    '20270301090000_care_technician_reports.sql',
    '20270301100000_care_technician_pauses.sql',
  ], 'combined verification must include every public migration in filename order');
  const sunset = '20261108120000_care_legacy_create_sunset.sql';
  // Files after the sunset (forward-only follow-ups) are applied after it, in filename order, below.
  for (const migration of migrations) {
    if (migration >= sunset) continue;
    file(`supabase/migrations/${migration}`);
  }
  sql(`insert into auth.users(id) values (${quote(owner)}),(${quote(stranger)}); insert into public.care_response_policy values (true,60,30);`);
  // Show the pre-fix bypass on 20261101160000 alone, then apply the sunset before any later test.
  proveLegacyBypassThenSunset({ database, sql, auth, quote, garageCreate, file });
  // Pre-migration rows for the 20261115100000 backfill.
  seedRequestPostcodeBackfill({ sql, quote });
  const memberships = '20261225100000_care_memberships.sql';
  for (const migration of migrations.filter(name => name > sunset && name < memberships)) file(`supabase/migrations/${migration}`);
  seedMembershipBackfill({ sql, quote });
  for (const migration of migrations.filter(name => name >= memberships)) file(`supabase/migrations/${migration}`);
  // The other tests' technicians are let off the photo rule. verifyTechnicianPhotos turns it on for its own.
  assert.match(sql("select column_default from information_schema.columns where table_name='care_experts' and column_name='photo_required'"), /true/, 'new technicians need a photo');
  sql('alter table public.care_experts alter column photo_required set default false');
});

test('combined Garage and Care migrations preserve ownership, history, retries, races and atomic writes', async () => {
  const vehicleKey = '10000000-0000-4000-8000-000000000001';
  const careKey = '20000000-0000-4000-8000-000000000001';
  const vehicle = garageCreate(owner, vehicleKey, 'Primary');
  assert.equal(vehicle.revision, 1); checks++;
  assert.equal(sql(auth(stranger, `select count(*) from public.vehicles where id=${quote(vehicle.id)}::uuid`)).split('\n')[0], '0'); checks++;
  expectSqlError(auth(stranger,
    `select public.garage_mutate_vehicle('update',${quote(vehicle.id)}::uuid,${quote(garagePayload('Stolen', 1))}::jsonb,gen_random_uuid(),gen_random_uuid())`,
  ), 'NOT_FOUND');

  const submitted = JSON.parse(sql(auth(owner,
    `select public.care_submit_request(${quote(careKey)}::uuid,${quote(carePayload(vehicle.id))}::jsonb)`,
  )).split('\n')[0]);
  const requestId = submitted.request.id;
  assert.equal(submitted.replayed, false); checks++;
  assert.equal(submitted.request.customer_stage, 'request_received'); checks++;
  const detail = JSON.parse(sql(auth(owner, `select public.care_get_request(${quote(requestId)}::uuid)`)).split('\n')[0]);
  const list = JSON.parse(sql(auth(owner, 'select public.care_list_requests()')).split('\n')[0]);
  assert.equal(detail.id, requestId); checks++;
  assert.equal(list.items[0].id, requestId); checks++;
  assert.equal(list.items[0].vehicle_archived, false); checks++;
  assert.equal(sql(`select count(*) from public.vehicle_history where vehicle_id=${quote(vehicle.id)}::uuid`), '1'); checks++;
  assert.equal(sql(`select count(*) from public.care_request_events where request_id=${quote(requestId)}::uuid`), '1'); checks++;
  assert.equal(sql(`select count(*) from public.care_notification_outbox where request_id=${quote(requestId)}::uuid`), '1'); checks++;
  assert.equal(sql(`select count(*) from public.audit_events where resource_id in (${quote(vehicle.id)},${quote(requestId)})`), '2'); checks++;

  const replay = JSON.parse(sql(auth(owner,
    `select public.care_submit_request(${quote(careKey)}::uuid,${quote(carePayload(vehicle.id))}::jsonb)`,
  )).split('\n')[0]);
  assert.equal(replay.replayed, true); checks++;
  assert.equal(replay.request.id, requestId); checks++;
  assert.equal(sql(`select count(*) from public.care_request_events where request_id=${quote(requestId)}::uuid`), '1'); checks++;
  expectSqlError(auth(owner,
    `select public.care_submit_request(${quote(careKey)}::uuid,${quote(carePayload(vehicle.id, 'cleaning'))}::jsonb)`,
  ), 'IDEMPOTENCY_CONFLICT');

  expectSqlError(auth(owner, `update public.vehicles set model='Bypass' where id=${quote(vehicle.id)}::uuid`), 'permission denied');
  expectSqlError(auth(owner, `insert into public.vehicle_history(vehicle_id,event_type,occurred_at,source) values (${quote(vehicle.id)}::uuid,'forged',now(),'client')`), 'permission denied');
  expectSqlError(auth(owner, `update public.care_requests set customer_stage='no_match' where id=${quote(requestId)}::uuid`), 'permission denied');
  expectSqlError(auth(owner, `insert into public.care_request_events(request_id,sequence,type,occurred_at) values (${quote(requestId)}::uuid,2,'no_match',now())`), 'permission denied');
  expectSqlError(auth(stranger, `select public.care_get_request(${quote(requestId)}::uuid)`), 'NOT_FOUND');
  const strangerList = JSON.parse(sql(auth(stranger, 'select public.care_list_requests()')).split('\n')[0]);
  assert.deepEqual(strangerList.items, []); checks++;

  const archiveKey = '10000000-0000-4000-8000-000000000002';
  const archived = JSON.parse(sql(auth(owner,
    `select public.garage_mutate_vehicle('archive',${quote(vehicle.id)}::uuid,'{"expected_revision":1}'::jsonb,${quote(archiveKey)}::uuid,gen_random_uuid())`,
  )).split('\n')[0]);
  assert.equal(archived.revision, 2); checks++;
  assert.ok(archived.archived_at); checks++;
  assert.equal(JSON.parse(sql(auth(owner, 'select public.care_list_requests()')).split('\n')[0]).items[0].vehicle_archived, true); checks++;
  assert.equal(JSON.parse(sql(auth(owner, `select public.care_get_request(${quote(requestId)}::uuid)`)).split('\n')[0]).id, requestId); checks++;
  assert.equal(JSON.parse(sql(auth(owner,
    `select public.care_submit_request(${quote(careKey)}::uuid,${quote(carePayload(vehicle.id))}::jsonb)`,
  )).split('\n')[0]).replayed, true); checks++;
  expectSqlError(auth(owner,
    `select public.care_submit_request(gen_random_uuid(),${quote(carePayload(vehicle.id))}::jsonb)`,
  ), 'NOT_FOUND');

  const vehicleCount = Number(sql('select count(*) from public.vehicles'));
  const historyCount = Number(sql('select count(*) from public.vehicle_history'));
  const garageCommandCount = Number(sql('select count(*) from public.garage_mutations'));
  sql("create function public.test_combined_audit_failure() returns trigger language plpgsql as $$ begin raise exception 'TEST_AUDIT_FAILURE'; end $$; create trigger test_combined_audit_failure before insert on public.audit_events for each row execute function public.test_combined_audit_failure();");
  expectSqlError(auth(owner,
    `select public.garage_mutate_vehicle('create',null,${quote(garagePayload('Rollback'))}::jsonb,gen_random_uuid(),gen_random_uuid())`,
  ), 'TEST_AUDIT_FAILURE');
  assert.equal(Number(sql('select count(*) from public.vehicles')), vehicleCount); checks++;
  assert.equal(Number(sql('select count(*) from public.vehicle_history')), historyCount); checks++;
  assert.equal(Number(sql('select count(*) from public.garage_mutations')), garageCommandCount); checks++;
  sql('drop trigger test_combined_audit_failure on public.audit_events; drop function public.test_combined_audit_failure();');

  const outboxVehicle = garageCreate(owner, '10000000-0000-4000-8000-000000000003', 'Outbox rollback');
  const requestCount = Number(sql('select count(*) from public.care_requests'));
  const careCommandCount = Number(sql('select count(*) from public.care_request_commands'));
  const careAuditCount = Number(sql("select count(*) from public.audit_events where action like 'care.%'"));
  sql("create function public.test_combined_outbox_failure() returns trigger language plpgsql as $$ begin raise exception 'TEST_OUTBOX_FAILURE'; end $$; create trigger test_combined_outbox_failure before insert on public.care_notification_outbox for each row execute function public.test_combined_outbox_failure();");
  expectSqlError(auth(owner,
    `select public.care_submit_request(gen_random_uuid(),${quote(carePayload(outboxVehicle.id, 'cleaning'))}::jsonb)`,
  ), 'TEST_OUTBOX_FAILURE');
  assert.equal(Number(sql('select count(*) from public.care_requests')), requestCount); checks++;
  assert.equal(Number(sql('select count(*) from public.care_request_commands')), careCommandCount); checks++;
  assert.equal(Number(sql("select count(*) from public.audit_events where action like 'care.%'")), careAuditCount); checks++;
  sql('drop trigger test_combined_outbox_failure on public.care_notification_outbox; drop function public.test_combined_outbox_failure();');

  const careFirstVehicle = garageCreate(owner, '10000000-0000-4000-8000-000000000004', 'Care first');
  const careFirstTag = 'combined_care_first_holds_vehicle';
  const careFirst = result(auth(owner,
    `select public.care_submit_request('20000000-0000-4000-8000-000000000004',${quote(carePayload(careFirstVehicle.id))}::jsonb); select pg_sleep(1); /* ${careFirstTag} */`,
  ));
  await waitForQuery(careFirstTag);
  const archiveAfterCare = result(auth(owner,
    `select public.garage_mutate_vehicle('archive',${quote(careFirstVehicle.id)}::uuid,'{"expected_revision":1}'::jsonb,gen_random_uuid(),gen_random_uuid())`,
  ));
  const [careFirstResult, archiveAfterCareResult] = await Promise.all([careFirst, archiveAfterCare]);
  assert.equal(careFirstResult.error, undefined); checks++;
  assert.equal(archiveAfterCareResult.error, undefined); checks++;
  assert.equal(sql(`select count(*) from public.care_requests where vehicle_id=${quote(careFirstVehicle.id)}::uuid`), '1'); checks++;
  assert.equal(sql(`select archived_at is not null from public.vehicles where id=${quote(careFirstVehicle.id)}::uuid`), 't'); checks++;

  const archiveFirstVehicle = garageCreate(owner, '10000000-0000-4000-8000-000000000005', 'Archive first');
  const archiveFirstTag = 'combined_archive_first_holds_vehicle';
  const archiveFirst = result(auth(owner,
    `select public.garage_mutate_vehicle('archive',${quote(archiveFirstVehicle.id)}::uuid,'{"expected_revision":1}'::jsonb,gen_random_uuid(),gen_random_uuid()); select pg_sleep(1); /* ${archiveFirstTag} */`,
  ));
  await waitForQuery(archiveFirstTag);
  const intakeAfterArchive = result(auth(owner,
    `select public.care_submit_request('20000000-0000-4000-8000-000000000005',${quote(carePayload(archiveFirstVehicle.id))}::jsonb)`,
  ));
  const [archiveFirstResult, intakeAfterArchiveResult] = await Promise.all([archiveFirst, intakeAfterArchive]);
  assert.equal(archiveFirstResult.error, undefined); checks++;
  assert.ok(intakeAfterArchiveResult.output?.includes('NOT_FOUND')); checks++;
  assert.equal(sql(`select count(*) from public.care_requests where vehicle_id=${quote(archiveFirstVehicle.id)}::uuid`), '0'); checks++;

  const retryFirstVehicle = garageCreate(owner, '10000000-0000-4000-8000-000000000006', 'Retry first');
  const retryFirstRequest = JSON.parse(sql(auth(owner,
    `select public.care_submit_request('20000000-0000-4000-8000-000000000006',${quote(carePayload(retryFirstVehicle.id))}::jsonb)`,
  )).split('\n')[0]).request.id;
  sql(`update public.care_requests set customer_stage='no_match',next_action='choose_recovery',responsible_role='customer',next_update_at=null where id=${quote(retryFirstRequest)}::uuid`);
  const retryFirstTag = 'combined_retry_first_holds_vehicle';
  const retryFirst = result(auth(owner,
    `select public.care_retry_request(${quote(retryFirstRequest)}::uuid,'30000000-0000-4000-8000-000000000006'); select pg_sleep(1); /* ${retryFirstTag} */`,
  ));
  await waitForQuery(retryFirstTag);
  const archiveAfterRetry = result(auth(owner,
    `select public.garage_mutate_vehicle('archive',${quote(retryFirstVehicle.id)}::uuid,'{"expected_revision":1}'::jsonb,gen_random_uuid(),gen_random_uuid())`,
  ));
  const [retryFirstResult, archiveAfterRetryResult] = await Promise.all([retryFirst, archiveAfterRetry]);
  assert.equal(retryFirstResult.error, undefined); checks++;
  assert.equal(archiveAfterRetryResult.error, undefined); checks++;
  assert.equal(sql(`select count(*) from public.care_request_events where request_id=${quote(retryFirstRequest)}::uuid and type='request_reopened'`), '1'); checks++;

  const retryBlockedVehicle = garageCreate(owner, '10000000-0000-4000-8000-000000000007', 'Retry blocked');
  const retryBlockedRequest = JSON.parse(sql(auth(owner,
    `select public.care_submit_request('20000000-0000-4000-8000-000000000007',${quote(carePayload(retryBlockedVehicle.id))}::jsonb)`,
  )).split('\n')[0]).request.id;
  sql(`update public.care_requests set customer_stage='no_match',next_action='choose_recovery',responsible_role='customer',next_update_at=null where id=${quote(retryBlockedRequest)}::uuid`);
  const retryArchiveFirstTag = 'combined_archive_blocks_retry';
  const retryArchiveFirst = result(auth(owner,
    `select public.garage_mutate_vehicle('archive',${quote(retryBlockedVehicle.id)}::uuid,'{"expected_revision":1}'::jsonb,gen_random_uuid(),gen_random_uuid()); select pg_sleep(1); /* ${retryArchiveFirstTag} */`,
  ));
  await waitForQuery(retryArchiveFirstTag);
  const retryAfterArchive = result(auth(owner,
    `select public.care_retry_request(${quote(retryBlockedRequest)}::uuid,'30000000-0000-4000-8000-000000000007')`,
  ));
  const [retryArchiveFirstResult, retryAfterArchiveResult] = await Promise.all([retryArchiveFirst, retryAfterArchive]);
  assert.equal(retryArchiveFirstResult.error, undefined); checks++;
  assert.ok(retryAfterArchiveResult.output?.includes('NOT_FOUND')); checks++;
  assert.equal(sql(`select count(*) from public.care_request_events where request_id=${quote(retryBlockedRequest)}::uuid and type='request_reopened'`), '0'); checks++;
  assert.equal(sql(`select count(*) from public.care_request_commands where request_id=${quote(retryBlockedRequest)}::uuid and operation='retry'`), '0'); checks++;

  console.log(`PASS: ${checks} combined Garage/Care migration, ownership, atomicity and race checks (auth/storage stubs; not hosted Supabase).`);
});

test('Care offers enforce authorization, valid appointment times, expiry and atomic publication', async () => {
  await verifyCareOffers({ sql, auth, quote, garageCreate, carePayload, expectSqlError, result, waitForQuery });
});

test('Connected Care enforces authority, exact commands, capacity and completion evidence', async () => {
  await verifyCareJourney({ sql, auth, quote, garageCreate, carePayload, expectSqlError, result });
});

test('Technician identity and inbox permissions follow invitations and selected jobs', async () => {
  await verifyTechnicianInbox({sql,auth,quote});
});

test('Technician proposals share customer quote state and safely withdraw/replay',async()=>{await verifyTechnicianQuotes({sql,auth,quote,result,waitForQuery});});

test('No job starts without photos of the car on arrival',()=>{verifyArrivalPhotos({sql,quote});});
test('Selected technicians start confirmed work on the shared journey',async()=>{await verifyTechnicianWorkStart({sql,auth,quote,result,waitForQuery});});

test('Technician completion shares evidence and writes account history atomically',async()=>{await verifyTechnicianCompletion({sql,auth,quote,result,waitForQuery});});
test('Customers review completed work without changing fulfilment or money',async()=>{await verifyCustomerCompletionReview({sql,auth,quote,result,waitForQuery});});
test('Completion review uses a deadlock-safe intermediate lock order',async()=>{await verifyCompletionLockOrder({sql,quote,result});});
test('Customer review and technician completion serialize on the same journey',async()=>{await verifyCustomerTechnicianRace({sql,quote,result});});
test('Fresh completion review rejects roles changed during the final journey lock wait',async()=>{await verifyCompletionLockReview({sql,quote,result});});
test('Technician availability is private and does not take booking locks', async () => {
  await verifyTechnicianAvailability({ sql, quote, result, waitForQuery });
});
test('Server-side service-area enforcement rejects out-of-area requests for signed-in and guest bypass attempts', async () => {
  await verifyCoverageEnforcement({ database, sql, auth, quote, garageCreate, result });
});
test('care_journey_command takes locks in the canonical order for every action and never deadlocks', async () => {
  await verifyCareJourneyLockOrder({ sql, quote, result });
});
test('My Jobs exposes the caller journey state without private issue text', () => {
  verifyMyJobsJourneyState({ sql, auth, quote, garageCreate, carePayload });
});
test('Public sequences grant nothing to browser roles and service_role identity inserts still work', () => {
  verifySequenceGrantRevoke({ sql, quote });
});
test('Sequence default privileges: migration is safe for any runner, supabase_admin ops script and gate behave', () => {
  verifySupabaseAdminSequenceDefaultAcl({ sql, quote });
});
test('Request photo marker is set only by the trusted route and the upload quota is atomic', async () => {
  await verifyRequestPhotos({ sql, auth, quote, run, carePayload, garageCreate });
});

test('Legacy photo markers heal quota-free, backfill without fabricated hashes and are removed with their request', async () => {
  await verifyRequestPhotoMarker({ sql, auth, quote, run, carePayload, garageCreate });
});
test('Technician availability delta rejects overlaps and provides a DST-aware, lock-free enforcement check', async () => {
  await verifyTechnicianAvailabilityDelta({ sql, quote, result, waitForQuery });
});
test('Journey RPCs share no lock inversion with care_submit_request, the photo-marker RPCs and the availability RPC', async () => {
  await verifyCrossLockOrder({ sql, quote, result });
});
test('Concurrent sessions queued behind one journey lock never deadlock (real lock-order stress)', async () => {
  await verifyCrossLockStress({ database });
});

test('Request postcode is persisted and update_details re-checks coverage (20261115100000)', async () => {
  await verifyRequestPostcodeRecheck({ sql, auth, quote, garageCreate, result });
});

test('Technician availability is enforced on quote, publish, selection and confirmation (20261115090000)', async () => {
  await verifyBookingAvailabilityEnforcement({ sql, quote, result });
});

test('Photo heal reports unreadable Storage (RLS, USAGE, SELECT) on a local hosted-Storage model (20261115110000)', async () => {
  await verifyStorageReadability({ sql, quote, database });
});

test('Journey events queue one customer email each; claim, retry and give-up are safe (20261207090000)', async () => {
  await verifyJourneyEmailOutbox({ sql, quote });
});

test('Quotes store the technician price, 15% service fee, GST and one customer total (20261209090000, D-011)', async () => {
  await verifyCareQuotePricing({ sql, quote });
});

test('Confirmed bookings are paid once and held by Skycar (20261211090000, #54)', async () => {
  await verifyCarePayments({ sql, quote });
});

test('Only the booking customer can rate a confirmed repair, independently of payouts', async () => {
  await verifyTechnicianReviews({ sql, quote, run });
  verifyRequestEstimates({ sql, quote });
  verifyQuotingLessons({ sql, quote });
  verifyRequestPhotoChecks({ sql, quote });
  await verifySharedLimits({ sql, run, table: 'public.photo_check_uses', name: 'public.photo_check_take' });
  await verifySharedLimits({ sql, run, table: 'public.vehicle_lookup_uses', name: 'public.vehicle_lookup_take' });
  await verifyAccountEmailLimits({ sql, run });
  verifySavedCars({ sql, quote, auth });
  verifyGarageCarPage({ sql, quote, auth });
});

test('Quotes show each technician’s rating, completed jobs and next free day only (20261223110000, #202)', () => {
  verifyTechnicianProfiles({ sql, quote });
});

test('Technicians are paid their price (plus GST if registered) once both sides confirm (20261212090000, #54)', async () => {
  await verifyCarePayouts({ sql, quote });
});

test('Skycar staff refund held payments with a recorded reason, never after the technician is paid (20261213090000, #54)', async () => {
  await verifyCareRefunds({ sql, quote });
});

test('Refunds stay pending until Stripe confirms them, dashboard refunds are recorded, payouts and refunds cannot both go through, and work start re-checks payment (20261214090000, 20261215090000, #197 reviews)', async () => {
  await verifyCareRefundHardening({ sql, quote });
});

test('Technicians apply from a confirmed account and only staff approval grants access (20261224090000)', async () => {
  await verifyTechnicianApplications({ sql, auth, quote, result, garageCreate, carePayload });
});

test('Dealers and fleets apply from a customer account, staff approve, and one account books jobs for several cars (20270103090000)', async () => {
  await verifyBusinessAccounts({ sql, auth, quote, result, garageCreate, carePayload });
});

test('New requests go to every matching technician (20261224100000)', async () => {
  await verifyJobDispatch({ sql, quote, result });
});

test('A job only goes to technicians who travel that far, from their postcode or their location (20270124090000, 20270126090000)', () => {
  verifyTechnicianDistance({ sql, quote });
});

test('Technicians need a checked photo before new jobs, and customers see the ID card only once booked and paid (20270127090000)', () => {
  verifyTechnicianPhotos({ sql, quote });
});

test('A past repair is public only with the customer’s yes, covered copies and a job that still counts (20270215090000)', () => {
  verifyRepairPhotos({ sql, quote });
});

test('Preferred technicians ask to join, staff approve, and membership ends after six free months unless they agree to pay (20261225100000)', async () => {
  await verifyMemberships({ sql, quote, result });
});

test('After the trial, new jobs need the membership once the rule is on, and booked jobs carry on (20270210090000, D-044)', () => {
  verifyJobMembership({ sql, quote });
});

test('Technicians agree to the rules once for each version, with the date and the exact words (20270228090000, D-064)', () => {
  verifyTechnicianRules({ sql, quote });
});
test('Customers and guests report a technician to Skycar only, and the job shows nothing of it (20270301090000, D-065)', () => {
  verifyTechnicianReports({ sql, quote });
});

test('Staff pause a technician and undo it: no new jobs, open prices taken back, booked jobs listed (20270301100000, D-066)', () => {
  verifyTechnicianPauses({ sql, quote });
});

test('A reported problem goes to a fix visit, then to staff, and only the customer can close it (20261225110000, #183)', () => {
  verifyWorkProblems({ sql, quote });
  verifyRainAlerts({ sql, quote });
});

test('The technician on a paid booking says when they set off, pause and arrive, and the customer is told once (20270108090000)', () => {
  verifyTechnicianTrips({ sql, quote });
});

test('The customer can message each technician who quoted, then the one they choose, and each is emailed once (20270122090000, 20270125090000)', () => {
  verifyMessages({ sql, quote });
});

test('Customers keep a technician after a finished job and can ask them first next time (20261230090000)', async () => {
  await verifySavedTechnicians({ sql, quote });
});

test('Referral rewards and vouchers come off the card payment once, and a refund gives them back (20270104080000, 20270105090000, 20270118090000, 20270212090000)', async () => {
  await verifyCreditsAndReferrals({ sql, quote, result });
});

test('Gift vouchers are bought once, pay for all or part of a booking, and are refunded only while unused (20270104090000)', async () => {
  await verifyGiftVouchers({ sql, quote, result });
});

test('The dashboard adds up bookings, money, technicians and complaints for staff only (20270111090000, 20270112090000)', () => {
  verifyOwnerDashboard({ sql, quote });
});

test('Technicians block days and times, and nothing can be sent, quoted or booked over them (20270107090000)', async () => {
  await verifyTechnicianBlockedTimes({ sql, quote, result });
});

test('The technician’s week lists every booked job with what it really pays (20270214090000)', async () => {
  await verifyTechnicianWeek({ sql, quote });
});

test('A connected Google Calendar only blocks time and lists Skycar jobs, and disconnecting forgets it (20270107100000)', () => {
  verifyGoogleCalendar({ sql, quote });
});

test('Extra work goes ahead only once the customer has paid, with its own refund and payout (20270109090000, D-018)', async () => {
  await verifyExtraWork({ sql, quote, result });
});

test('Finished jobs get one numbered invoice and refunds get one adjustment note', async () => {
  await verifyInvoices({ sql, quote, result, garageCreate, carePayload, auth });
});

test('An itemised invoice explains a paid repair, and its split adds up to the quote (20270217090000)', () => {
  verifyInsurerInvoices({ sql, quote });
});

test('An unanswered job finishes by itself after its day, and never while something is open (20270113090000, D-020)', async () => {
  await verifyFinishOnTheDay({ sql, quote, result });
});

test('Part of each payout is kept for the warranty reserve, up to its cap, only from technicians who agreed (20270120090000, D-025)', async () => {
  await verifyTechnicianReserve({ sql, quote, result });
});

test('An instant payout costs the fee the technician saw, and top technicians get one free each week (20270221090000, D-054)', async () => {
  await verifyInstantPayouts({ sql, quote, result });
});

test('Cleaning prices are booked at once, paid within the hour or let go, and never double-booked (20270121090000, D-027)', async () => {
  await verifyCleaningPrices({ sql, quote, result });
});

test('A paid job ends early with a full refund only when both sides agree (20270123090000, D-028)', async () => {
  await verifyCancelTogether({ sql, quote, result });
});

test('A waiting customer gets a time, technicians a reminder, and a late answer reaches staff (20270128090000, D-030)', () => {
  verifyCareWaits({ sql, quote });
});

test('A technician sends a price, and the two agree on one time that nobody else has (20270131090000, D-034)', async () => {
  await verifyPriceFirst({ sql, quote, result });
  await verifyRushService({ sql, quote, result });
  verifyTechnicianLevels({ sql, quote });
});

test('A booking for a Garage car keeps all its photos, its estimate and its photo checks (20270203090000)', () => {
  verifyGaragePhotoRequests({ sql, quote, auth, garageCreate, carePayload, owner });
});

test('A booking sent without an account goes into the Garage of whoever owns its email, and nobody else’s (20270205090000)', () => {
  verifyGuestGarage({ sql, quote, auth });
});

test('A regular clean repeats every 2 or 4 weeks, one reminded and paid visit at a time (20270206090000, D-042)', async () => {
  await verifyCleaningPlans({ sql, quote, result });
});

test('Someone who asks to hear about rewards is kept once, within limits, and nobody else can read the list (20270207090000)', () => {
  verifyEarlyAccess({ sql, quote });
});

test('Technicians read the news for where they work, and only staff write it (20270208090000)', () => {
  verifyTechnicianNews({ sql, quote });
});

test('Goals count only this person’s finished jobs (20270209090000)', () => {
  verifyGoals({ sql, quote });
});

test('A technician earns a first and a second gift, and only staff see where to post it (20270211090000)', () => {
  verifyTechnicianPacks({ sql, quote });
});

test('A customer unlocks one reward by what they spent and another by five friends, and only staff see where to post it (20270211100000)', () => {
  verifyCustomerRewards({ sql, quote });
});

test('Someone else pays the booking once through a private link, and the customer is told (20270218090000, D-052)', async () => {
  await verifyPayerLinks({ sql, quote, result });
});

test('Every customer whose job ended is asked once for a Google review, whatever they rated (20270222090000, D-055)', async () => {
  await verifyGoogleReviews({ sql, quote, run });
});

test('A customer taps a free time and has an hour to pay for it (20270223090000, D-056)', async () => {
  await verifyBookFreeTime({ sql, quote, result });
});

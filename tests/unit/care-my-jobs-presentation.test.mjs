import test from "node:test";
import assert from "node:assert/strict";
import { careJobGroup, careJobLink, careJobSummary, readCareJobsPage } from "../../src/domain/care/my-jobs.ts";

const base = {
  id: "11111111-1111-4111-8111-111111111111",
  vehicle_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  vehicle_archived: false,
  service: "repair",
  quote_state: "in_review",
  assignment_state: "none",
  fulfilment_state: null,
  money_state: null,
  customer_stage: "request_received",
  next_action: "review_request",
  responsible_role: "operations",
  created_at: "2026-09-20T13:00:00.000001Z",
  updated_at: "2026-09-20T13:00:00.000001Z",
  next_update_at: "2026-09-20T14:00:00.000001Z",
  is_overdue: false,
};

test("reads an authoritative bounded jobs page", () => {
  const page = { items: [base], next_cursor: "next-page", evaluated_at: "2026-09-20T13:30:00Z" };
  assert.deepEqual(readCareJobsPage(page), page);
});

test("fails closed for malformed or future list responses", () => {
  for (const page of [
    null,
    {},
    { items: [], next_cursor: null, evaluated_at: "invalid" },
    { items: [{ ...base, customer_stage: "booked" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" },
    { items: [{ ...base, id: "not-a-uuid" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" },
    { items: [{ ...base, money_state: "paid" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" },
    { items: [{ ...base, is_overdue: "yes" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" },
    { items: [{ ...base, customer_stage: "no_match", next_action: "review_request" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" },
    { items: [base], next_cursor: "x".repeat(513), evaluated_at: "2026-09-20T13:30:00Z" },
  ]) assert.throws(() => readCareJobsPage(page), /Unsupported jobs response/);
});

test("presents only implemented receipt, delayed, overdue and recovery states", () => {
  assert.deepEqual(careJobSummary(base), {
    status: "Request received",
    detail: "We have your request and are looking at it.",
    tone: "received",
  });
  assert.equal(careJobSummary({ ...base, customer_stage: "delayed" }).status, "Response delayed");
  assert.equal(careJobSummary({ ...base, is_overdue: true }).status, "Update overdue");
  assert.equal(careJobSummary({ ...base, customer_stage: "no_match", next_action: "choose_recovery", responsible_role: "customer", next_update_at: null }).status, "No match yet");
  assert.equal(careJobGroup(base), "progress");
  assert.equal(careJobGroup({ ...base, next_action: "review_overdue_request", is_overdue: true }), "progress");
  assert.equal(careJobGroup({ ...base, customer_stage: "no_match", next_action: "choose_recovery", responsible_role: "customer", next_update_at: null }), "you");
});

test("connected milestones outrank stale overdue and no-match projections", () => {
  const stale = { ...base, customer_stage: "no_match", next_action: "choose_recovery", responsible_role: "customer", next_update_at: null, is_overdue: true };
  assert.equal(careJobSummary({ ...stale, quote_state: "issued" }).status, "Quote ready");
  assert.equal(careJobGroup({ ...stale, quote_state: "issued" }), "you");
  assert.equal(careJobGroup({ ...stale, quote_state: "accepted", assignment_state: "reserved" }), "progress");
  assert.equal(careJobGroup({ ...stale, quote_state: "accepted", assignment_state: "accepted", fulfilment_state: "completed" }), "finished");
  assert.equal(careJobGroup({ ...stale, quote_state: "declined" }), "finished");
  assert.equal(careJobSummary({ ...stale, quote_state: "accepted", assignment_state: "reserved" }).status, "Appointment requested");
  assert.match(careJobSummary({ ...stale, quote_state: "accepted", assignment_state: "reserved" }).detail, /not confirmed/);
  // The list cannot tell whose turn it is, so the sentence always says what to do.
  assert.match(careJobSummary({ ...stale, quote_state: "accepted", assignment_state: "reserved" }).detail, /Open your booking to agree/);
  assert.equal(careJobSummary({ ...stale, quote_state: "accepted", assignment_state: "accepted", fulfilment_state: "scheduled" }).status, "Appointment confirmed");
  assert.equal(careJobSummary({ ...stale, quote_state: "accepted", assignment_state: "accepted", fulfilment_state: "completed" }).status, "Service complete");
});

test("recorded journey states outrank stale request projections", () => {
  const confirmed = { ...base, quote_state: "accepted", assignment_state: "accepted", fulfilment_state: "scheduled", journey_state: "cancellation_requested", completion_review_state: null };
  assert.equal(careJobSummary(confirmed).status, "Cancellation requested");
  assert.match(careJobSummary(confirmed).detail, /appointment stays in place until then/);
  assert.equal(careJobGroup(confirmed), "progress");
  assert.equal(careJobLink(confirmed), "View cancellation request");
  const paused = { ...base, fulfilment_state: "paused", journey_state: "in_progress", completion_review_state: null };
  assert.equal(careJobSummary(paused).status, "Service paused");
  const issue = { ...base, fulfilment_state: "completed", journey_state: "completed", completion_review_state: "issue_reported" };
  assert.equal(careJobSummary(issue).status, "Problem reported");
  assert.equal(careJobLink(issue), "See your report");
  const waiting = { ...base, fulfilment_state: "completed", journey_state: "completed", completion_review_state: "awaiting_review" };
  assert.equal(careJobGroup(waiting), "you");
  assert.equal(careJobGroup(issue), "progress");
  assert.equal(careJobGroup({ ...waiting, completion_review_state: "confirmed" }), "finished");
  assert.equal(careJobGroup({ ...base, journey_state: "cancelled" }), "finished");
  assert.equal(careJobGroup({ ...base, journey_state: "quotes_ready" }), "you");
  assert.equal(careJobLink(waiting), "Check and sign off");
  const review = { ...base, customer_stage: "no_match", next_action: "choose_recovery", responsible_role: "customer", next_update_at: null, journey_state: "review", completion_review_state: null };
  assert.equal(careJobSummary(review).status, "Request in review");
  assert.equal(careJobGroup(review), "progress");
  assert.throws(() => readCareJobsPage({ items: [{ ...base, journey_state: "booked" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" }));
  assert.throws(() => readCareJobsPage({ items: [{ ...base, journey_state: "scheduled", completion_review_state: "confirmed" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" }));
});

test("an unpaid confirmed booking asks for payment", () => {
  const unpaid = { ...base, quote_state: "accepted", assignment_state: "accepted", fulfilment_state: "scheduled", journey_state: "scheduled", completion_review_state: null, payment_due: true };
  assert.equal(careJobSummary(unpaid).status, "Payment needed");
  assert.doesNotMatch(careJobSummary(unpaid).detail, /confirmed/);
  assert.equal(careJobGroup(unpaid), "you");
  assert.equal(careJobGroup({ ...unpaid, payment_due: false }), "progress");
  assert.equal(careJobLink(unpaid), "Pay for your booking");
  assert.equal(careJobSummary({ ...unpaid, payment_due: false }).status, "Appointment confirmed");
  assert.throws(() => readCareJobsPage({ items: [{ ...unpaid, payment_due: "yes" }], next_cursor: null, evaluated_at: "2026-09-20T13:30:00Z" }));
});

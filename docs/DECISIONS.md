# Skycar V2 — Decision Log

This file records implementation decisions that affect more than one workstream.

## D-001 — Repository as shared source of truth
Date: 2026-09-20
Status: ACCEPTED

All implementation-critical decisions, contracts, tasks and progress must be represented in GitHub. Separate ChatGPT roles/chats must not depend on shared conversational memory.

## D-002 — Project Manager is orchestration owner
Date: 2026-09-20
Status: ACCEPTED

The Project Manager coordinates frontend/backend dependencies, issue priority, acceptance criteria and project status.

## D-003 — Garage-first product
Date: 2026-09-20
Status: ACCEPTED

Skycar V2 must provide ongoing value through the customer's Garage, vehicle records, membership and benefits even if no repair technician is booked.

## D-004 — Repair & Cleaning remains a core module, not the whole product
Date: 2026-09-20
Status: ACCEPTED

Service booking is a major workflow but Skycar must not depend entirely on technician marketplace volume for product utility.

## D-005 — Backend owns authoritative business state
Date: 2026-09-20
Status: ACCEPTED

Pricing, permissions, booking state, payment state and entitlement rules are server authoritative.

## Decision template
### D-XXX — Title
Date:
Status: PROPOSED / ACCEPTED / SUPERSEDED

Decision:

Reason:

Impact:


## D-006 — Skycar V2 foundation architecture
Date: 2026-09-20
Status: ACCEPTED

Decision:
Use a TypeScript/Next.js modular monolith with Supabase/PostgreSQL authentication, persistence and private storage; durable inbox/outbox jobs; replaceable provider adapters; and Stripe behind a server-side adapter. Customer, technician, fleet and admin share one domain model and permission system.

Garage owns the private customer vehicle dossier. Care references that vehicle record rather than creating a second ownership model. Care quote, assignment, fulfilment and money lifecycles remain separate.

Garage and Repair & Cleaning may proceed in parallel only after shared auth, types/interfaces and migration ownership are merged. Backend contracts precede frontend integration.

Reason:
This keeps the Garage-first product independent of Care capacity while preventing duplicated identity, vehicle, payment and permission logic as separate workstreams begin.

Impact:
Issue #1 is the blocking foundation. Issue #2 and Issues #3/#4 are unblocked only by the foundation gate. Live deployment, Care money model, Plus pricing and provider commitments remain separately gated.

Reference:
docs/FOUNDATION_ARCHITECTURE.md

## Approved implementation reference — Issue #14
Date: 2026-09-20
Status: APPROVED REQUIREMENTS (implementation acceptance remains separate)

Issue #14 records the approved end-to-end Care journey, server-owned customer
status projection, durable acknowledgement/deadlines, offers and repeat care.
It preserves D-006's separate quote/assignment/fulfilment/money boundaries.
The first API increment is documented in docs/CARE_API.md. Provider, commercial
and production release gates remain in force.

Source boundary: this public repository implements its approved specifications.
The separate private pilot is not synchronized or imported. Its source,
identifiers, infrastructure and validation records are not public-repository
implementation evidence. This work does not migrate or deploy that pilot.

## D-007 — Services acquire customers; Garage retains them
Date: 2026-09-20
Status: ACCEPTED

Decision:
Skycar's public acquisition experience is service-led. Customers enter through an immediate vehicle need, initially focused on cosmetic Repair & Cleaning and a later Sale-Ready journey. The logged-in Garage remains the persistent customer home and retention layer.

Initial public service choices should stay narrow and understandable:
- Fix scratches or dents
- Detail or clean my car
- Prepare my car for sale (staged after the core Care path is usable)

A customer may begin a service journey before understanding or actively choosing the Garage proposition. When the customer creates/saves the vehicle needed for the service, that same authorised vehicle record becomes their free Garage vehicle. Care references the Garage vehicle ID; it does not create a separate vehicle ownership model.

The Garage remains useful independently of technician bookings, with vehicle identity, actual customer vehicle image, records/history, jobs, documents and reminders. Skycar+ and broader ownership benefits may increase retention later but must not block the free Garage.

Reason:
Customers are more likely to arrive with urgent, concrete intent such as cleaning, detailing, scratches, dents or preparing a car for sale. Services provide a clearer acquisition and early monetisation wedge, while Garage provides continuity and repeat value after the immediate problem is solved.

Impact:
- Marketing/public entry is service-first, not Garage-first.
- Logged-in home remains Garage-first.
- Build Garage and Care in parallel on the shared foundation.
- Prioritise a short service request path and manual/operational fulfilment before advanced automation.
- Do not broaden V1 into mechanical repairs, roadside, insurance, nationwide coverage or a full vehicle marketplace.
- Sale-Ready becomes the next acquisition extension after the core service flow, without replacing Garage.

## D-GARAGE-001 — Garage mutation boundary
Date: 2026-09-20
Status: IMPLEMENTATION OF ACCEPTED #2 / D-006

Decision:
Own-vehicle create/edit/archive goes through one authenticated, atomic database RPC.
The RPC derives ownership from auth.uid(), rejects unknown fields, checks the expected
vehicle revision, and records mutation history, audit metadata and idempotent results
in the same transaction. Direct authenticated writes to public.vehicles and its
system-created vehicle_history are revoked; owner-entered events require a future
validated Garage event API rather than direct database inserts.
Vehicle identity, existing read policies and Care references remain unchanged.

Reason:
An HTTP-only check can be bypassed by clients of the exposed database API. The same
ownership, retry and stale-edit rules must hold at both boundaries.

Impact:
Garage UI consumes docs/GARAGE_API.md. Other workstreams must not write vehicles
directly or introduce another ownership model. New migration remains subject to
isolated database and release verification under #1/#8. No live migration is authorised
or performed by committing the implementation.

## D-008 — Connected service journey in isolated staging
Date: 2026-10-02
Status: AUTHORISED TEST BUILD

Implement the complete reviewed-quote path requested by the owner: guest or Garage intake, private damage photos, operations review, named expert quote and proposed appointment, customer selection, capacity-checked operations confirmation, work progress and completion evidence. Guest access uses a request-specific HttpOnly capability cookie; an account is not required. The shared Garage vehicle remains the account request's source of ownership.

A new journey projection references either the existing guest intake or existing Care request. It owns reviewed-quote/booking/progress state without reinterpreting receipt acknowledgement as a booking. The old isolated offer experiment remains separate. Once the connected journey issues a quote, its account request's quote state stops the acknowledgement worker. Existing receipt pages link to the authoritative journey.

Operations require the existing server-granted admin role. No existing customer is silently promoted. Expert identity, service coverage and insurance validity are entered and reviewed by operations; availability is only confirmed after atomic overlap checks. Customer selection is a booking request until operations confirms it. Repeated commands reuse their keys and never create duplicate bookings.

Money remains a separate lifecycle: there is no charge, payout, refund, paid badge or live Stripe checkout without a configured provider. Ravin trial links are not APIs. Manual review supports the working service path while official Ravin credentials/contracts remain a setup dependency. No external notifications are sent by this build.

## D-009 — Owner risk acceptance for one supervised coding pilot
Date: 2026-11-19
Status: ACCEPTED OWNER POLICY DECISION; implementation pending owner review/merge;
individual run acceptance NOT SIGNED

Decision:
Marcel (@jimmoq-hopsup-Hoqde6), repository owner, accepts responsibility for the
remaining external-build security risk for one supervised technician coding pilot
only, instead of requiring an independent human attestation for that pilot. He has
no trusted independent reviewer available and does not authorize granting access
to an unknown reviewer. This decision authorizes preparing the alternative gate;
it is not an attestation that the checklist is complete or authorization to run.

The existing independent-reviewer attestation remains available unchanged. The
alternative is explicitly `attestation_type=owner_risk_acceptance` and
`independent_review=false`, signed by Marcel through the protected environment
only after his checklist. It binds current main SHA, build policy, exact budget
(1–500 US cents), project, task, request fingerprint and one GitHub Actions run ID,
expires within 24 hours, and permits a draft PR only. A durable atomic reservation
consumes this exception before session creation. Failure, uncertainty, a later
month, a changed SHA or renewed timestamps cannot authorize a second owner pilot.
Publication in that same run must present the identical acceptance. Future owner
exceptions require a new decision and reviewed implementation, preferably with a
vetted independent reviewer.

Before signing, Marcel must confirm unused GitHub apps (Netlify, ChatGPT Codex
Connector, Cursor, Grok and Lovable if installed) are suspended or uninstalled;
Vercel skycar-v2-staging Preview cannot read Supabase secret/service-role keys or
other server secrets and preview branch tracking is off; and all three pilot
credentials are dedicated and least privilege. See the executor runbook for the
complete owner checklist and unsigned template.

Required owner Actions approval, administrator bypass disabled, main-only pilot
environment, runtime provider hard-limit verification that fails closed,
network-disabled validation, two-file allowlist and separate draft-only publisher
remain unchanged. No automatic merge, deployment, hosted migration, live payment
or unattended/repeated execution is authorized. Previous AI reviews through
Moogly88 are not independent and must not be cited as independent approval.

Marcel will review and merge the gate PR himself, create/save any individual
acceptance himself, and separately approve the single run in GitHub Actions.
No AI may sign or install an owner acceptance on his behalf.

## D-010 — Proposed owner acceptance for one workspace-routing run
Date: 2026-12-03
Status: PROPOSED; implementation prepared for owner review; not accepted or active

Marcel requested a different approval arrangement because a separate technical
security reviewer is unavailable. Prepare an explicit owner-risk alternative for
exactly one supervised `auth-workspace-landing-v1` invocation (issue #140), with
an approved request of at most 300 US cents. This proposal does not activate it.

The owner would acknowledge the assistant's evidence and personally accept the
remaining unverified external build/integration risk. This is recorded as
`attestation_type=owner_risk_acceptance`, `decision_id=D-010`,
`independent_review=false` and `external_integrations_audited=false`.
No independent audit is asserted. In particular, an unexpected third-party build
could access credentials available to that integration; the US$3 request ceiling
does not bound that credential or data exposure risk.

The acceptance must bind exact current main, policy digest, workspace task,
project, exact requested budget, request fingerprint and one numeric Actions run
ID; validity is at most 24 hours. The owner must acknowledge the evidence,
unverified external build risk, supervised draft-only scope and actual provider
hard-limit verification. No assistant may sign or save the acceptance for him.

An atomic ledger reservation consumes D-010 before session creation, permanently
across source changes, run IDs and months. A failed, uncertain or released attempt
still consumes it; D-010 has no supersession/retry path. Original D-009 records,
its historical bounded recovery rules and the independent-attestation path remain
unchanged. Global lease, cumulative monthly reservations of at most US$5, live
provider headroom checks, no paid-client retry, cleanup, credential/network
isolation, exact production transformation, trusted acceptance and draft-only
publishing remain required.

Required owner environment approvals, main-only execution and disabled admin
bypass remain in place. This proposal does not remove branch protection, submit
a review through another account, merge, deploy, enable unattended/repeated paid
work, change secrets, run a migration or contact customers. Existing protected
merge rules still apply. Owner risk acceptance is distinct from technical review.

The owner must personally accept this concrete policy after inspecting the tested
proposal, integrate it through the protected process, then create the separate
run-bound acceptance and approve the waiting stages. See
`docs/autonomy/WORKSPACE_OWNER_APPROVAL.md` for evidence, residual risk and the
unsigned operational template. Future owner exceptions require a new decision
and reviewed implementation; this one does not reset an earlier exception.

## D-011 — Care job pricing, GST and the Skycar service fee
Date: 2026-12-08
Status: Accepted by the owner (Marcel) on 8 December 2026.

Skycar sells the service to the customer (it is the principal, not an agent) and is
registered for GST. Technicians quote their own price **before GST**. Skycar adds a
**15% service fee** on that price, and GST (10%) is charged on the whole supply.
The customer always sees **one total price** up front; the breakdown appears on the
Skycar tax invoice, never as fees added during checkout.

Example: technician $200.00 + service fee $30.00 = $230.00, + GST $23.00 =
**$253.00** shown to the customer.

Once both sides confirm the job, Skycar pays the technician their full quoted price,
plus GST on it when the technician is GST-registered (Skycar normally claims that GST
back as a credit). Either way Skycar keeps the 15% fee.

All amounts are integer cents and each step rounds half up. The calculation lives in
`src/domain/care/pricing.mjs` and is server authoritative. Technician prices are
capped at $790,000 so the customer total stays within the existing quote limit.

Impact: quotes, checkout, receipts and payouts must use `careJobPrice` and
`careTechnicianPayout`; no other code may compute fees or GST. The owner's accountant
is to confirm the GST treatment before live payments.

## D-012 — Care checkout: pay after confirmation, held by Skycar
Date: 2026-12-11
Status: Accepted by the owner (Marcel) on 9 December 2026.

The customer pays only after Skycar confirms the booking (journey state `scheduled`), so
declined or rescheduled requests never need a refund. Payment uses Stripe embedded
Checkout on Skycar's own page; card, Apple Pay and Google Pay come from the payment
methods enabled in the Stripe dashboard. The amount is always the selected quote's
customer total from D-011.

The money is collected into Skycar's Stripe account and stays **held**. It is released
to the technician (Stripe Connect transfer) only after the job is done, the customer has
reviewed the work and both sides agree — built in a later change; there is no automatic
release. Refunds are made only by Skycar.

A payment is marked held by either a signed Stripe webhook
(`/api/v1/stripe/webhook`, `STRIPE_WEBHOOK_SECRET`) or the customer's return from
Checkout, which the server confirms with Stripe directly; both are idempotent. A
second paid session, or a paid amount that differs from the payment, is never held: it
is logged as `care_payment_needs_refund` for Skycar to refund in Stripe.

Stripe keys are environment specific: test keys outside production and live keys only
in production; the server refuses a mismatched secret key.

## D-013 — Technician payouts: automatic once both sides confirm
Date: 2026-12-12
Status: Accepted by the owner (Marcel) on 11 December 2026.

Each technician (expert) connects a Stripe Express account from **Technician →
Payouts**, telling Skycar whether they are GST-registered; Stripe collects their ID and
bank details directly. Skycar pays Stripe's fees and carries losses; the technician's
account only receives transfers.

When the technician has completed the job **and** the customer has confirmed the work,
Skycar **automatically** transfers the technician's payout from the held customer
charge: their full pre-GST price, plus GST on it when GST-registered (D-011,
`careTechnicianPayout`). Skycar keeps the service fee. The payout is triggered by the
customer's confirmation; a failure never affects that confirmation and leaves the payout
pending for operations to retry. One payout exists per journey and the Stripe
idempotency key is fixed per payout, so a retry can never pay twice.

"Both sides" means the customer confirmed the work **and** the technician on the paid quote
completed the job themselves (the `care.technician_complete` audit event written with
their completion). A job completed by operations does not count. Eligibility is checked
again before a pending payout is retried.

A payout is blocked (not sent) when the quote predates D-011 pricing, the customer's
payment is not held, the technician did not complete the job, or the technician has not
finished Stripe setup. Customer issue reports never release money.

Stripe webhooks use two endpoints with separate signing secrets: Skycar's own account
(`/api/v1/stripe/webhook`, Checkout payments) and connected accounts
(`/api/v1/stripe/connect-webhook`, only `account.updated` for that same account). An event
from the other source, with a connected-account context on the platform endpoint, or in
the wrong mode (test vs live) changes nothing.

Technician accounts are created with Stripe's Accounts v2 API, because Stripe refuses
`POST /v1/accounts` for new platforms. The technician's sign-in email is sent as the
required contact email. Skycar covers Stripe's fees and any negative balance on these
accounts; the owner must acknowledge that in Stripe before live payouts.

## D-014 — Refunds by Skycar staff only
Date: 2026-12-12
Status: Accepted by the owner (Marcel) on 8 December 2026 ("refunds only Skycar").

Only Skycar operations staff can refund, from the operations screen, in full, with a
written reason (10–500 characters). The staff account and reason are stored with the
refund. Technicians and customers can never trigger a refund, except by agreeing together to cancel (D-028).

A refund is refused once the technician has been paid; Skycar must reverse that transfer
in Stripe first. While a refund is being sent the payment is `refunding`, which blocks
payouts, new checkouts and work starting; if Stripe refuses, the payment returns to
`held`. A pending (unsent) payout stops when its payment is refunded. A payment made
after a refund is never held again; it is flagged for Skycar to refund.

Refunds made directly in the Stripe dashboard are recorded from the platform
webhook (`charge.refunded`, `refund.created`, `refund.updated`, `refund.failed`). The
details always come from Stripe's refund list for the payment intent, never from the
charge's optional `refunds` field. Partial dashboard refunds are stored on the payment and
shown to staff as a follow-up. If they can't be read or saved, the webhook returns an
error so Stripe retries.

Hardening after review of #197 (migration 20261214090000):
- A refund completes only when Stripe reports it `succeeded` for the full amount.
  `pending`, `requires_action` and unknown outcomes (timeouts) stay `refunding` with the
  approver, reason and refund id kept; staff can re-check, which reuses the same Stripe
  idempotency key and never refunds twice. Only a definite failure (`failed`, `canceled`,
  or Stripe refusing with no refund created) returns the payment to `held`.
- A payout is claimed (`sending`) in the database before its transfer is sent, under the
  same journey and payment locks a refund takes. A refund is refused while a payout is
  `sending` or `transferred`, and a payout can't be claimed once a refund has begun. An
  unknown transfer outcome stays `sending` until a retry resolves it.
- Starting work is re-checked in the database inside the start transaction: a journey
  with a payment that isn't `held` can't move to `in_progress`, for technicians and
  operations alike.

Second review of #197 (migration 20261215090000):
- Each Skycar refund approval is one attempt with its own id, used in the Stripe
  idempotency key and refund metadata. Only that attempt's result can settle it; older,
  failed, partial or unrelated refunds never do. Failures are decided from Stripe's full
  refund list for the payment.
- Any pending refund that isn't Skycar's current attempt (for example one started in the
  Stripe dashboard) moves the payment to `refunding`, blocking work start and payouts
  until it resolves. The requested amount is kept apart from the amount that has
  succeeded. Staff "Check refund status" on a dashboard refund only reads its status.
- "Check refund status" is its own command (`check_refund`). It can only follow up the
  refund already in progress; if that refund has since failed, no new one starts and staff
  see that the payment is still held. A new refund always needs a new written reason.
- Payout claims carry a token and a 5-minute lease. Only the current claim holder can
  release a payout, and only when no transfer exists. A payout already `sending` is
  reconciled first by looking up its transfer in Stripe; until that succeeds it stays
  `sending` and refunds stay blocked.
- Rollout note: the start trigger allows a journey with no payment row. The server still
  refuses that case before either start command runs, after #194's assignment check.

## D-015 — Review by risk: AI review for everything, a person for high-risk changes
Date: 2026-12-12
Status: Accepted by the owner (Marcel) on 12 December 2026. Takes effect once the
`main` branch settings below are changed by an admin. (D-014 is staff-only refunds, #197.)

Every pull request gets an independent AI code review. The reviewer did not write the
code; it posts the commit status `skycar/ai-review` (success or failure) on the latest
commit and leaves its findings as a PR comment. Only the AI reviewer sets that status
or turns on auto-merge.

Risk is decided by `.github/CODEOWNERS`, which GitHub enforces itself:

- **High risk (default):** every file is owned by Moogly88 unless listed as low risk.
  This includes server code, APIs and any `route.ts`, sign-in, anything whose path
  mentions Stripe, payments, payouts, checkout, refunds, auth, permissions, roles,
  migrations or secrets, SQL, configuration, CI, CODEOWNERS itself, this file and the
  roadmap. A change to any of them needs Moogly88's approval on the latest commit.
- **Low risk:** docs, tests, static assets and screen/UI code (`docs/`, `tests/`,
  `public/`, `src/components/`, `src/features/`, `src/app/` pages). No code owner, so
  these merge on their own once every required check and the AI review pass.

The AI reviewer also treats as high risk (and leaves for a person) any change that adds
server actions (`"use server"`), reads environment variables or secrets, or calls the
database from a low-risk path.

Approvals are only ever given by the person whose account gives them; no one approves
under another person's account.

Branch settings for `main` that put this into effect:

1. Required status checks: keep the existing ten, add `skycar/ai-review`.
2. Require review from Code Owners: on. Required approving reviews: 0. Keep "dismiss
   stale approvals" and "require approval of the most recent push".
3. Repository setting "Allow auto-merge": on.

## D-016 — A reported problem is fixed before anyone is paid
Date: 2026-12-23
Status: Built for #183 with these defaults. Marcel can change any of them.

- When a customer reports a problem with finished work, the same technician gets the first chance to come back and
  fix it at no extra cost. They offer a time; the customer accepts it or asks for another.
- If the customer reports a problem again after the fix, Skycar support takes over. Staff can also take over earlier.
- The technician's payout stays on hold throughout. Only the customer confirming the work can release it. Neither the
  technician nor staff can confirm for them.
- Money back is always a staff refund (D-014). A refund closes the problem, and cancels a booking that hasn't started.
- A fix visit takes up the technician's time, so new bookings can't overlap it.

## D-017 — Promises after the job
Date: 2026-12-23
Status: The guarantee and both periods are Marcel's decisions. The details below are defaults Marcel can change. The
warranty is built but hidden until Marcel decides who gives it.

- **7-day satisfaction guarantee, every service.** The customer has 7 days from the job being finished to say they aren't
  happy, even after confirming the work. The technician comes back and puts it right at no extra cost. After a fix, the
  7 days start again. Call it "Satisfaction guarantee", not a free touch-up.
- **2-year workmanship warranty, scratch and dent repairs only.** Counted from the job being finished. Written as given by
  Skycar, because the terms say the customer buys the service from Skycar. Switched on with `FEATURE_REPAIR_WARRANTY`, and
  shown only when the legal name and business address are set.
- A report uses D-016's fix visits. Reporting confirmed work counts as a new problem, so the technician gets the first
  chance again; a technician who has left goes straight to support.
- The technician is still paid when the customer confirms, so they may already have the money when a claim comes in. An unsent
  payout waits until the customer confirms again.
- Neither promise limits the customer's legal rights, which can last longer. The wording follows the ACCC's rules for a
  [written warranty](https://www.accc.gov.au/business/selling-products-and-services/warranties): who gives it, with address
  and contact details, how to claim, who pays, how long it lasts, and the required paragraph about services, word for word.

## D-018 — Pay upfront, a fixed price, and extra work on site
Date: 2026-12-23
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Off until `FEATURE_EXTRA_WORK=true`.

- **The accepted price is the full price.** The customer pays it before the work starts, and nothing is added to it later.
- **Extra work is the only addition, and only with the customer's yes.** On site, the technician taps "Additional work", says
  what is needed and gives a price before GST. The customer sees one total (D-011) on their booking page, and approves by paying
  there. The technician is told not to start that work until it is paid.
- **If the customer says no,** the original job goes ahead at its original price.
- The technician can take a request back. Finishing or cancelling the job ends an unanswered one. One request waits at a time.
- A technician can send extra work from one hour before the appointment until they finish the job.
- Each extra is its own Stripe payment in `care_extra_work`, with its own refund and technician payout. Skycar holds it like the
  booked payment: an open problem holds it too, and it is released when both sides confirm (D-013).
- Staff refund one extra, or all of them with the whole job (D-014). A payment that arrives after a request has ended is kept
  apart as unapproved and raises a staff alert, so staff refund it.
- **The customer is told how they are protected** next to the pay button: no extra costs, nothing added without their OK,
  Skycar holds the payment, problems are dealt with before the technician is paid, and the D-017 promises.

## D-019 — Every repair needs before and after photos
Date: 2026-12-23
Status: Before photos asked for by Marcel on 23 December 2026. Changed by Marcel on 1 January 2027: compulsory for every repair
and paint job, not for cleaning. The details below are defaults Marcel can change.

- **Every repair and paint job needs one to three before photos to start and one to three after photos to finish**,
  "Something else" jobs (D-036) included. This applies to Skycar staff who record it too. The database enforces it.
- **For cleaning and detailing the photos are optional**, because there are too many angles. The technician can still add them.
- The technician takes the before photos on arrival. They open when the technician taps "I'm on my way" or "I'm already here"
  (D-059). Staff who record a job can save them up to an hour early. Saved photos can't be replaced.
- The customer sees the before photos once work starts, and both sets when the job is done.
- Jobs already under way when this is released have no before photos and can still be finished.
- A return visit to fix a repair (D-016) needs its own before and after photos before the technician can finish it. The customer
  sees them next to the first visit's photos once the visit is over. Problems fixed on the spot, or settled by support, don't.
- Needs `20270219090000_care_job_photo_rules.sql`, which runs before the website that uses it.

## D-020 — The customer finishes the job on the day
Date: 2026-12-24
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Automatic finishing is off until
`AUTO_FINISH_JOBS` is set, and covers only Stripe test payments with `practice`. Real payments need Marcel's yes and `on`.

- **When the technician is done, the customer decides that day.** The main button (now "Sign off", D-023) releases the payment.
  A smaller **"Reschedule technician"** is for work they aren't happy with: it opens the D-016 fix visit and the payment stays held.
- **If they do neither, the job finishes by itself and the technician is paid.** This happens at midnight at the end of the next day,
  Adelaide time (D-063).
- They are reminded by email at about 6 pm on that last day. The booking page, the payment
  message and the terms say it happens, and only while it is switched on.
- It never happens while a problem is open, after a refund has started, or once Skycar support has had to settle a problem.
  After a fix visit, or when the customer takes the problem back, a new day starts.
- The 7-day guarantee (D-017) runs from then, exactly as if the customer had signed off the work.
- Jobs more than two days late are left for the customer or staff, so switching this on never pays out a backlog.
- The technician is asked to have the customer look at the car before leaving, and sees the answer.

## D-021 — A technician's price far above the AI estimate
Date: 2026-12-24
Status: Marcel asked for prices that stay close to the estimate, so quotes look trustworthy. The details are defaults Marcel can change.

- **There is no price limit.** A technician always confirms the final price, so any price can still be sent.
- More than 25% over the top of the estimate's range counts as far above. Of 54 real 2026 quotes compared with the
  current prices, one went past that.
- The technician is asked to check the price and must explain it in at least 30 characters, not 5. The server checks this too.
- The customer sees "Well above the AI estimate" with the technician's reason on that quote.
- Low prices, partial estimates and jobs without an estimate work as before.

## D-022 — Mobile service, and what we need on site
Date: 2026-12-24
Status: Marcel's decision. Where it is shown is a default Marcel can change.

- **Skycar comes to the customer**: home, work or another place.
- **Every job needs** an off-street spot, such as a driveway or garage, and power within 20 metres.
- **Cleaning and detailing also need** a water tap.
- Customers see this on the first page, when choosing a service, when giving their area, when entering the address, on a
  confirmed booking and in the terms. It is information only: nothing asks them to tick it or stops a request.
- The list lives in `src/domain/care/site-needs.mjs`. Change the terms with it.

## D-023 — The customer signs off the work to get the invoice
Date: 2026-12-26
Status: Marcel's decision. The details are defaults Marcel can change. Builds on D-020 and replaces its button name.

- **Signing off is the last step of every booking.** The button is "Sign off the repair" (or "service" for cleaning and
  detailing). The progress steps end with "Sign off", and My Jobs says when it is needed.
- **The invoice comes with the sign-off.** It shows on the booking straight away. The page only says so while invoices are on.
- Nobody can be made to press a button, so D-020 still applies: an unanswered job finishes by itself, and the invoice follows.
- A job that is never signed off, for example while a problem is open, gets its invoice 7 days after the work was done.
  Customers are entitled to proof of what they paid, so it can't be withheld for good.

## D-024 — The damage in the photo sets the AI estimate
Date: 2026-12-26
Status: Marcel's decision ("the customer price will be decided based on the damage"). The details are defaults Marcel can change.

- When the AI is sure of a mark in the customer's photo, its kind, size and depth set the estimate for that panel. Otherwise the
  price comes from the panel and damage type the customer selected, as before.
- The estimate waits up to 20 seconds for photo checks that are still running, then goes ahead without them.
- A technician still confirms the price (D-021 is unchanged).

## D-025 — The technician's warranty reserve
Date: 2026-12-26
Status: Marcel's decision: **10% of each payout, up to $1,000 for each technician**, and Skycar stands behind the warranty (D-017).
The details are defaults Marcel can change. Off until `TECHNICIAN_RESERVE` is set, and `practice` covers only Stripe test
payouts. Real payouts need Marcel's yes, and a lawyer and accountant first ([details](TECHNICIAN_RESERVE.md)).

- It pays for redoing work when the technician who did it can't or won't. They always get the first chance, at no charge.
- It counts the whole payout, including any GST, for jobs and extra work. When some is used, later payouts top it up.
- **Nothing is kept from a technician who hasn't agreed.** They agree on their Pay page, and until then are paid in full.
- What is left goes back once they have no open jobs or problems, and the guarantee and warranty on their last job have ended.
- Staff pay money out themselves and record it. The app never sends reserve money by itself.

## D-026 — Chat between the customer and the technician
Date: 2026-12-26
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Off until `FEATURE_CHAT=true`.

- **The customer and the technician can message each other in Skycar.**
- **The chat blocks personal details**, so jobs stay in Skycar: phone numbers, email and street addresses, links, social media
  and bank details. The message isn't sent, and the sender is told why.
- **It opens as soon as a technician's quote comes in**, so they can discuss the repair and agree on a day and time before the
  customer chooses. The customer books what is on the quote, so the technician puts any new time or price there.
- It closes when the 7-day guarantee is over, or for a technician the customer didn't choose, when they choose another.
- Skycar staff can read it, and both sides are told so. Photos can't be sent in it.
- While the chat is on, technicians don't see the customer's phone number. With it off, they do, so they can always reach them.
- See `docs/MESSAGES.md`.

## D-027 — Cleaning and detailing prices set in advance
Date: 2026-12-26
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Off until `FEATURE_CLEANING_PRICES=true`.

- **Technicians set their cleaning and detailing prices in advance**, for each service and car size, on their own page.
  Customers see the prices before giving any contact details. **Repairs are still quoted per job.**
- Five services (exterior clean, inside and out, deep interior, exterior detail and polish, full detail) and three car sizes.
- D-011 applies unchanged: the technician types their price before GST, and the customer sees one total.
- Publishing a price is the technician's agreement to it, so a booking needs no confirmation by staff or the technician. The same
  checks run as when staff confirm one: area, insurance, published hours, blocked times and other bookings.
- There is at least 3 hours' notice and 30 minutes between jobs.
- An unpaid time is held for an hour, then others can book it. The customer keeps their request and can choose again.
- A price a customer has been shown stands for 24 hours, even if the technician changes their list.
- A technician without a price can still be asked for a quote, as before.

## D-028 — Cancel together, with an immediate refund
Date: 2026-12-26
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Off until `AGREED_REFUNDS` is
set: `practice` covers only Stripe test payments, and `on` (real refunds without staff) needs Marcel's own yes. Amends D-014.

- **If the customer refuses extra work, only the quoted repair goes ahead**, at its price.
- **If the customer and the technician agree to cancel, the customer is refunded immediately**, in full, including extra work
  they paid for. The technician isn't paid for the job.
- Either one asks from the booking or job page, from the moment it is booked and paid until the work is marked done. The other
  agrees or keeps the job. Nobody can agree for the other, and an unanswered question changes nothing.
- The reason comes from a fixed list, so contact details can't be passed on.
- Agreeing cancels the job in the database first, then sends the refund to Stripe. If Stripe can't be reached or refuses, the
  scheduled run tries again for a week and staff get at most one email a day. Repeating it never refunds twice.
- Once a technician has been paid for any part of the job it can't be cancelled this way.
- Without the technician's agreement, customers can still ask Skycar to cancel before the work starts, and staff still decide
  every other refund (D-014).

## D-029 — Technicians nearby, and no travel fee
Date: 2026-12-26
Status: Marcel's decision ("I would just try to narrow down location with technician"). The details are defaults Marcel can change.

- **Customers never pay extra for distance.** Skycar sends each job to technicians who are close enough instead.
- Each technician chooses where they start from and how far they go; 25 km is suggested. See [JOB_DISPATCH.md](JOB_DISPATCH.md).
- The job still goes to every technician who matches, not only the nearest.
- Technicians and customers both see roughly how far apart they are.

## D-030 — How long a customer waits, and what they see
Date: 2026-12-26
Status: Marcel's decision that **a customer must never wait without knowing what is happening**, that the screen starts with
connecting to available technicians, and that **they get a message that they can close the app** and another when a technician
answers. The times are defaults Marcel can change.

- We aim for a first quote within 1 hour and a confirmation within 1 hour, counted from 8 am to 6 pm, Adelaide time.
- A saved technician has 2 of those hours alone with the job. It was 24 hours.
- Technicians get one reminder halfway. When the time has passed, staff are told, and then the customer.
- The screen shows only what is true: real numbers, no made-up activity, and no promise of an email while email is off.
- Staff still confirm each booking by hand. See `docs/WAITING.md`.

## D-031 — Job filters, with a radius from where the technician is
Date: 2026-12-26
Status: Marcel's decision (a filter page "like a dating app", with a radius from the technician's exact location). The details
are defaults Marcel can change. Builds on D-029.

- Technicians have one Job filters page: a radius slider, their location or usual postcode, and the kinds of job they do.
- Sharing a location is optional. It counts for 12 hours, then the usual postcode does, so nobody misses work with the app closed.
- Only the latest location is kept, to about 100 metres, and then deleted. Customers and staff never see it, and the distance
  customers see is always from the usual postcode.

## D-032 — Technician photos and the Verified Skycar ID card
Date: 2026-12-26
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **Every technician must have a proper photo of themselves, checked against their ID at sign-up.** Staff look at the ID and don't keep a copy.
- **Customers don't see the photo while they compare quotes.** It appears once they have booked. Skycar reads that as confirmed and
  paid, so nobody can book, look and cancel.
- **After booking the customer can open a Verified Skycar ID card**, with photo, name, registration, ABN and insurance.
- "Registration" is a Skycar number, because the ABN is already the business registration.
- "Verified technician" shows only while the photo, ABN and insurance were checked by staff and the insurance is current.
- See `docs/TECHNICIAN_PHOTOS.md`.

## D-033 — Technicians without a business name
Date: 2026-12-26
Status: Marcel's decision ("Become a premium Skycar contractor"). The details are defaults Marcel can change. Off until
`FEATURE_CONTRACTORS=true`, which waits for a lawyer.

- **A sole trader with their own ABN can apply without a business name.** They are contractors, not employees. ABN, insurance and
  staff approval stay the same, and staff also check that the ABN is in the person's own name.
- Customers see a short name, such as "Sam E.", wherever a business name would be.
- "Premium" is only the name of this way to apply. Customers never see it, and it has nothing to do with the paid preferred
  technician membership: no fee, and no quotes shown first.
- The page never promises work or income. How it works: [CONTRACTORS.md](CONTRACTORS.md).

## D-034 — Price first, then the two agree on the time
Date: 2026-12-27
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **The technician only approves the AI price, or changes it and says why.** All waiting customers are in one list, so many can be
  answered quickly.
- **The customer sees the technician and the price straight away. The one they choose agrees on the day and time with them in the
  chat.** One suggests a time, the other accepts it or suggests another.
- Accepting a time confirms the booking and the customer pays then. Skycar staff no longer confirm it. This replaces "staff confirm
  each booking by hand" (D-030) for these quotes. Quotes that come with a time (staff quotes) are still confirmed by staff.
- A price can be chosen for 7 days. A listed reason is enough for a different price; own words are needed for "Something else" and for
  a price far above the estimate (D-021).
- The chat still opens with the first quote. Marcel was asked whether it should wait until the customer has chosen.
- See `docs/QUICK_QUOTES.md`.

## D-035 — Staff sign in with a phone code
Date: 2026-12-28
Status: Claude's suggestion after the security check. Off until `FEATURE_STAFF_TWO_STEP=true`, which waits for Marcel to set up a phone.

- Staff pages need a code from an authenticator app as well as the password. Customers and technicians are never asked.
- Connecting a phone needs a fresh emailed link. See `docs/STAFF_SIGN_IN.md`.

## D-036 — Quotes for anything that isn't a car
Date: 2026-12-29
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **Customers can get a quote for anything, not only a car: they upload a picture, describe it and get prices from technicians
  directly.** It is a separate path that skips the car scan.
- **It sits with the other services** on "How can we help?", as "Something else".
- One to ten photos (it was three until 29 December 2026), because technicians price from them. The AI gives no estimate.
- **Every photo is shown to the customer before the request can be sent.** One that fails can be tried again or removed.
- Only technicians who ticked "Anything that isn't a car" are asked. Those who confirmed their jobs earlier must tick it.
- See `docs/OTHER_JOBS.md`.

## D-037 — The customer sees every photo before sending, and may be unsure of the panel
Date: 2026-12-29
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **Every photo is shown to the customer before the request can be sent.** A photo the phone can't show isn't added, and the last
  step shows all of them again. "Send my request" stays off until each one is on the screen.
- A customer who can't tell the panel taps "I'm not sure which panel". A technician confirms it from the photos and prices the whole
  job, without an AI price. Customers who choose a panel still get their price as before.

## D-038 — A sound and a note when a technician answers
Date: 2026-12-29
Status: The rule in bold is Marcel's decision. The details are defaults Marcel can change.

- **A unique sound tells the customer that a technician has replied.**
- It plays while Skycar is open, together with a note that opens the reply. A closed web app can't play its own sound; Marcel was asked
  about text messages for that.
- It plays once for each reply, and only when the phone allows it. The note always shows.
- See `docs/REPLIES.md`.

## D-039 — The "How Skycar works" film, on the test site only
Date: 2026-12-30
Status: The rule in bold is Marcel's decision. The details are defaults Marcel can change.

- **The test app has the film**, behind a small "See how it works" link on the first page. It isn't a second booking button.
- Real customers don't see it yet: it names the warranty, which waits for the lawyer, and an alert on the phone, which isn't built.
  The link, the page and the film's address only exist when `SKYCAR_ENV` is `staging` or `demo`. Anything else hides them.
- The film shows a real repair, so it is kept in private storage (bucket `films`), never in this repository. The app hands out a
  link that lasts an hour. Nothing is downloaded until someone taps play.

## D-040 — One way to book, wherever you start
Date: 2026-12-30
Status: The rule in bold is Marcel's wish. The details are defaults Marcel can change.

- **Booking from the Garage or My Jobs works the same as every other booking, with photos.**
- A car chosen in the Garage is filled in already, and the booking is saved to the account, so it shows in My Jobs.
- See `docs/ONE_BOOKING_FLOW.md`.

## D-041 — A Garage for every customer
Date: 2026-12-30
Status: The rule in bold is Marcel's wish. The details are defaults Marcel can change.

- **Every customer gets a Garage that keeps their car, jobs, invoices and technician together**, also when they book without an account.
- It opens only for someone who confirmed the email on the booking. A number plate alone never opens or links anything.
- A booking from another phone is asked about first ("Is this yours?"), because an email can be mistyped.
- Saved car details that nobody claims are deleted after a year.
- See `docs/GUEST_GARAGE.md`.

## D-042 — Regular cleaning, one visit at a time
Date: 2026-12-31
Status: The rule in bold is Marcel's wish. The details are defaults Marcel can change.

- **Cleaning can be an ongoing add-on, promoted in the app, with clear packages and a pre-sale detail.** It looks different from a repair: silver cards.
- Every 2 or 4 weeks, for the three regular cleans. Details aren't repeated.
- The customer books and pays each clean. No automatic card payment, no minimum and no discount.
- One reminder email a week before. If the customer does nothing, nothing happens.
- Two new packages: basic interior with windows, and pre-sale detail. Technicians set the prices, as for every clean (D-027).
- See `docs/CLEANING_PLANS.md`.

## D-043 — News for technicians
Date: 2026-12-31
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **Technicians have their own news page, with cleaning and detailing kept apart from scratch and dent repair.**
- **News can be for everywhere or for chosen places, and each technician sees only what is for where they work.**
- **A discount from a supplier goes to the technicians.** No prize is promised until it is decided.
- See `docs/TECHNICIAN_NEWS.md`.

## D-044 — Every technician needs the membership after the trial, and good work earns the top spot
Date: 2026-12-31
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Off until technicians can pay in the app.

- **After 6 months every technician needs to pay to keep receiving jobs.** $99 a month, stop at any time, as before.
- **"You focus on the job. We take care of the rest."** leads the membership page.
- **Customers see the best-rated technicians nearby first.** This replaces "Preferred technicians" and "Further technicians".
- The trial starts on the day a technician is approved. Without the membership they get no new jobs, but finish booked ones and are paid.
- Everyone gets at least 30 days' warning when the rule is switched on.
- A technician without ratings counts as 4.5 stars. 10 km further away counts like a tenth of a star.
- See `docs/MEMBERSHIP.md` and `docs/JOB_DISPATCH.md`.

## D-045 — Goal lists that unlock badges
Date: 2026-12-31
Status: The rule in bold is Marcel's wish. The details are defaults Marcel can change.

- **Customers and technicians each have a list of goals, like a reward unlock list.**
- Each goal unlocks a badge. No reward worth money is shown until Marcel has chosen one.
- **At $5,000 turnover a technician is sent a surprise gift, and a second at $15,000. Turnover is the technician's
  own, without GST and the 15% fee. The technician sees a bar with a locked gift, not what it is or that it follows from turnover, and is told when
  it is unlocked.**
  It stays off (`TECHNICIAN_PACK`) until the lawyer and accountant have answered.
- **A customer unlocks one surprise reward at $2,000 spent in total, on the same kind of bar, with a note when they are close. The amount is never
  mentioned to them. The bar lives in the Garage, and setting up the Garage opens it.
  An extra car gives 50 bonus points and a referred friend 250. The bar has a dot every 250 points. Five friends who each finished a first job
  unlock a second surprise.** It stays off (`CUSTOMER_REWARD`) until the reward exists and the lawyer and accountant have answered.
- Only real, finished jobs count, and any rating counts, high or low.
- See `docs/GOALS.md`.

## D-046 — Referrals give points, not money
Date: 2027-01-01
Status: The rule in bold is Marcel's decision. The details are defaults Marcel can change.

- **A referral gives the customer 250 points on their reward bar. Nobody gets money off any more.**
- The friend's first finished job counts at any price, and the friend can refer others the same way. Nothing for a friend's friends.
- Inviting shows only while the reward bar is on, so nobody is promised points they can't see. Money already given stays.
- See `docs/REFERRALS.md`.

## D-050 — The technician's own calendar
Date: 2027-01-01
Status: The rules in bold are Marcel's. The details are defaults Marcel can change.

- **Each technician has their own Skycar calendar with every booked job, week by week, opened from the bar at the bottom. They block days in the same place.**
- **It has to feel premium and simple, and show that the work makes them good money without surprise costs.** So the week opens with what the booked jobs pay, and every job shows its own amount.
- The amounts are what really arrives (their price, GST if they charge it, less an agreed reserve), from confirmed jobs only. No forecasts.
- Every technician page is black and silver, like the calendar and the rest of the app. Staff pages stay white. Marcel hasn't chosen this page by page; it follows from black and silver through the whole app.
- See `docs/TECHNICIAN_CALENDAR.md`.

## D-047 — When do you need it: a window, offered times and a 24-hour service
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **A customer says when they need it: in the next 7 or 14 days, with a preferred day if they like. Technicians send times from their
  calendar with the price, and the customer taps one.** That books it. This changes D-034, where a price never came with a time.
- **Someone in a hurry can pay a fixed extra for a start within 24 hours. All of it goes to the technician: no 15% service fee.**
- **Top technicians see these jobs first for about an hour, then everyone. They earn that with 50 finished jobs
  and an average of at least 4.8, never by paying.** The minimum of 5 ratings is a default.
- The extra is $80 for the technician and $88 for the customer with GST. Nobody pays it if the work doesn't start in time.
- The 24-hour service is off until `RUSH_SERVICE` is set. See `docs/RUSH_SERVICE.md`.

## D-048 — Three technician levels
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **The top level takes 50 finished jobs and an average of at least 4.8 stars.** It also takes at least 5 ratings.
- **The top level gets one free instant payout a week.** That is built separately and reads the same rule.
- The level in between, Pro, takes 10 finished jobs, 3 ratings and an average of 4.5.
- Declined jobs and the membership never count, and levels don't reset.
- Off until `TECHNICIAN_LEVELS=on`. See `docs/TECHNICIAN_LEVELS.md`.


## D-049 — Past repairs on a technician's profile
Date: 2027-01-01
Status: The rule in bold is Marcel's decision. The details are defaults Marcel can change. Off until `FEATURE_REPAIR_PHOTOS=true`.

- **Customers see a technician's rating and photos of their past repairs before they book.**
- A repair is shown only if its customer said yes after the job. They can take it back at any time.
- Skycar staff cover number plates, people and house numbers on a copy, and check it, before it is public.
- It goes by itself when the job is refunded or a problem is open. Cleaning photos are never used.
- See `docs/REPAIR_PHOTOS.md`.


## D-052 — Someone else pays for the booking
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Off until `PAYER_LINKS` is set.

- **The customer makes the booking and sends the payment to someone else. Skycar holds the money until the job is done.**
- **The customer is told as soon as the other person has paid.**
- The link works for 48 hours, and never into the last 2 hours before the appointment.
- The customer keeps control: only they sign off or cancel. A refund goes back to the card that paid.
- The other person sees a first name, the car, the work, the technician, the time and the price. Nothing else about the customer.
- See `docs/PAYER_LINKS.md`.


## D-054 — Instant payouts for technicians
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change. Off until `INSTANT_PAYOUTS` is set. Real payouts need Marcel's yes and `on`.

- **The normal payout is free and arrives in a couple of days. An instant payout costs the technician 1%, what Stripe
  charges, with no margin for Skycar.**
- **Top technicians get one free instant payout a week.** After that they pay the fee, like everyone else. "Top" is the same rule
  as for the 24-hour service (`care_top_technicians`), and a week runs Monday to Sunday in Adelaide.
- The normal payout still happens by itself, so nobody has to tap anything to be paid.
- An instant payout sends everything that is ready, up to Stripe's limit of $9,999. The technician sees the fee before they tap.
- If the bank sends it back, the free one is given back, or the next one has no fee.
- See `docs/INSTANT_PAYOUTS.md`.


## D-055 — Asking every customer for a Google review
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **After rating the technician, the customer is asked for a Google review of Skycar, with one tap, and reminded once a day later.**
- **Everyone is asked.** The stars they gave are never looked at, because Google doesn't allow asking only happy customers.
- A review never earns points, credit or a gift. Google removes rewarded reviews.
- The reminder is an email. It goes to each person once, whether or not they rated, and has a link to stop it.
- Off until Skycar has its own Google Business Profile and its link is in the settings.
- See `docs/GOOGLE_REVIEWS.md`.

## D-056 — Tap a free time, pay straight away
Date: 2027-01-01
Status: The rule in bold is Marcel's decision. The details are defaults Marcel can change.

- **A customer who picks one of the technician's free times can pay at once. Nobody has to say yes first.** This changes D-034, where
  every time waited for the other side. A time that isn't on the list still does.
- Free means: inside the technician's published hours, not blocked, not booked, and at least two hours away.
- The time is held for one hour. Unpaid, it opens again, and the customer keeps the technician and the price.
- "Booking confirmed" and the technician's "New job" emails are sent once it is paid.
- See `docs/QUICK_QUOTES.md`.

## D-057 — Suggested times are spread over the day
Date: 2027-01-01
Status: The rule in bold is Marcel's decision. The details are defaults Marcel can change.

- **Skycar suggests no time before 8 am, unless the technician chooses to start earlier.** They do that by adding the time to their price,
  or by having hours that never fit a start from 8 am.
- Suggested work is also done by 6 pm. A 24-hour job can be earlier or later when nothing else fits.
- With a preferred day, the three times are a morning, a midday and an afternoon on that day. Otherwise they are on the next free days.
- A customer who suggests their own time can start at 8 am or later. Cleaning price lists still show every free time in the cleaner's hours.
- See `docs/RUSH_SERVICE.md`.

## D-058 — Payments outside Skycar aren't accepted
Date: 2027-01-01
Status: The rule in bold is Marcel's decision. The details are defaults Marcel can change.

- **Technicians may not take payment for a Skycar job outside Skycar. If they do and don't declare it, their account is paused or
  blocked, and Skycar handles no warranty for that work.**
- It is about jobs that came through Skycar, extra work included. Work they find themselves isn't affected.
- It is wording only, on the membership page and where technicians apply. Staff decide each case; nothing happens by itself.
- It says what Skycar does for the technician. It doesn't take away the customer's rights under Australian Consumer Law.
- It also belongs in the technician contract, once the lawyer has answered question 8 in `docs/CONTRACTORS.md`.

## D-059 — "I'm on my way" opens the job
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **The technician confirms a job as their next one as they set off. From that moment the customer is told, the trip shows, and
  photos can be added.** It is one tap, which also opens Google Maps.
- Someone who forgot taps "I'm already here" at the door. It opens the same things, and the customer sees "has arrived".
- Only one job at a time is the next one. Choosing another pauses the first, and its customer sees that updates are paused.
- It needs the day of the booking and a held payment. Work still starts at the booked time.
- There is still no live map: a website can't read the phone's location while Google Maps is open.
- See `docs/TECHNICIAN_TRIPS.md`. Needs `20270224090000_care_on_my_way_opens_job.sql`, just before the website that uses it.

## D-060 — A booked job is one step at a time
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions, after doing a job on a phone. The details are defaults Marcel can change.

- **The job in progress is organised into job information and an easy way to tap through: start driving, arrived, before photo,
  the price matches the repair, after photo, repair completed.**
- **Once a job is confirmed the technician sees only what they're paid, not the AI quote.** "Confirmed" starts when the customer picks them.
- **Saving a photo never sends the page back to the top.**
- "The price matches" is the technician's own check before starting. "No" leads to additional work (D-018). The booked price never changes.
- Photos stay compulsory for repairs and optional for cleaning (D-019). The page says which photo is missing and which are saved.
- No database change. See `docs/TECHNICIAN_TRIPS.md`.

## D-061 — Technicians have a Profile page with their settings
Date: 2027-01-01
Status: The rules in bold are Marcel's decisions. The details are defaults Marcel can change.

- **A Profile button in the technician's bottom bar. "Your profile", goals and the rest leave the job inbox.**
- **Settings: turn off visibility, delete the account, update the profile, change the password, change payment information.**
- Turning visibility off stops new jobs. Booked jobs carry on, and prices already sent can still be chosen.
- The description and phone number change at once. Name, business name, ABN and insurance change after staff check them.
- Bank details are changed on Stripe's own page. Skycar never sees them.
- An account can't be deleted while a job, sign-off, problem, payout, 7-day guarantee or warranty reserve is open. Records of finished
  jobs are kept for tax law and past customers.
- See `docs/TECHNICIAN_PROFILE.md`, with three questions for the lawyer. Needs `20270225090000_care_technician_settings.sql`, just before
  the website that uses it.

## D-063 — Customers have until the end of the next day to sign off
Date: 2027-01-02
Status: The rules in bold are Marcel's decisions. The legal wording is a draft for a lawyer.

- **A job nobody answers finishes by itself at the end of the next day, no longer the same day**, so paint can be looked at in daylight.
  This changes D-020. Needs `20270227090000_care_sign_off_next_day.sql`, just before the website that says so.
- The draft terms now say what Skycar is responsible for, what happens when a customer stops a job halfway, and that one technician
  business belongs to Skycar's founder. The guarantee page says what the 2-year warranty doesn't cover.
- Adding a booking from another phone needs the phone number on it (`docs/GUEST_GARAGE.md`).
- **Customer details are hidden from technicians as far as the job allows.** They see the first name only, never the phone number while
  the chat is on, and no address before the booking or after the sign-off. A return visit shows the address again.

## D-068 — The technician app is built around the next job, the answer and the pay
Date: 2027-01-02
Status: Marcel agreed to the structure in bold from a picture. The details are defaults Marcel can change.

- **The bottom bar is Jobs, Calendar, Pay and Profile.** Payouts is now called Pay.
- **Jobs starts with this week's pay and the next job, then short rows for what needs an answer.** "I'm on my way" is on the next job itself.
- **A request fits one screen, with Approve always at the bottom.** This changes D-034: the answer is given on the request's page, not in
  the list, and "Next request" leads on to the next customer.
- **Pay shows the money that is on its way and the money that was sent, job by job.** An unpaid booking is never counted as money on its way.
- No database change. See `docs/TECHNICIAN_INBOX.md`, `docs/QUICK_QUOTES.md` and `docs/TECHNICIAN_PAY.md`.

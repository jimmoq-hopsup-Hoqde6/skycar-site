# Skycar: first 30 days of bot work

Prepared 4 December 2026, Australia/Adelaide. Coordinator: project-manager.
Machine-readable companion: [MONTH_ONE_TASKS.json](MONTH_ONE_TASKS.json).

This is the detailed task backlog requested by Marcel. It is a planning document,
not an executable task registry, acceptance signature, budget increase or release
approval. The numbered month starts on the approved activation date, currently
unset. Preparation can start now. Target windows describe sequencing, not promises
that all tasks will finish in 30 days. Dependencies and observed evidence govern
execution. A blocked task stays blocked; the calendar never makes it a pass.

## Intended month outcome

A reviewed, reliably testable private-pilot mobile-web customer → technician →
completion → Garage experience, with honest security/device/recovery evidence,
and an unattended draft-production cycle if its separate activation gates pass.
Current source is a Next.js web application. This month does not promise native
iOS/Android binaries, store submission, a public commercial launch, real repair
work, live payments/payouts or external messaging. The payment/notification tasks
prepare existing requested contracts rather than inventing a new provider or
silently starting live financial/customer operations.

## Starting evidence and active work

- Main was `6b91e2d6ca3a3005453dc1886700af7fe0dca584` when this plan was prepared.
  Re-fetch main and all related PR heads before every real assignment.
- PR146 is the tested role-aware sign-in draft; reuse it instead of implementing
  it twice. Human review and the reviewed full-integration/release path remain.
- PR147 is the durable sequential queue foundation. All eight exact-head
  workflows passed. It has no installed provider/publisher/scheduler service.
- PR148 proposes budget settlement; its 24-hour observed-cost assumption needs
  complete-cost evidence or explicit reviewed reconciliation. PR149 proposes
  standing monthly authorization and still retains per-run environment review.
  None of these draft/proposed controls is activated by this month plan.
- `docs/qa/staging/connected-journey-20261203.md` records one real synthetic hosted
  happy path on `6ef33e4`. Its final result supersedes earlier intermediate
  unverified paragraphs where stated. Do not blindly replay older setup tasks.
- Dated exceptions did not persist during an automated attempt; that is not yet
  proof of an app defect. The availability evaluator already exists; enforcement
  wiring must reuse it rather than create a second availability engine.
- Existing issues are linked below. Do not create duplicate bug/feature issues
  just because a planning card has a new M1 identifier.

## Operating rules for every bot

1. Read the actual current task, dependencies, DECISIONS.md and relevant contracts.
   Record exact source, worker identity and output before describing work as done.
2. Invoke only relevant roles, at most three preparation specialists concurrently;
   use one paid coding worker at a time only after approved activation. One writer
   owns each shared file/migration. Idle roles need not consume paid sessions.
3. These proposed scopes are not execution allowlists. Before paid implementation,
   compile a reviewed closed manifest with exact baseline hashes, allowed files,
   fixed acceptance probe, project, request fingerprint and authorized maximum cost.
   Plan fields for executable task ID/source/fingerprint/budget deliberately stay
   null. Arbitrary issue descriptions are not executable instructions.
4. Conditional fixes require reproduction first. If no defect is reproduced, a
   human/coordinator-reviewed not-needed disposition with evidence can satisfy the
   dependency; it is not labelled a passing implementation. Assessment/report tasks
   can report blocked upstream gates without pretending those gates passed.
5. Re-resolve source after every integration. Never pre-authorize unknown future
   SHAs, silently rebase an acceptance, reuse D009/D010 or reset reservations.
   Human review and passing integration evidence remain distinct from AI advice.
6. Preserve current spending authority. The last observed conservative December
   ledger reserved 487/500 US cents. The prior A$100 weekly operating ceiling does
   not override the smaller technical ceiling. No exchange rate, final charge or
   new provider allowance is assumed. Reconcile evidence before proposing changes.
7. No bot signs owner acceptance, impersonates a human reviewer, grants roles,
   reads/reveals secrets, purchases a service, sends a customer message, merges,
   deploys or runs hosted migrations from this backlog. Such actions need their
   existing explicit authorization and reviewed mechanism. No auto-merge exception
   is introduced here, including for tests/docs.
8. Use synthetic local/disposable fixtures by default. Hosted acceptance first
   needs an exact staging revision, fixture inventory, allowed mutations, existing
   authorized sessions and cleanup/evidence plan. Do not create identities or
   elevate a customer to make testing convenient.
9. Every task handoff includes exact source/PR; output and scope; actual commands;
   result/untested tiers; schema/config effects; costs only if execution occurred;
   unresolved findings; human disposition where required; next owner. Secrets,
   real customer data and raw private object paths never belong in evidence.
10. Completion means accepted outcome, not a generated PR or a scheduled wake-up.
    Human reviewer unavailability, missing capabilities, uncertain paid outcomes,
    stale source, failed CI or budget exhaustion stop the affected execution.

## Setup track and four delivery windows

The PRE-ACTIVATION cards run before the paid delivery month. Preparation for any
product card may also start early without paid or hosted actions. The monthly
clock does not begin while we are still installing or authorizing the service.

| Window | Main outcome | Exit evidence |
| --- | --- | --- |
| PRE-ACTIVATION | Queue/control review, executor simulation, hosting, unified spending, first reviewed batch and canary | Reviewed exact implementation, owner-approved limits/authority, installed service and observed canary; otherwise the month has not started |
| Days 1–7 | Current source/fixture refresh, role-entry checks, reproductions and availability contract | Deterministic reproductions, privacy/evidence matrix and unresolved product decisions listed |
| Days 8–14 | Bounded confirmed fixes, customer/technician retry recovery and contract-required availability work | Exact candidate CI, failing-before/passing-after regressions and no duplicated commands/history |
| Days 15–21 | Contract-required confirmation availability, security/recovery, performance and device checks | Isolated DB/browser/race matrices; real device results separated from emulation; measured baselines |
| Days 22–30 | One accepted candidate, performance/recovery/security evidence and private-pilot recommendation | Reviewed staging provenance, negative/allowed journey, restore/device evidence, defect register and next-month queue |

P0 is the critical gate/safety path. P1 is the core experience/reliability queue.
P2 contract work may proceed in parallel but must not displace critical fixes.
If review/hosting/budget dependencies slip, reduce implementation scope and retain
clear blocked reports. Do not lower acceptance standards to meet a target day.

## Test prerequisites

- `SKYCAR_ENV=demo npm run check` means lint, typecheck, unit tests and production
  build on the exact candidate, with locked Node 24 dependencies. Built API tests
  run after the build. Do not equate this with hosted or physical-phone acceptance.
- Browser commands below require CI's pinned Playwright installation, demo build
  and `PLAYWRIGHT_MODULE`; mounted UI tests require the pinned happy-dom module.
  Reuse the current workflow setup rather than installing arbitrary versions.
- `<fresh-local-disposable-url>` must be an empty, loopback disposable PostgreSQL
  database with the test harness prerequisites. Never substitute hosted or live
  Supabase. The suite applies the migration chain and can destroy fixture state.
- `<pinned-pilot-python>` means the reviewed requirements-pilot SDK environment.
  Fake-client/controller tests make no paid calls. Queue tests use temporary SQLite.
- `tests/local-api/README.md` defines the loopback Auth/PostgREST/Storage test
  prerequisites; the shorthand commands are not copy-paste production commands.
- Paths containing `*` or directories describe proposed scope families. Resolve
  actual filenames before executing, and name new tests only after their task is
  reviewed. No verification command in a card is a claim it was run for that task.

## Role assignment map

| Role | Owned task IDs |
| --- | --- |
| project-manager | [M1-P01](#m1-p01), [M1-A05](#m1-a05), [M1-P02](#m1-p02), [M1-P03](#m1-p03) |
| product-designer | [M1-D01](#m1-d01), [M1-D02](#m1-d02), [M1-D03](#m1-d03) |
| customer-developer | [M1-C01](#m1-c01), [M1-C02](#m1-c02), [M1-C03](#m1-c03), [M1-C04](#m1-c04), [M1-C05](#m1-c05) |
| technician-developer | [M1-T01](#m1-t01), [M1-T02](#m1-t02), [M1-T03](#m1-t03), [M1-T04](#m1-t04), [M1-T05](#m1-t05) |
| backend-developer | [M1-A01](#m1-a01), [M1-A02](#m1-a02), [M1-A03](#m1-a03), [M1-B01](#m1-b01), [M1-B02](#m1-b02), [M1-B03](#m1-b03), [M1-B04](#m1-b04), [M1-B05](#m1-b05), [M1-B06](#m1-b06), [M1-B07](#m1-b07) |
| qa-tester | [M1-Q01](#m1-q01), [M1-Q02](#m1-q02), [M1-Q03](#m1-q03), [M1-Q04](#m1-q04), [M1-Q05](#m1-q05), [M1-Q06](#m1-q06) |
| security-reviewer | [M1-S01](#m1-s01), [M1-S02](#m1-s02) |
| release-engineer | [M1-A04](#m1-a04), [M1-A06](#m1-a06), [M1-R01](#m1-r01), [M1-R02](#m1-r02), [M1-R03](#m1-r03) |
| code-reviewer | [M1-V01](#m1-v01) |

## Backlog index

| Task | Owner | Target | Priority | Type | Depends on |
| --- | --- | --- | --- | --- | --- |
| [M1-P01 Freeze the baseline and reconcile existing work](#m1-p01) | project-manager | PRE; refresh D1 | P0 | planning | none |
| [M1-A01 Close review of the durable sequential queue](#m1-a01) | backend-developer | PRE-ACTIVATION | P0 | controller | M1-P01 |
| [M1-A02 Build the trusted executor adapter and non-paying simulator](#m1-a02) | backend-developer | PRE-ACTIVATION | P0 | controller | M1-A01, M1-S01 |
| [M1-A03 Unify recurring authorization and spending accounting](#m1-a03) | backend-developer | PRE-ACTIVATION | P0 | controller | M1-S01 |
| [M1-A04 Choose and verify persistent execution hosting](#m1-a04) | release-engineer | PRE-ACTIVATION | P0 | operations | M1-A01, M1-A02 |
| [M1-A05 Compile the first reviewed executable task batch](#m1-a05) | project-manager | PRE; refresh per batch | P0 | planning | M1-A02, M1-A03, M1-Q01 |
| [M1-A06 Run one bounded unattended canary and verify the stop path](#m1-a06) | release-engineer | PRE: final canary | P0 | activation | M1-A03, M1-A04, M1-A05, M1-S01 |
| [M1-P02 Operate the daily queue and weekly evidence review](#m1-p02) | project-manager | D1–30 | P0 | coordination | M1-P01 |
| [M1-P03 Publish the month-end outcome and next-month ready queue](#m1-p03) | project-manager | D28–30 | P1 | planning | M1-Q04, M1-D03 |
| [M1-D01 Freeze role-entry and customer journey interaction rules](#m1-d01) | product-designer | D1–3 | P0 | design | M1-P01 |
| [M1-C01 Verify customer entry across Garage and the connected journey](#m1-c01) | customer-developer | D2–5 | P0 | verification | M1-V01, M1-R01 |
| [M1-C02 Reproduce quote expiry on a continuously open page](#m1-c02) | customer-developer | D3–6 | P0 | reproduction | M1-D01 |
| [M1-C03 Correct open-page expiry behavior only if reproduced](#m1-c03) | customer-developer | D6–10 | P1 | conditional-fix | M1-C02, M1-A05 |
| [M1-C04 Verify photo recovery and uncertain customer commands](#m1-c04) | customer-developer | D8–13 | P1 | verification | M1-Q01 |
| [M1-D02 Audit and polish mobile-web accessibility](#m1-d02) | product-designer | D10–17 | P1 | design-and-conditional-fix | M1-D01, M1-C02 |
| [M1-C05 Verify cancellation and completion-issue recovery](#m1-c05) | customer-developer | D15–22 | P1 | verification | M1-Q02, M1-D01 |
| [M1-D03 Prepare the accepted customer-to-technician demonstration](#m1-d03) | product-designer | D23–30 | P1 | evidence | M1-C01, M1-T04, M1-Q03, M1-R01 |
| [M1-T01 Reproduce dated technician availability exceptions](#m1-t01) | technician-developer | D1–4 | P0 | reproduction | M1-R01, M1-Q01 |
| [M1-T02 Fix a demonstrated dated-exception defect](#m1-t02) | technician-developer | D4–8 | P1 | conditional-fix | M1-T01, M1-A05 |
| [M1-T03 Verify technician inbox and assignment privacy](#m1-t03) | technician-developer | D5–9 | P1 | verification | M1-V01, M1-Q01 |
| [M1-T04 Verify completion-photo and completion-command recovery](#m1-t04) | technician-developer | D9–14 | P1 | verification | M1-T03, M1-Q02 |
| [M1-T05 Clarify appointment and timezone guidance](#m1-t05) | technician-developer | D12–17 | P1 | conditional-fix | M1-D01, M1-T01 |
| [M1-B01 Agree saved-availability enforcement semantics](#m1-b01) | backend-developer | D1–5 | P0 | contract | M1-P01 |
| [M1-B02 Apply the accepted availability rule at quote issue if required](#m1-b02) | backend-developer | D6–11 | P1 | conditional-implementation | M1-B01, M1-A05 |
| [M1-B03 Recheck availability on customer selection if required](#m1-b03) | backend-developer | D10–15 | P1 | conditional-implementation | M1-B01, M1-B02, M1-C02 |
| [M1-B04 Enforce saved hours atomically at confirmation if required](#m1-b04) | backend-developer | D14–22 | P0 | conditional-implementation | M1-B01, M1-B02, M1-B03, M1-Q05 |
| [M1-B05 Reconcile journey, technician and Garage state after races](#m1-b05) | backend-developer | D20–27 | P1 | verification | M1-B04, M1-T04, M1-C05 |
| [M1-B06 Specify notifications and a provider-free test sink](#m1-b06) | backend-developer | D12–20 | P2 | contract-and-isolated-adapter | M1-R03 |
| [M1-B07 Write the paid-MVP payment/refund/payout contract](#m1-b07) | backend-developer | D12–20 | P2 | contract | M1-R03 |
| [M1-V01 Review routing first and every later task candidate](#m1-v01) | code-reviewer | PRE routing; D1–30 reviews | P0 | advisory-review | M1-P01 |
| [M1-S01 Review combined autonomy controls and integration order](#m1-s01) | security-reviewer | PRE-ACTIVATION | P0 | advisory-review | M1-P01 |
| [M1-Q01 Publish the current evidence and regression matrix](#m1-q01) | qa-tester | PRE; refresh D1–4 | P0 | planning | M1-P01 |
| [M1-S02 Verify cross-account and private-media denial](#m1-s02) | security-reviewer | D5–10 | P0 | verification | M1-V01, M1-Q01 |
| [M1-Q02 Verify uncertain commands and concurrent transitions](#m1-q02) | qa-tester | D8–14 | P0 | verification | M1-Q01, M1-Q05 |
| [M1-Q03 Perform real iPhone and Android browser acceptance](#m1-q03) | qa-tester | D15–22 | P1 | device-verification | M1-V01, M1-R01, M1-D02, M1-S02 |
| [M1-R01 Bind source, deployment and migration provenance](#m1-r01) | release-engineer | PRE; refresh per candidate | P0 | operations | M1-P01 |
| [M1-R02 Verify encrypted backup and disposable recovery](#m1-r02) | release-engineer | D10–18 | P1 | recovery-verification | M1-R01 |
| [M1-R03 Inventory payments, payouts and notification capability](#m1-r03) | release-engineer | D5–12 | P1 | discovery | M1-R01 |
| [M1-Q04 Produce the final release-readiness decision packet](#m1-q04) | qa-tester | D25–30 | P0 | release-assessment | M1-B05, M1-C05, M1-Q03, M1-Q06, M1-R02, M1-R03, M1-A06 |
| [M1-Q05 Close deterministic lock-order coverage and reconcile the old flake](#m1-q05) | qa-tester | D4–9 | P0 | test-only | M1-Q01 |
| [M1-Q06 Measure the connected journey before optimizing](#m1-q06) | qa-tester | D18–25 | P1 | performance | M1-Q01, M1-C04, M1-T04, M1-R01 |

## Detailed task cards

### M1-P01

**Freeze the baseline and reconcile existing work**

Owner: project-manager. Support: qa-tester, release-engineer. Target: PRE; refresh D1. Priority: P0. Type: planning.

Preparation status: ready-for-preparation. Dependencies: none. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143), [#140](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/140), [#101](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/101), [#114](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/114), [#133](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/133).

Deliverable: A revision-bound baseline, issue mapping and one owner per active change.

Source/contract and proposed scope:

- `docs/DECISIONS.md` (existing at baseline)
- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)
- `docs/TEAM_OPERATING_SYSTEM.md` (existing at baseline)

**Instructions**

1. Read current main, all active PR heads and the latest dated hosted evidence; supersede historical claims only where newer evidence supports it.
2. Map this backlog to existing issues; link rather than create duplicate defects.
3. Record implemented, tested locally, tested on staging and still unverified separately; route conflicts to the coordinator.

**Acceptance**

1. PR146 routing is reused rather than reimplemented; PR147 queue and PR148/149 controls are inventoried at their actual heads.
2. The December hosted customer-to-technician-to-Garage happy path is recorded as one synthetic pass, not public readiness.
3. Issue114 is checked against current lock-test code before any duplicate fix; issue133 remains a separate coverage question.
4. Every task has one logical owner and a proposed scope; no historical scratch path is treated as durable evidence.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-A01

**Close review of the durable sequential queue**

Owner: backend-developer. Support: qa-tester, security-reviewer. Target: PRE-ACTIVATION. Priority: P0. Type: controller.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143), [#147](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/147).

Deliverable: Reviewed queue candidate with real process/concurrency, crash and expiry evidence.

Source/contract and proposed scope:

- `scripts/coordination/sequential_queue.py` (candidate/new scope; resolve before use)
- `tests/coordination/test_sequential_queue.py` (candidate/new scope; resolve before use)
- `docs/autonomy/UNATTENDED_DELIVERY.md` (candidate/new scope; resolve before use)

**Instructions**

1. Read the exact PR147 implementation and reuse its 21 tests.
2. Address review findings on an isolated branch; retain immutable reservations and stopped-by-default initialization.
3. Confirm storage, backup and external-effect limits are explicit before proposing installation.

**Acceptance**

1. Two processes claiming the same task produce one winner; duplicate wake-ups never reissue a work token.
2. Crashes, stopped state, missing/corrupt DB and uncertain outcomes block further execution without resetting history.
3. Expiry persists before rejection; backward time cannot revive an expired batch.
4. Queue records are not misrepresented as proof of human review, provider charging or remote publishing.

**Verification**

1. python3 -m unittest discover -s tests/coordination -v

**Human gates**

1. Independent human technical review before integration/installation.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-A02

**Build the trusted executor adapter and non-paying simulator**

Owner: backend-developer. Support: qa-tester, security-reviewer, code-reviewer. Target: PRE-ACTIVATION. Priority: P0. Type: controller.

Preparation status: blocked-on-dependencies. Dependencies: M1-A01, M1-S01. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143), [#120](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/120).

Deliverable: Isolated adapter proposal plus a reproducible non-paying end-to-end simulator.

Source/contract and proposed scope:

- `scripts/autonomy/executor_pipeline.py` (existing at baseline)
- `scripts/autonomy/executor_tasks.py` (existing at baseline)
- `scripts/autonomy/executor_ledger.py` (existing at baseline)
- `docs/autonomy/UNATTENDED_DELIVERY.md` (candidate/new scope; resolve before use)

**Instructions**

1. Define the boundary from a reviewed registered task through claim, durable consume-before-send, execution, cleanup, isolation validation and one draft result.
2. Inject fake provider and publisher implementations; simulate crash before send, after send and before saving external IDs.
3. Use a durable external idempotency/uncertainty protocol; neither a queue claim nor an HTTP retry alone may authorize resubmission.
4. Extend trusted policy pins if executable controller files/workflows change; do not read task instructions directly from arbitrary issue text.

**Acceptance**

1. No model, GitHub publishing or customer API calls occur in simulation.
2. Duplicate/crashed wake-ups produce at most one fake paid submission and one fake draft; unknown outcomes stop rather than retry.
3. Current main, registry definition, task, project, source, fingerprint and budget are verified at the execution boundary.
4. Validation runs without credentials/network; cleanup and post-run budget failures prevent publication.
5. A recorded human review/integration result is verified by the trusted adapter before advancing; supplied JSON hashes alone do not establish it.

**Verification**

1. python3 -m unittest discover -s tests/coordination -v
2. <pinned-pilot-python> -m unittest discover -s tests/autonomy -v

**Human gates**

1. Human review of the adapter/controller policy; external backend tests and installation remain separately gated.

**Additional exclusions**

1. No live service installation, paid invocation, auto-merge or protection changes.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-A03

**Unify recurring authorization and spending accounting**

Owner: backend-developer. Support: security-reviewer, qa-tester. Target: PRE-ACTIVATION. Priority: P0. Type: controller.

Preparation status: blocked-on-dependencies. Dependencies: M1-S01. Existing GitHub work: [#148](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/148), [#149](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/149).

Deliverable: One combined policy/accounting candidate preserving existing history and exact final control bindings.

Source/contract and proposed scope:

- `scripts/autonomy/executor_build_guard.py` (existing at baseline)
- `scripts/autonomy/executor_billing.py` (existing at baseline)
- `scripts/autonomy/executor_ledger.py` (existing at baseline)
- `scripts/autonomy/generated-build-policy.json` (existing at baseline)

**Instructions**

1. Integrate PR148/149 only after their findings are resolved; coordinate with PR147 workflow hash changes.
2. Resolve the 24-hour observed-spend assumption: do not treat time or rounded cost observations as final settlement without complete-cost evidence or explicit reviewed reconciliation.
3. Specify recurring month/project/task/per-run/aggregate limits, expiry, revocation and treatment of stale per-run D010 precedence.
4. Keep queue and executor under one spending authority; import/reconcile old reservations without inventing a second allowance.

**Acceptance**

1. Changed controller/workflow policy invalidates old standing authorization; new tasks must already be in the reviewed registry.
2. Month boundary, cap, owner, project, task, malformed input and stale authority tests reject before paid calls.
3. Failed/uncertain charges remain conservatively accounted for; no ledger reset or hidden budget release.
4. Historical December reservations of 487/500 cents are preserved until evidence-supported reconciliation; final spend is not inferred from rounded zero.
5. No tap-removal or merge authority is inferred from draft-only standing approval.

**Verification**

1. <pinned-pilot-python> -m unittest discover -s tests/autonomy -v

**Human gates**

1. Owner personally approves the exact recurring policy and any new spending limit after combined implementation/review.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-A04

**Choose and verify persistent execution hosting**

Owner: release-engineer. Support: security-reviewer, qa-tester. Target: PRE-ACTIVATION. Priority: P0. Type: operations.

Preparation status: blocked-on-dependencies. Dependencies: M1-A01, M1-A02. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143).

Deliverable: A concrete hosting/installation proposal with restart, storage, backup, secret-boundary and stop evidence.

Source/contract and proposed scope:

- `docs/autonomy/UNATTENDED_DELIVERY.md` (candidate/new scope; resolve before use)
- `.github/workflows/skycar-technician-executor.yml` (existing at baseline)

**Instructions**

1. Compare supported existing infrastructure first; justify any additional persistent host rather than adding a new paid service by default.
2. Prove SQLite persistence on one trusted local disk or review an alternative durable backend; ephemeral runner artifacts are not a safe sole queue.
3. Define least-privilege credentials, generated-code isolation, service monitoring, immutable execution logs and separate stop-versus-cancel behavior.
4. Rehearse restart/restore using disposable state and explain how restoring old state cannot replay already submitted work.

**Acceptance**

1. Host, owner, persistent state path/backend, scheduler and recovery responsibility are named.
2. No network filesystem/replica assumptions are made without tested locking guarantees.
3. No credentials enter generated code, previews, logs or repository artifacts.
4. Two competing wake-ups and a host restart preserve one active execution and all reservations.
5. Installation cost, ongoing cost and residual risks are reviewable before any purchase or permission expansion.

**Verification**

1. python3 -m unittest discover -s tests/coordination -v

**Human gates**

1. Owner approval only for concrete hosting purchase/new access/service installation, if needed.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-A05

**Compile the first reviewed executable task batch**

Owner: project-manager. Support: backend-developer, qa-tester, code-reviewer. Target: PRE; refresh per batch. Priority: P0. Type: planning.

Preparation status: blocked-on-dependencies. Dependencies: M1-A02, M1-A03, M1-Q01. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143), [#140](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/140).

Deliverable: Small reviewed manifests for the first genuinely ready product tasks; this planning JSON remains non-executable.

Source/contract and proposed scope:

- `scripts/autonomy/executor_tasks.py` (existing at baseline)
- `docs/autonomy/tasks/` (existing at baseline)

**Instructions**

1. Select at most three highest-priority ready tasks whose reproduction/contract dependencies passed; do not recode completed registry tasks.
2. Resolve exact current source after prior integrations; define precise production/test allowlists, source hashes, independent acceptance probes and bounded run budget.
3. Review task registry and controller policy updates before adding task IDs to a standing authorization.
4. When source advances, regenerate and review the manifest instead of silently rebasing or running stale bytes.

**Acceptance**

1. Every selected task has an actual registered ID, scoped prompt, closed file list, baseline and fixed acceptance probe.
2. No entry is compiled merely because it appears in the month plan.
3. Blocked/conditional tasks and both already-completed pilot tasks cannot trigger unnecessary paid runs.
4. Sequential dependencies with unknown future source SHAs are resolved after integration, not guessed in advance.
5. The batch cost fits approved aggregate and live provider headroom with historical commitments included.

**Verification**

1. <pinned-pilot-python> -m unittest discover -s tests/autonomy -v

**Human gates**

1. Independent review of executable task/controller changes; owner authorization names the final reviewed task IDs and limits.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-A06

**Run one bounded unattended canary and verify the stop path**

Owner: release-engineer. Support: qa-tester, security-reviewer. Target: PRE: final canary. Priority: P0. Type: activation.

Preparation status: blocked-on-dependencies. Dependencies: M1-A03, M1-A04, M1-A05, M1-S01. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143), [#120](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/120).

Deliverable: One recorded unattended draft-production cycle under final approved policy, or an explicit blocked report.

Source/contract and proposed scope:

- `docs/autonomy/UNATTENDED_DELIVERY.md` (candidate/new scope; resolve before use)
- `.github/workflows/skycar-technician-executor.yml` (existing at baseline)

**Instructions**

1. Check that final controller review, installed adapter, persistent store, provider limits and personal standing authorization are all valid.
2. Use exactly one newly reviewed task and fresh source binding; do not retry uncertain paid work.
3. Verify one submission, cleanup, isolated tests, post-run accounting and one draft PR.
4. Exercise the stop mechanism without destroying evidence; document cancellation separately from stopping future work.

**Acceptance**

1. No per-run tap is claimed removed until the reviewed code and owner-controlled GitHub setting actually agree.
2. One canary runs only within the approved provider/project/budget and produces a draft rather than a merge or deployment.
3. Logs prove cleanup/disposition and accounting; missing evidence leaves work blocked.
4. Stop prevents further dispatch and a restarted scheduler cannot duplicate the canary.
5. Only after observed success may the next ready reviewed task be considered.

**Verification**

1. <pinned-pilot-python> -m unittest discover -s tests/autonomy -v
2. python3 -m unittest discover -s tests/coordination -v

**Human gates**

1. Explicit final activation approval; any removal of required-reviewer protections requires its own reviewed decision and owner setting change.

**Additional exclusions**

1. No auto-merge, production release or expansion to nine simultaneous paid workers.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-P02

**Operate the daily queue and weekly evidence review**

Owner: project-manager. Support: product-designer, customer-developer, technician-developer, backend-developer, qa-tester, security-reviewer, release-engineer, code-reviewer. Target: D1–30. Priority: P0. Type: coordination.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143).

Deliverable: Updated task status, weekly evidence summaries, blocked decisions and next eligible task.

Source/contract and proposed scope:

- `docs/TEAM_OPERATING_SYSTEM.md` (existing at baseline)
- `docs/planning/MONTH_ONE_TASKS.json` (existing at baseline)

**Instructions**

1. At each configured coordinator cycle refresh current source, issue/PR state and prior results; act only on changed evidence or a concrete deliverable.
2. Dispatch at most three relevant preparation specialists; use one paid coding worker only after activation.
3. Keep one writer per file and merge repeated bug reports into one task.
4. At the end of each week report accepted product outcomes, not counts of documents, chat messages or configured bots.

**Acceptance**

1. No work is described as running unless a real invocation and evidence exist.
2. Tasks blocked on decisions, human review, capabilities or budget remain visibly blocked.
3. If delegation/runtime access is absent, coordinator records the limitation and performs useful allowed preparation directly.
4. Weekly scope is reduced before safety or acceptance criteria are weakened.
5. Actual cost/reservations and remaining approved headroom are reported without speculative final billing.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-P03

**Publish the month-end outcome and next-month ready queue**

Owner: project-manager. Support: qa-tester, release-engineer. Target: D28–30. Priority: P1. Type: planning.

Preparation status: blocked-on-dependencies. Dependencies: M1-Q04, M1-D03. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143), [#71](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/71), [#100](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/100).

Deliverable: Accepted-delivery summary, unresolved risks, actual spend and prioritized next-month backlog.

Source/contract and proposed scope:

- `docs/planning/MONTH_ONE_TASKS.json` (existing at baseline)
- `docs/TEAM_OPERATING_SYSTEM.md` (existing at baseline)

**Instructions**

1. Close only task acceptance supported by exact source and evidence; split unfinished tasks into explicit remaining work.
2. Compare the reliable private-pilot outcome with the initial baseline and record autonomous versus supervised work honestly.
3. Carry forward commercial/native-platform decisions separately from current mobile-web delivery.

**Acceptance**

1. Every completed card links final PR/revision, actual tests and any required human disposition.
2. Open defects have severity, reproduction, owner and next action; unresolved gates are not hidden.
3. Payments, notifications, native apps and public release are labelled according to actual delivered evidence.
4. Next-month tasks are deduplicated and budget/proposed operating limits are concrete.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-D01

**Freeze role-entry and customer journey interaction rules**

Owner: product-designer. Support: customer-developer, technician-developer, qa-tester. Target: D1–3. Priority: P0. Type: design.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#140](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/140).

Deliverable: Screen/state/copy contract for existing sign-in and request-to-completion screens.

Source/contract and proposed scope:

- `src/features/auth/auth-entry.tsx` (existing at baseline)
- `src/app/auth/sign-in/page.tsx` (existing at baseline)
- `src/features/care/journey/types.ts` (existing at baseline)

**Instructions**

1. Map the three roles, explicit returns, unavailable-role response and existing journey milestones.
2. Specify loading, empty, expired, denied and uncertain states; use synthetic annotated screens.
3. List each presentation change as a bounded implementation subtask, without changing authentication rules.

**Acceptance**

1. Customer/technician/operations destinations agree with reviewed routing.
2. Safe explicit next is preserved; requested is never labelled confirmed.
3. Completion review never implies charge/payment or a verified physical repair.
4. Every error/recovery state has accessible text and one safe next action.
5. No new signup, native app, payment or permission flow is invented.

**Human gates**

1. Final screenshots use the integrated routing revision.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-C01

**Verify customer entry across Garage and the connected journey**

Owner: customer-developer. Support: qa-tester, release-engineer. Target: D2–5. Priority: P0. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-V01, M1-R01. Existing GitHub work: [#140](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/140), [#90](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/90), [#71](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/71).

Deliverable: Exact-revision customer sign-in, explicit-return, account-switch and journey evidence.

Source/contract and proposed scope:

- `src/server/auth/http.mjs` (existing at baseline)
- `src/features/care/journey/customer.tsx` (existing at baseline)
- `tests/api/auth-session.test.mjs` (existing at baseline)
- `tests/ui/care-connected-customer.mjs` (existing at baseline)

**Instructions**

1. Use local synthetic tests first; replay hosted acceptance only under the release fixture authorization.
2. Check sign-in through Garage/request/receipt/My Jobs/journey/completion history.
3. Propose a fix only for an actual reproduced failure.

**Acceptance**

1. Plain customer sign-in opens Garage and safe explicit journey return wins over the default.
2. A→B replacement/sign-out removes A’s labels, images, drafts and retry controls.
3. Receipt, My Jobs, journey and Garage reflect the same persisted milestones.
4. Unrelated accounts receive non-disclosing denials for known job/photo IDs.
5. No payment or production-ready claim is added.

**Verification**

1. node --test tests/unit/auth-http.test.mjs
2. node --test tests/api/auth-session.test.mjs
3. node tests/ui/care-connected-customer.mjs

**Human gates**

1. Hosted writes use an approved fixture plan and already-authorized synthetic sessions.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-C02

**Reproduce quote expiry on a continuously open page**

Owner: customer-developer. Support: qa-tester, product-designer. Target: D3–6. Priority: P0. Type: reproduction.

Preparation status: blocked-on-dependencies. Dependencies: M1-D01. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143).

Deliverable: Deterministic expiry/selection/replacement reproduction and expected behavior.

Source/contract and proposed scope:

- `src/features/care/journey/customer.tsx` (existing at baseline)
- `tests/ui/care-connected-customer.mjs` (existing at baseline)

**Instructions**

1. Keep the page visible and focused across a synthetic quote expiry.
2. Exercise expiry before selection, while the address form is open and immediately before submission.
3. Record client controls and server outcome separately; include replacement, withdrawal and return-from-background cases.

**Acceptance**

1. Case does not rely on navigation/focus refresh to trigger expiry.
2. Expired display/selectability and actual server rejection are recorded separately.
3. A client UX defect is not described as a server expiry bypass without proof.
4. Each demonstrated failure has a failing test or exact reproducible script.

**Verification**

1. node tests/ui/care-connected-customer.mjs

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-C03

**Correct open-page expiry behavior only if reproduced**

Owner: customer-developer. Support: qa-tester, code-reviewer. Target: D6–10. Priority: P1. Type: conditional-fix.

Preparation status: blocked-on-dependencies. Dependencies: M1-C02, M1-A05. Existing GitHub work: [#143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143).

Deliverable: Small client correction and failing-before/passing-after regressions, or evidence-backed no-fix closure.

Source/contract and proposed scope:

- `src/features/care/journey/customer.tsx` (existing at baseline)
- `tests/ui/care-connected-customer.mjs` (existing at baseline)
- `tests/ui/care-journey-privacy.mjs` (existing at baseline)

**Instructions**

1. Use C02’s accepted behavior; omit the change if no defect is demonstrated.
2. Clear invalid selection on expiry/replacement and expose understandable refresh/retry guidance.
3. Retain original idempotency key/payload for uncertain commands and cancel stale callbacks on scope change.

**Acceptance**

1. Expired options cannot remain actionable after the defined refresh/expiry handling.
2. Selected quote invalidated by replacement/expiry is cleared without leaking the address.
3. Client time never overrides server authority or confirms an appointment.
4. Unmount, role/account changes and delayed responses cannot resurrect private selection.
5. API authority, pricing, quote issuance and migrations are unchanged.

**Verification**

1. SKYCAR_ENV=demo npm run check
2. node tests/ui/care-connected-customer.mjs
3. node tests/ui/care-journey-privacy.mjs

**Human gates**

1. Reviewed executable manifest and available approved budget before paid coding.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-C04

**Verify photo recovery and uncertain customer commands**

Owner: customer-developer. Support: qa-tester, security-reviewer. Target: D8–13. Priority: P1. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-Q01. Existing GitHub work: [#90](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/90).

Deliverable: Failure matrix and only the missing regressions/corrections.

Source/contract and proposed scope:

- `tests/ui/guest-photo-recovery.mjs` (existing at baseline)
- `tests/ui/booking-photo-intake.mjs` (existing at baseline)
- `tests/ui/photo-picker-refresh.mjs` (existing at baseline)
- `tests/ui/care-journey-privacy.mjs` (existing at baseline)

**Instructions**

1. Interrupt upload before storage, after partial storage and after storage before acknowledgement.
2. Test exact retry for non-photo commands and account changes while responses are pending.
3. Reuse current recovery implementation; do not rewrite the upload system.

**Acceptance**

1. Retry preserves original image count/order/bytes and does not duplicate saved media.
2. Changed command payload cannot reuse the old idempotency key.
3. Authorization denial/account switch clears files, previews and retained commands.
4. Same-account refresh preserves only recovery state allowed by the contract.

**Verification**

1. node tests/ui/guest-photo-recovery.mjs
2. node tests/ui/booking-photo-intake.mjs
3. node tests/ui/photo-picker-refresh.mjs
4. node tests/ui/care-journey-privacy.mjs

**Human gates**

1. Hosted fault injection requires the release fixture plan.

**Additional exclusions**

1. No public media URLs, storage-policy expansion or new background uploader.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-D02

**Audit and polish mobile-web accessibility**

Owner: product-designer. Support: customer-developer, qa-tester. Target: D10–17. Priority: P1. Type: design-and-conditional-fix.

Preparation status: blocked-on-dependencies. Dependencies: M1-D01, M1-C02. Existing GitHub work: [#100](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/100).

Deliverable: Prioritized reproducible mobile/accessibility findings and separately bounded presentation fixes.

Source/contract and proposed scope:

- `src/features/auth/auth-entry.tsx` (existing at baseline)
- `src/features/care/journey/customer.tsx` (existing at baseline)
- `tests/ui/care-entry.mjs` (existing at baseline)
- `tests/ui/care-my-jobs.mjs` (existing at baseline)
- `tests/ui/customer-completion-review.mjs` (existing at baseline)

**Instructions**

1. Audit existing customer screens at 320/390/1440px, zoom and long-content states.
2. Check labels, focus order, status announcements, touch targets and busy/uncertain guidance.
3. Pair each actual defect with a scoped test and design correction rather than a whole-product redesign.

**Acceptance**

1. No horizontal overflow or hidden appointment/price/error text under the defined fixtures.
2. Keyboard focus is visible and ordered; labels and validation are understandable to assistive technology.
3. Busy/uncertain controls prevent duplicate submissions and explain safe recovery.
4. Requested/confirmed/cancelled/completed remain distinct in wording and appearance.
5. Viewport emulation is not recorded as physical-device or native-app acceptance.

**Verification**

1. node tests/ui/care-entry.mjs
2. node tests/ui/care-my-jobs.mjs
3. node tests/ui/care-connected-customer.mjs
4. node tests/ui/customer-completion-review.mjs

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-C05

**Verify cancellation and completion-issue recovery**

Owner: customer-developer. Support: qa-tester, backend-developer, product-designer. Target: D15–22. Priority: P1. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-Q02, M1-D01. Existing GitHub work: [#89](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/89).

Deliverable: State-transition/recovery matrix and bounded fixes only for proven failures.

Source/contract and proposed scope:

- `tests/unit/customer-completion-review.test.mjs` (existing at baseline)
- `tests/ui/customer-completion-review.mjs` (existing at baseline)
- `tests/ui/care-connected-customer.mjs` (existing at baseline)
- `docs/CARE_JOURNEY_API.md` (existing at baseline)

**Instructions**

1. Use current backend transition authority and synthetic local/disposable fixtures.
2. Exercise cancellation requests, successful confirmation and completion-issue reporting across reload/retry/denial.
3. Separate an issue report from a refund or automatic dispute decision.

**Acceptance**

1. Cancellation request never falsely implies capacity has been released.
2. Completion confirmation persists and links to exactly one history item.
3. Issue text is private to authorized customer/operations views.
4. Exact retry creates one action; changed-payload replay is rejected.
5. Wrong state/account, expired sessions and late responses leave no stale private controls.

**Verification**

1. node --test tests/unit/customer-completion-review.test.mjs
2. node tests/ui/customer-completion-review.mjs
3. node tests/ui/care-connected-customer.mjs
4. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs

**Human gates**

1. Any new cancellation/refund semantics require an owner decision; existing behavior may be verified without one.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-D03

**Prepare the accepted customer-to-technician demonstration**

Owner: product-designer. Support: customer-developer, qa-tester, release-engineer. Target: D23–30. Priority: P1. Type: evidence.

Preparation status: blocked-on-dependencies. Dependencies: M1-C01, M1-T04, M1-Q03, M1-R01. Existing GitHub work: [#71](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/71), [#90](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/90).

Deliverable: Reproducible demo script and concise redacted evidence pack for the accepted scope.

Source/contract and proposed scope:

- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)
- `docs/STAGING_PHONE_TEST_RUNBOOK.md` (existing at baseline)

**Instructions**

1. Bind the script to one accepted staging revision and approved synthetic role fixtures.
2. Demonstrate request/photo/quote/booking/technician completion/customer review/Garage history and one negative/recovery case.
3. Record missing capabilities and unperformed steps rather than staging a misleading success.

**Acceptance**

1. Exact source, deployment and fixture provenance are included.
2. Screenshots contain no credentials, real customer data, raw private paths or unnecessary fixture identifiers.
3. Device/browser labels correspond to actual devices; missing physical checks remain outstanding.
4. No public launch, store submission, live charge/payout/notification or real repair claim is made.

**Human gates**

1. Authorized staging exercise and human device steps where bots lack device access.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-T01

**Reproduce dated technician availability exceptions**

Owner: technician-developer. Support: qa-tester. Target: D1–4. Priority: P0. Type: reproduction.

Preparation status: blocked-on-dependencies. Dependencies: M1-R01, M1-Q01. Existing GitHub work: [#101](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/101), [#53](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/53).

Deliverable: Trace editor→PUT→response→GET→reload for a closed date and replacement window.

Source/contract and proposed scope:

- `src/features/technician/availability.tsx` (existing at baseline)
- `src/server/technician/availability-http.mjs` (existing at baseline)
- `docs/TECHNICIAN_AVAILABILITY_API.md` (existing at baseline)

**Instructions**

1. Reuse local synthetic fixtures and record Adelaide date/offset, expected revision and redacted request/response.
2. Identify whether the previous non-persistence was automation, validation, API persistence or presentation.
3. Close as not reproduced with evidence if the actual app behaves correctly.

**Acceptance**

1. Closed date and a date with replacement hours are tested independently.
2. Save rejection, accepted-save/missing-GET and correct-GET/wrong-editor are distinguished.
3. A fresh reload proves the observed persistence boundary.
4. No application defect is assumed from the historical automated form attempt.

**Verification**

1. node --test tests/unit/technician-availability.test.mjs
2. HAPPY_DOM_MODULE=<installed-module> node tests/ui/technician-availability-state.mjs
3. node tests/ui/technician-availability-refresh.mjs

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-T02

**Fix a demonstrated dated-exception defect**

Owner: technician-developer. Support: qa-tester, code-reviewer. Target: D4–8. Priority: P1. Type: conditional-fix.

Preparation status: blocked-on-dependencies. Dependencies: M1-T01, M1-A05. Existing GitHub work: [#101](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/101), [#53](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/53).

Deliverable: Minimal boundary fix with failing-before/passing-after reproduction, or no-fix closure.

Source/contract and proposed scope:

- `src/features/technician/availability.tsx` (existing at baseline)
- `src/server/technician/availability-http.mjs` (existing at baseline)
- `tests/unit/technician-availability.test.mjs` (existing at baseline)
- `tests/ui/technician-availability-refresh.mjs` (existing at baseline)

**Instructions**

1. Change only the boundary proven by T01; preserve existing multi-window semantics.
2. Test stale revision, exact retry, account change and DST validation alongside the reproduction.
3. If a schema change is required, stop and propose a reviewed forward migration rather than editing applied history.

**Acceptance**

1. Exact T01 failure passes after reload.
2. Empty exception windows mean closed; a dated exception replaces weekly hours.
3. Unedited multi-window dates retain every window.
4. Invalid DST/instant ordering remains an editable error without partial writes.
5. Same-key retry, stale revision and changed-account protections remain.

**Verification**

1. node --test tests/unit/technician-availability.test.mjs
2. node tests/ui/technician-availability-refresh.mjs
3. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
4. SKYCAR_ENV=demo npm run check

**Human gates**

1. Reviewed executable manifest; owner decision only if behavior would differ from the current contract.

**Additional exclusions**

1. No new calendar, rescheduling or timezone expansion.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-T03

**Verify technician inbox and assignment privacy**

Owner: technician-developer. Support: security-reviewer, qa-tester. Target: D5–9. Priority: P1. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-V01, M1-Q01. Existing GitHub work: [#51](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/51), [#101](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/101).

Deliverable: Source-bound technician-specific negative matrix; no duplicate general privacy rewrite.

Source/contract and proposed scope:

- `docs/TECHNICIAN_INBOX_API.md` (existing at baseline)
- `docs/TECHNICIAN_QUOTES_API.md` (existing at baseline)
- `tests/unit/technician-inbox.test.mjs` (existing at baseline)
- `tests/unit/technician-commands.test.mjs` (existing at baseline)
- `tests/ui/technician-inbox.mjs` (existing at baseline)

**Instructions**

1. Cover invitation, selection, role/link revocation and source-vehicle authority.
2. Inspect private projections before and after selection, then switch accounts with pending requests.
3. Coordinate findings with S02; assign each actual defect once.

**Acceptance**

1. Uninvited technician cannot read request or damage photo.
2. Invited but unselected technician does not receive selected-job contact/address.
3. Revoked role, inactive link/expert and transferred/archived vehicle are rechecked.
4. Account A→B or denial clears detail, quote drafts and pending commands.
5. Technician-only identity remains denied at operations routes.

**Verification**

1. node --test tests/unit/technician-inbox.test.mjs tests/unit/technician-commands.test.mjs
2. node tests/ui/technician-inbox.mjs
3. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-T04

**Verify completion-photo and completion-command recovery**

Owner: technician-developer. Support: backend-developer, qa-tester, security-reviewer. Target: D9–14. Priority: P1. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-T03, M1-Q02. Existing GitHub work: [#101](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/101), [#89](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/89).

Deliverable: Failure-injection evidence and bounded repairs only for demonstrated completion gaps.

Source/contract and proposed scope:

- `docs/TECHNICIAN_FULFILMENT_API.md` (existing at baseline)
- `tests/unit/technician-completion.test.mjs` (existing at baseline)
- `tests/ui/technician-completion.mjs` (existing at baseline)

**Instructions**

1. Interrupt partial upload and lost completion responses using synthetic media.
2. Reload/reselect identical files and retry the original command, then exercise changed-account cleanup.
3. Verify authoritative events/history in a disposable database.

**Acceptance**

1. Upload alone never completes the job.
2. Image count/order/bytes are immutable across exact retry; changed manifest conflicts rather than overwrites.
3. Partial upload has a safe identical-file recovery path and no false evidence-ready state.
4. Completion rechecks stored bytes, current assignment and source authority.
5. Lost-response retry yields one completion event and one Garage history item; private drafts clear on account change.

**Verification**

1. node --test tests/unit/technician-completion.test.mjs
2. node tests/ui/technician-completion.mjs
3. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-T05

**Clarify appointment and timezone guidance**

Owner: technician-developer. Support: product-designer, qa-tester. Target: D12–17. Priority: P1. Type: conditional-fix.

Preparation status: blocked-on-dependencies. Dependencies: M1-D01, M1-T01. Existing GitHub work: [#101](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/101).

Deliverable: Bounded presentation corrections for documented inconsistencies, with regression evidence.

Source/contract and proposed scope:

- `docs/TECHNICIAN_QUOTES_API.md` (existing at baseline)
- `src/features/technician/availability.tsx` (existing at baseline)
- `tests/ui/technician-quotes.mjs` (existing at baseline)
- `tests/ui/technician-inbox.mjs` (existing at baseline)

**Instructions**

1. Audit device-local input versus Adelaide display and expiry/start/end messages.
2. Use designer-approved copy; correct only a reproduced mismatch.
3. Keep server timing, price and state semantics unchanged.

**Acceptance**

1. Device-input timezone and Adelaide appointment display are explicit.
2. Invalid expiry/start/end or DST input has actionable redacted validation.
3. Expiry/start/duration restrictions remain server-authoritative.
4. Scheduled/not-yet-started/refresh-at-start guidance is distinct.
5. Narrow mobile layouts do not hide timezone or confirmation requirements.

**Verification**

1. node tests/ui/technician-quotes.mjs
2. node tests/ui/technician-inbox.mjs
3. node tests/ui/technician-availability-refresh.mjs
4. SKYCAR_ENV=demo npm run check

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-B01

**Agree saved-availability enforcement semantics**

Owner: backend-developer. Support: technician-developer, product-designer, security-reviewer. Target: D1–5. Priority: P0. Type: contract.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#53](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/53).

Deliverable: Reviewed transition contract, DST/boundary fixture table and migration ownership.

Source/contract and proposed scope:

- `docs/DECISIONS.md` (existing at baseline)
- `docs/TECHNICIAN_AVAILABILITY_API.md` (existing at baseline)
- `docs/TECHNICIAN_AVAILABILITY_CONTRACT_RPC.md` (existing at baseline)
- `supabase/migrations/20261101063000_technician_availability_enforcement_delta.sql` (existing at baseline)

**Instructions**

1. Reuse the existing care_technician_availability_check evaluator; do not build a second engine.
2. Define separately what quote issue, customer selection and operations confirmation guarantee.
3. Specify concurrent schedule-edit linearization, missing schedules, exceptions and whether any audited override is allowed.

**Acceptance**

1. Never-published schedule maps to AVAILABILITY_REQUIRED; published empty schedule maps to SLOT_UNAVAILABLE.
2. Dated exceptions replace weekly hours; the full slot fits one half-open Adelaide-day window.
3. Cross-midnight and ambiguous/nonexistent weekly boundaries fail closed according to the accepted contract.
4. Hours changed after quote or selection have an explicit outcome.
5. Operations override is neither assumed nor silently added.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs

**Human gates**

1. Owner decides whether saved hours are mandatory at each transition and whether any operations override is permitted. Proposed default: no override, full-slot check at confirmation.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-B02

**Apply the accepted availability rule at quote issue if required**

Owner: backend-developer. Support: technician-developer, qa-tester. Target: D6–11. Priority: P1. Type: conditional-implementation.

Preparation status: blocked-on-dependencies. Dependencies: M1-B01, M1-A05. Existing GitHub work: [#53](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/53), [#101](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/101).

Deliverable: Forward-only quote-boundary change using the existing evaluator and redacted error mapping.

Source/contract and proposed scope:

- `docs/TECHNICIAN_QUOTES_API.md` (existing at baseline)
- `docs/TECHNICIAN_AVAILABILITY_CONTRACT_RPC.md` (existing at baseline)
- `tests/integration/technician-quotes.acceptance.mjs` (existing at baseline)
- `tests/ui/technician-quotes.mjs` (existing at baseline)

**Instructions**

1. Only implement quote-time enforcement if B01 explicitly requires it. Otherwise record an accepted not-needed disposition with rationale; do not add a restriction the owner did not accept. Identify the current RPC/server mapping and exact allowlist if implementation proceeds.
2. Invoke the existing evaluator at the accepted boundary and preserve the current quote/idempotency ledger.
3. Add boundary, missing schedule, exceptions, rejection rollback and authority tests.

**Acceptance**

1. Entire slot fits current offered hours; closed/outside/missing-schedule cases match B01.
2. Quote remains a proposal and does not reserve capacity.
3. Exact replay succeeds consistently; changed-body replay conflicts.
4. Role/link/invitation/insurance/service/source checks remain authoritative.
5. Rejected availability leaves no quote/event/audit/idempotency partial state.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
2. node tests/ui/technician-quotes.mjs
3. SKYCAR_ENV=demo npm run check

**Human gates**

1. Accepted B01 and reviewed migration/task manifest; no hosted migration by coding bots.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-B03

**Recheck availability on customer selection if required**

Owner: backend-developer. Support: customer-developer, qa-tester. Target: D10–15. Priority: P1. Type: conditional-implementation.

Preparation status: blocked-on-dependencies. Dependencies: M1-B01, M1-B02, M1-C02. Existing GitHub work: [#53](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/53).

Deliverable: Selection-time evaluator integration and refresh guidance, only if B01 requires it.

Source/contract and proposed scope:

- `docs/CARE_JOURNEY_API.md` (existing at baseline)
- `tests/integration/customer-technician-race.acceptance.mjs` (existing at baseline)
- `tests/ui/care-connected-customer.mjs` (existing at baseline)

**Instructions**

1. Omit implementation with documented rationale if the accepted contract only enforces availability at confirmation.
2. Reuse the existing evaluator; do not add a new booking state.
3. Test hours changed since issuance, other experts, exact retry and guest/account scope.

**Acceptance**

1. Changed hours are not silently treated as unchanged.
2. Expired/withdrawn/now-unavailable quote cannot create a booking request under the accepted rule.
3. Other valid experts’ quotes are unaffected.
4. Selection still means booking_requested, never confirmed/reserved/paid.
5. Exact retries retain one booking-request event and current ownership/capability checks.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
2. node tests/ui/care-connected-customer.mjs
3. SKYCAR_ENV=demo npm run check

**Human gates**

1. B01 contract disposition and reviewed executable manifest.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-B04

**Enforce saved hours atomically at confirmation if required**

Owner: backend-developer. Support: qa-tester, security-reviewer, code-reviewer. Target: D14–22. Priority: P0. Type: conditional-implementation.

Preparation status: blocked-on-dependencies. Dependencies: M1-B01, M1-B02, M1-B03, M1-Q05. Existing GitHub work: [#53](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/53), [#133](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/133).

Deliverable: Forward migration integrating the existing evaluator with confirmation and schedule-edit concurrency.

Source/contract and proposed scope:

- `docs/CARE_JOURNEY_API.md` (existing at baseline)
- `docs/TECHNICIAN_AVAILABILITY_CONTRACT_RPC.md` (existing at baseline)
- `tests/integration/care-journey-lock-order.acceptance.mjs` (existing at baseline)
- `tests/integration/customer-technician-race.acceptance.mjs` (existing at baseline)

**Instructions**

1. Only implement this confirmation rule if B01 explicitly requires it. Otherwise record an accepted not-needed disposition with rationale. If proceeding, identify the current forward replacement and designated migration writer.
2. Integrate with existing capacity lock/overlap checks, not a second booking ledger.
3. Test confirmation versus schedule edits and overlapping confirmations with deterministic barriers.
4. Preserve the canonical lock ordering and explain every added lock in the PR.

**Acceptance**

1. Outside/closed/missing-schedule confirmation rejects under the accepted rule.
2. Overlapping confirmations cannot both win; touching half-open slots follow existing rules.
3. Concurrent schedule edit and confirmation produce one specified serial outcome, without a check/write gap.
4. Lock-prefix, pairwise and stress evidence show no introduced inversion.
5. Failure rolls back all journey/request/event/command changes; replay remains safe.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
2. node tests/ui/care-operations.mjs
3. SKYCAR_ENV=demo npm run check

**Human gates**

1. Independent lock-order/security review; human authorization for any later staging migration.

**Additional exclusions**

1. No implicit override, auto-dispatch, rescheduling or charging.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-B05

**Reconcile journey, technician and Garage state after races**

Owner: backend-developer. Support: customer-developer, technician-developer, qa-tester. Target: D20–27. Priority: P1. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-B04, M1-T04, M1-C05. Existing GitHub work: [#89](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/89), [#66](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/66).

Deliverable: Exact-source state/retry matrix and isolated fixes only for newly proven inconsistencies.

Source/contract and proposed scope:

- `tests/integration/my-jobs-journey-state.acceptance.mjs` (existing at baseline)
- `tests/integration/customer-technician-race.acceptance.mjs` (existing at baseline)
- `tests/integration/technician-work-start.acceptance.mjs` (existing at baseline)
- `tests/integration/technician-completion.acceptance.mjs` (existing at baseline)

**Instructions**

1. Check authoritative customer, selected technician and operations projections after refresh.
2. Exercise start/cancel and completion/review races plus replay under changed authority.
3. Reuse the existing connected journey and history implementation.

**Acceptance**

1. All authorized projections agree on scheduled/in-progress/completed/cancellation-requested states.
2. Races yield only specified serial outcomes.
3. Completed journey creates exactly one Garage history record.
4. Customer issue text is private to customer/operations and absent from technician projections/events.
5. Transfer/archive/revocation/account change cannot restore old access or duplicate history.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
2. node tests/ui/technician-completion.mjs
3. node tests/ui/customer-completion-review.mjs
4. node tests/ui/care-connected-customer.mjs
5. SKYCAR_ENV=demo npm run check

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-B06

**Specify notifications and a provider-free test sink**

Owner: backend-developer. Support: security-reviewer, qa-tester. Target: D12–20. Priority: P2. Type: contract-and-isolated-adapter.

Preparation status: blocked-on-dependencies. Dependencies: M1-R03. Existing GitHub work: [#52](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/52).

Deliverable: Notification contract; after its review, isolated injectable adapter and synthetic test sink.

Source/contract and proposed scope:

- `docs/proposals/CARE_NOTIFICATIONS.md` (candidate/new scope; resolve before use)
- `src/server/notifications/` (candidate/new scope; resolve before use)
- `tests/unit/care-notifications-*.test.mjs` (candidate/new scope; resolve before use)

**Instructions**

1. Adopt issue52’s exact scope: event IDs, authorized recipients, consent, minimal payload, deduplication, retry/backoff and failure visibility.
2. Keep the adapter isolated from shared journey/schema/worker scheduling until a separate integration handoff.
3. Use only a test sink and synthetic recipients.

**Acceptance**

1. Stored event, queued delivery and delivered status are distinct.
2. Repeated event/retry/provider failure/wrong-recipient cases have deterministic tests.
3. No secrets/contact payloads enter logs.
4. Final wiring, provider/environment requirements and unresolved decisions are explicit.
5. No external message or live provider activation occurs.

**Verification**

1. Run only the new isolated notification unit tests after the contract/paths exist.

**Human gates**

1. Contract review before adapter code; owner selects/authorizes any later provider or external delivery.

**Additional exclusions**

1. No shared schema, booking/payment changes, live send or new subscription.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-B07

**Write the paid-MVP payment/refund/payout contract**

Owner: backend-developer. Support: product-designer, security-reviewer, qa-tester. Target: D12–20. Priority: P2. Type: contract.

Preparation status: blocked-on-dependencies. Dependencies: M1-R03. Existing GitHub work: [#54](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/54).

Deliverable: Reviewable lifecycle/state diagrams, adversarial scenario matrix and explicit commercial decision list.

Source/contract and proposed scope:

- `docs/proposals/CARE_PAYMENTS.md` (candidate/new scope; resolve before use)
- `tests/review/payment-scenarios.*` (candidate/new scope; resolve before use)

**Instructions**

1. Preserve separate quote/booking/fulfilment/money states and server-owned amounts.
2. Specify duplicate checkout/webhook, interrupted checkout, signature/replay, failed refund and dispute hold/release scenarios.
3. List required provider/configuration names without secret values; do not implement live charging.

**Acceptance**

1. Authoritative amount source, charge/release timing and payment/refund/payout states are explicit.
2. Fees, cancellation/refund rules and dispute behavior remain questions until the owner decides.
3. Duplicate callbacks cannot imply duplicate money movement in the proposed model.
4. Service completion does not imply payment success or earnings.
5. No executable integration, earnings UI, account purchase, live webhook, charge or payout is added.

**Verification**

1. Validate scenario/state completeness by contract review; no live payment calls.

**Human gates**

1. Owner decides commercial rules/provider before any sandbox integration or spending.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-V01

**Review routing first and every later task candidate**

Owner: code-reviewer. Support: qa-tester, security-reviewer, release-engineer. Target: PRE routing; D1–30 reviews. Priority: P0. Type: advisory-review.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#146](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/146), [#140](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/140).

Deliverable: Exact-head advisory report, resolved findings, head/integration CI and a genuine human disposition.

Source/contract and proposed scope:

- `src/server/auth/http.mjs` (existing at baseline)
- `src/features/auth/auth-entry.tsx` (existing at baseline)
- `src/app/auth/sign-in/page.tsx` (existing at baseline)
- `tests/unit/auth-http.test.mjs` (existing at baseline)

**Instructions**

1. Start with PR146 at its actual latest head; inspect verified-account binding, role precedence, explicit return and private-error/cookie boundaries. For every later candidate repeat exact-head scope, contract, error/privacy, test-sensitivity and rollback review before a human merge decision.
2. Report findings with reproduction and proposed file scope; do not submit an AI report as human approval.
3. Coordinate the existing reviewed integration path and verify final CI after any rebase/fix.

**Acceptance**

1. Customer→Garage, technician→jobs and admin→operations; admin precedence is deterministic.
2. Safe explicit returns are preserved and foreign/malformed role rows fail closed.
3. No credential, account/provider detail or new privileged route access is exposed.
4. Full required head/integration application/database/browser CI is non-skipped on final candidate.
5. Actual human review/merge approval is linked separately from AI findings.

**Verification**

1. SKYCAR_ENV=demo npm run check
2. node --test tests/api/*.test.mjs

**Human gates**

1. Genuine human review and protected merge/staging promotion approvals.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-S01

**Review combined autonomy controls and integration order**

Owner: security-reviewer. Support: code-reviewer, qa-tester. Target: PRE-ACTIVATION. Priority: P0. Type: advisory-review.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#147](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/147), [#148](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/148), [#149](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/149).

Deliverable: Combined threat/control matrix, blockers and ordered integration/review checklist.

Source/contract and proposed scope:

- `scripts/autonomy/executor_build_guard.py` (existing at baseline)
- `scripts/autonomy/executor_ledger.py` (existing at baseline)
- `scripts/autonomy/executor_github.py` (existing at baseline)
- `scripts/autonomy/generated-build-policy.json` (existing at baseline)
- `.github/workflows/skycar-technician-executor.yml` (existing at baseline)

**Instructions**

1. Inspect exact PR147/148/149 heads and any companion no-tap/auto-merge proposal separately.
2. Verify policy/task/project/month/cost binding, stale per-run precedence, one active lease, replay and uncertain-outcome stops.
3. Require complete-cost evidence or reviewed explicit reconciliation before treating PR148 observations as reusable budget.

**Acceptance**

1. All controller/workflow pins survive final integration and old authority invalidates when controls change.
2. D011 is owner/project/month/task/per-run bound and draft-only; it is not merge authority.
3. Queue is not a second budget and D009/D010 are not reused.
4. Missing/expired/malformed/changed authorization stops before paid execution.
5. No protection removal, permission expansion or auto-merge is hidden inside a documentation or standing-approval change.

**Verification**

1. python3 -m unittest discover -s tests/coordination -v
2. <pinned-pilot-python> -m unittest discover -s tests/autonomy -v

**Human gates**

1. Human technical review and exact owner acceptance for activation, budget/protection changes.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-Q01

**Publish the current evidence and regression matrix**

Owner: qa-tester. Support: release-engineer, customer-developer, technician-developer. Target: PRE; refresh D1–4. Priority: P0. Type: planning.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#71](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/71), [#90](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/90), [#89](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/89).

Deliverable: Matrix linking each task/claim to exact revision, tier, fixture, result and remaining gap.

Source/contract and proposed scope:

- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)
- `tests/local-api/README.md` (existing at baseline)
- `.github/workflows/ci.yml` (existing at baseline)
- `.github/workflows/care-entry-ui.yml` (existing at baseline)

**Instructions**

1. Inventory actual tests and workflows before choosing commands.
2. Separate inspection, mocks, real local services, hosted staging and physical-device evidence.
3. Map uncovered cases to one owner and task; supersede old claims only with dated evidence.

**Acceptance**

1. December hosted happy path is retained while missing negatives/device/commercial coverage remains open.
2. Every task identifies test tier and fixture boundary.
3. A mock/screenshot cannot substitute for persistence, RLS or hosted acceptance.
4. Existing passing tests are reused; unchanged suites are not rerun solely to create activity.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-S02

**Verify cross-account and private-media denial**

Owner: security-reviewer. Support: qa-tester, backend-developer, customer-developer. Target: D5–10. Priority: P0. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-V01, M1-Q01. Existing GitHub work: [#51](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/51), [#89](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/89).

Deliverable: Negative-access evidence, with bounded regressions for demonstrated gaps.

Source/contract and proposed scope:

- `tests/ui/care-journey-privacy.mjs` (existing at baseline)
- `tests/ui/care-operations.mjs` (existing at baseline)
- `tests/local-api/journey.mjs` (existing at baseline)
- `tests/local-api/storage.mjs` (existing at baseline)

**Instructions**

1. Use generated local identities/media and separately authorized hosted fixtures only.
2. Exercise known job/vehicle/photo IDs across unrelated customer, guest, invited/uninvited/revoked technician and operations scopes.
3. Run real local API modes per README on fresh disposable infrastructure; never redirect fixture SQL to hosted Supabase.

**Acceptance**

1. Customer B cannot read A’s job/vehicle/media; uninvited/revoked technician and technician→operations access are denied.
2. Guest capability is bound to its request and direct private Storage access is denied.
3. Sign-out/account change clears private records, files, previews and uncertain commands.
4. Denied and missing identifiers produce non-disclosing responses without leaking object existence.
5. No new role grant or permission expansion is introduced merely to pass tests.

**Verification**

1. node tests/ui/care-journey-privacy.mjs
2. node tests/ui/care-operations.mjs
3. SKYCAR_LOCAL_API_TEST=1 <approved-loopback-prerequisites> node tests/local-api/run.mjs
4. SKYCAR_LOCAL_API_TEST=1 SKYCAR_LOCAL_REVIEW_MODE=issue <approved-loopback-prerequisites> node tests/local-api/run.mjs

**Human gates**

1. Any new hosted fixture identities or role provisioning need specific owner authorization.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-Q02

**Verify uncertain commands and concurrent transitions**

Owner: qa-tester. Support: backend-developer, customer-developer, technician-developer. Target: D8–14. Priority: P0. Type: verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-Q01, M1-Q05. Existing GitHub work: [#89](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/89), [#66](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/66).

Deliverable: Failure-injection/race matrix with reproduction scripts and one task per actual defect.

Source/contract and proposed scope:

- `tests/integration/customer-technician-race.acceptance.mjs` (existing at baseline)
- `tests/integration/care-journey-lock-order.acceptance.mjs` (existing at baseline)
- `tests/integration/customer-completion-review.acceptance.mjs` (existing at baseline)

**Instructions**

1. Use fresh disposable PostgreSQL and documented barrier-based concurrency; no hosted SQL instrumentation.
2. Inject lost responses and repeat exact keys, then exercise changed payloads and revoked authority.
3. Compare events/history and private UI recovery with the allowed serial outcomes.

**Acceptance**

1. Lost response plus exact retry produces one action/event; changed-body replay conflicts.
2. Overlapping confirmation has at most one winner.
3. Simultaneous completion/review cannot duplicate Garage history.
4. Authority revocation blocks fresh/replayed commands and account change discards retained state.
5. Timeout or missing test observation is not counted as successful denial.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
2. node tests/ui/care-journey-privacy.mjs
3. node tests/ui/technician-completion.mjs

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-Q03

**Perform real iPhone and Android browser acceptance**

Owner: qa-tester. Support: product-designer, release-engineer. Target: D15–22. Priority: P1. Type: device-verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-V01, M1-R01, M1-D02, M1-S02. Existing GitHub work: [#90](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/90), [#100](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/100).

Deliverable: Device/browser/version matrix, redacted evidence and reproducible defects on one staging revision.

Source/contract and proposed scope:

- `docs/STAGING_PHONE_TEST_RUNBOOK.md` (existing at baseline)
- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)

**Instructions**

1. Prepare a short exact script and synthetic fixture inventory before requesting human device work.
2. Exercise actual iPhone Safari and Android Chrome, including upload chooser/camera where supported, keyboard, orientation and back/reload.
3. Check interrupted network/slow upload, role sign-in and private-data clearing; classify emulation separately.

**Acceptance**

1. Each device/browser result names actual hardware/version and tested revision.
2. Customer request→quote→booking→completion review and technician inbox/start/completion are exercised.
3. Touch/keyboard/focus and error recovery remain usable with no horizontal overflow at the supported phone sizes.
4. Denied access/account switches do not retain another account’s private state.
5. Unperformed device tests remain blocked; responsive emulation is never labelled physical or native acceptance.

**Verification**

1. Run the existing customer/technician browser CI matrices before physical-device steps.

**Human gates**

1. Human physical-device actions if no device-control capability is available; owner-authorized staging fixture writes.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-R01

**Bind source, deployment and migration provenance**

Owner: release-engineer. Support: backend-developer, qa-tester. Target: PRE; refresh per candidate. Priority: P0. Type: operations.

Preparation status: blocked-on-dependencies. Dependencies: M1-P01. Existing GitHub work: [#88](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/88), [#87](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/87).

Deliverable: Redacted manifest binding app/controller SHA, CI, deployment/origin, runtime flags, migrations, fixtures and backups.

Source/contract and proposed scope:

- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)
- `docs/STAGING_PHONE_TEST_RUNBOOK.md` (existing at baseline)
- `docs/STAGING_BACKUP_EXECUTION.md` (existing at baseline)
- `.github/workflows/staging-readiness.yml` (existing at baseline)

**Instructions**

1. Read current GitHub, Vercel and Supabase metadata without secret values or hosted changes.
2. Reconcile historical phone/backup candidates against the current accepted source.
3. Identify proposed staging write/cleanup scope before any hosted acceptance.

**Acceptance**

1. Production, staging and preview are distinguished; no new routing is called deployed without observing it.
2. Migration count/names are not treated as definition equality.
3. Exact HTTPS origin and relevant feature flags are recorded.
4. Preview/browser artifacts contain no server credentials.
5. Any missing restore or hosted acceptance evidence remains explicitly unverified.

**Verification**

1. Read-only provider metadata and exact-revision CI checkout verification.

**Human gates**

1. Any later deployment, migration, fixture provisioning or credential configuration is separately authorized.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-R02

**Verify encrypted backup and disposable recovery**

Owner: release-engineer. Support: security-reviewer, backend-developer. Target: D10–18. Priority: P1. Type: recovery-verification.

Preparation status: blocked-on-dependencies. Dependencies: M1-R01. Existing GitHub work: [#88](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/88).

Deliverable: Checksums, encrypted capture/oracle validation, restored synthetic sentinel state and cleanup evidence.

Source/contract and proposed scope:

- `ops/staging-backup/` (existing at baseline)
- `tests/ops/staging-backup*.test.mjs` (candidate/new scope; resolve before use)
- `docs/STAGING_BACKUP_EXECUTION.md` (existing at baseline)

**Instructions**

1. Reuse the reviewed backup implementation and choose a fresh disposable recovery target.
2. Exercise ciphertext/hash/oracle corruption and interruption cleanup.
3. Verify covered schema/role/data/private-media scope after recovery; list any uncovered recovery dependency.

**Acceptance**

1. Target and reviewed revision are bound; production cannot be selected.
2. CA/hostname validation remains enabled without insecure fallback.
3. Owner-held private recovery material never enters logs/repository/AI outputs.
4. Corruption rejects; expected synthetic sentinel state is recovered into fresh infrastructure.
5. Private temporary work directories are cleaned on success/failure; configuration alone is not counted as a successful backup.

**Verification**

1. node --test tests/ops/staging-backup*.test.mjs

**Human gates**

1. Owner recovery-key custody and specific approval for any hosted capture/recovery/export.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-R03

**Inventory payments, payouts and notification capability**

Owner: release-engineer. Support: backend-developer, product-designer, project-manager. Target: D5–12. Priority: P1. Type: discovery.

Preparation status: blocked-on-dependencies. Dependencies: M1-R01. Existing GitHub work: [#52](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/52), [#54](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/54).

Deliverable: Capability/decision brief distinguishing implemented, mocked, disconnected and owner-gated work.

Source/contract and proposed scope:

- `docs/FOUNDATION_ARCHITECTURE.md` (existing at baseline)
- `docs/CARE_JOURNEY_API.md` (existing at baseline)
- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)

**Instructions**

1. Inspect source/contracts and safe configuration-presence metadata; never read secrets.
2. List provider/account/data-flow/cost prerequisites, charge/refund/payout decisions and communication consent needs.
3. Feed isolated contract work to B06/B07 without claiming an active integration.

**Acceptance**

1. Payment success is not inferred from service completion; notification delivery is not inferred from an outbox/event.
2. No provider purchase, account creation, live API/send/webhook or financial transaction occurs.
3. Required commercial decisions and sandbox prerequisites are explicit.
4. Release checklist states which capabilities remain disconnected.

**Verification**

1. Source/contract inventory and existing tests only.

**Human gates**

1. Owner chooses commercial/provider requirements before later sandbox setup or spending.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-Q04

**Produce the final release-readiness decision packet**

Owner: qa-tester. Support: security-reviewer, code-reviewer, release-engineer, project-manager. Target: D25–30. Priority: P0. Type: release-assessment.

Preparation status: blocked-on-dependencies. Dependencies: M1-B05, M1-C05, M1-Q03, M1-Q06, M1-R02, M1-R03, M1-A06. Existing GitHub work: [#71](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/71), [#90](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/90), [#87](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/87).

Deliverable: Candidate-specific checklist, severity/reproduction/owner defect register and private-pilot/release recommendation.

Source/contract and proposed scope:

- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)
- `docs/STAGING_PHONE_TEST_RUNBOOK.md` (existing at baseline)
- `docs/STAGING_BACKUP_EXECUTION.md` (existing at baseline)

**Instructions**

1. Bind all accepted feature evidence to one exact source/staging manifest; rerun only required changed integration scopes.
2. Run the final authorized hosted allowed/denied journey and compare with local/CI/device results.
3. State blocked gates and commercial/native limitations; recommend next private pilot, blocked, or separately approved release.

**Acceptance**

1. Required head/integration CI is passed and non-skipped; tested source equals the staged candidate.
2. Critical privacy, ownership, duplicate-command/history and concurrency findings are resolved.
3. Actual physical-device evidence and current restore/rollback evidence are linked or marked missing.
4. No unit-only, mock-only or stale-deployment evidence is treated as full release acceptance.
5. Production readiness and autonomous service status are separate human-owned decisions.

**Verification**

1. SKYCAR_ENV=demo npm run check
2. node --test tests/api/*.test.mjs
3. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
4. Run the final scoped component/browser and authorized hosted acceptance matrix.

**Human gates**

1. Human final release decision; no automatic deployment, DNS, store submission or real customer onboarding.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-Q05

**Close deterministic lock-order coverage and reconcile the old flake**

Owner: qa-tester. Support: backend-developer, code-reviewer. Target: D4–9. Priority: P0. Type: test-only.

Preparation status: blocked-on-dependencies. Dependencies: M1-Q01. Existing GitHub work: [#133](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/133), [#114](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/114).

Deliverable: A deterministic lock-prefix regression candidate, or evidence that current source already closes issue133.

Source/contract and proposed scope:

- `tests/integration/care-journey-lock-order.acceptance.mjs` (existing at baseline)
- `tests/integration/week1-cross-lock-order.acceptance.mjs` (existing at baseline)
- `tests/integration/garage-care-db.test.mjs` (existing at baseline)

**Instructions**

1. First inspect whether issue114’s gated-hold fix is already present; do not resurrect the fixed sleep-based probe.
2. Reproduce issue133’s early-cancel journey-lock mutant on disposable PostgreSQL.
3. If still uncovered, add prefix probes after scope/vehicle/request boundaries using existing PID/blocking barriers; preserve current negative controls.

**Acceptance**

1. Early journey lock mutant fails the deterministic probe, not just a randomized stress run.
2. Existing skip-lock/inversion negative controls still fail.
3. Unmutated source passes fresh-database and documented busy-load cases.
4. No fixed sleep becomes the sole correctness barrier and a missing observation never counts as a pass.
5. No applied migration, product function or hosted database is altered by the test-only change.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs

**Human gates**

1. Independent review of lock instrumentation and test sensitivity.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

### M1-Q06

**Measure the connected journey before optimizing**

Owner: qa-tester. Support: backend-developer, release-engineer, product-designer. Target: D18–25. Priority: P1. Type: performance.

Preparation status: blocked-on-dependencies. Dependencies: M1-Q01, M1-C04, M1-T04, M1-R01. Existing GitHub work: [#100](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/100).

Deliverable: Exact-source route/API/DB baseline with p50/p95, sample sizes, device/network conditions and bounded optimization proposals.

Source/contract and proposed scope:

- `tests/ui/care-connected-customer.mjs` (existing at baseline)
- `tests/integration/garage-care-db.test.mjs` (existing at baseline)
- `docs/qa/staging/connected-journey-20261203.md` (existing at baseline)

**Instructions**

1. Inventory request/upload/quote/selection/confirmation/completion/history calls and identify measurement tier.
2. Use isolated synthetic data for load; measure hosted performance only at an approved low-impact test rate.
3. Profile confirmed bottlenecks; propose small changes instead of optimizing from intuition.

**Acceptance**

1. Observed timing is separated from proposed targets in issue100.
2. Report endpoint p50/p95 and sample count; mobile LCP/INP/CLS are not called field-p75 from one lab run.
3. Correctness remains zero duplicate bookings/history under documented replay/concurrency tests.
4. No production load, real customer data or unapproved third-party telemetry is used.
5. Only measured regressions/bottlenecks become implementation follow-ups.

**Verification**

1. GARAGE_CARE_TEST_DATABASE_URL=<fresh-local-disposable-url> node --test tests/integration/garage-care-db.test.mjs
2. Document the selected local/CI/browser measurement commands and raw summarized timings.

**Human gates**

1. Owner review of any target exception or hosted load scope.

Handoff: use the shared evidence record above; paid execution is not authorized by this card.

## Coordinator pickup and status updates

Read the JSON index, refresh current source/PRs, then choose the highest-priority
card whose required preparation dependencies have accepted dispositions. Within a
priority, prefer the earlier dependency/target window. Recheck the same facts
before any separately authorized write. Never run all cards just because a month
began. For coding, the closed executable registry and current authorization remain
a second, mandatory gate. Stop if the coordinator cannot establish one active
worker or if the reviewed manifest/policy/source changes.

Update a card only with evidence. Suggested operational states are proposed,
ready-for-preparation, preparing, ready-for-review, blocked, accepted-done and
not-needed-with-evidence. These states are project tracking labels, not execution
permissions. Preserve original acceptance and record any reviewed amendments.
Weekly reports name accepted product behavior, remaining defects and actual run
spend/reservations, not the number of bots or documents produced.

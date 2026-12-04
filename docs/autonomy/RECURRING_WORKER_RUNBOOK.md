# Recurring worker integration and final activation

Status: combined implementation candidate, not a running paid service.
This branch combines #144, #147, revised #148, #149 and the planning files in #150.
It does not merge those PRs to main, create a human review or change live settings.

## What is implemented

The new hourly/manual `skycar-recurring-worker.yml` uses the same concurrency
group as the legacy protected executor. Its jobs are select → coding → isolated
validation → draft publisher. Both repository switches must be exactly `true`;
missing/false values skip the workflow. No PR/issue event can start paid work.

The read-only selector reads the committed closed task queue and derives a fresh
request/fingerprint from current main. It verifies D-011, issue labels, completed
prior integrations, exact accepted-head formal reviewer metadata, successful core
head/integration CI and accepted-merge ancestry. Historical draft136 is explicitly
mapped to its reviewed adoption PR137; routing146 is mapped to integration153; recovered released runs remain consumed.
Actual human independence remains an external review requirement: a GitHub account
and APPROVED metadata cannot prove that a human inspected the code.

The paid path repeats admission with the same pinned mapping. The existing Git
notes ledger is the durable host adapter and atomic spending/intent fence. D-011
reservation rejects any consumed logical task ID across revisions/months. No new
SQLite service, second budget or separate task reservation store is installed.
The SQLite queue and coordinator module remain independently tested foundations;
this worker uses GitHub's existing durable notes ledger for actual admission.

The no-tap helper validates standing authority before checking environment mode.
Only explicitly enabled D-011 with no per-run value may use a main-only environment
without reviewers. All legacy diagnostics/recovery retain strict reviewer checks;
restore that environment protection before a manual recovery. Diagnostics and
recovery have a task-independent control preflight so an already implemented
product baseline cannot prevent safe billing or recovery operations.

## First executable assignment

The proposed queue contains exactly one new registered assignment,
`month-one-handoff-v1`, issue151, with a **10-US-cent reservation**. It can change
one Markdown document to exact reviewed bytes. The real Node container observer
checks those bytes and the trusted Python supervisor verifies fresh challenges.
This is a plumbing canary, not a claim of an app feature. It cannot merge/deploy,
change app code, alter credentials/roles or send a customer message.

The 41 month-plan cards are still planning, not automatically executable tasks.
After this canary, the worker becomes idle until another concrete reviewed task
is registered, authorized and eligible. Its prior draft must receive real review
and accepted integration before subsequent coding. Routing146 is adopted by integration153 at the identical candidate commit.
That adoption must itself have a formal human approval, all required checks and
merged ancestry. An unmerged or unreviewed153 still blocks the next assignment.

## Cost authorization: reservation is not a charge cap

The provider fallback currently omits session `spend_control`. Therefore
`budget_cents` and D-011 `max_run_cents` bind the requested internal reservation;
they **do not prove a provider-enforced per-run charge ceiling**. The dedicated
provider project hard limit (at most US$5 under current code) is the external
backstop. Do not promise that the canary's actual bill cannot exceed ten cents.
The owner must explicitly understand and accept this before activating this mode.

The revised standing schema requires `cost_control: provider_project_cap_only`
and checklist `understands_reservation_is_not_a_charge_cap: true`. Old standing
records lacking this disclosure are rejected. This proposal changes no actual
budget and does not sign/save an authorization. If a genuine per-run charge cap
is required instead, leave this service disabled until a supported mechanism is
implemented and verified.

Existing reservations are not erased. Last inspected December history was 487/500
US cents, leaving 13 cents of conservative capacity; the 10-cent canary reservation
fits that ledger arithmetic but not an independently proven ten-cent charge cap.
Live billing, acceptance and admission must still pass. Settlement uses the revised
#148 fixed-window/two-reading policy, with acknowledged late-reporting risk; a stable
cost observation is not a final receipt. Missing capacity blocks larger subsequent
tasks. A first settlement reading coupled to a rejected booking may not persist;
review a free checkpoint/reconciliation path before relying on it for liveness.

## Remaining activation sequence

1. Independently review the exact combined head and passing head/integration CI,
   including real Docker canary validation. Resolve any required changes.
2. Review/integrate routing draft146 through the established safe path and verify
   its accepted head/CI/merge ancestry. Preserve the historical136→137 mapping.
3. Merge the reviewed controller candidate. Refresh the final source and policy
   digest; do not silently activate a different branch or stale policy.
4. Confirm the dedicated project's hard-limit setting and current spend/session
   disposition. Prepare one month-bound D-011 record naming only the canary for
   initial activation, the reservation maximum and project-cap-only cost mode.
   The owner personally records current verification/expiry and saves acceptance.
   Handle the expired per-run D010 value explicitly; it must not shadow D-011.
5. The owner explicitly changes `skycar-agent-pilot` to no required reviewers,
   no unknown protection rules, no admin bypass and only custom main branch.
   Preserve branch protection and human merge/release review. Reuse existing
   protected secrets without reading, copying or displaying their values.
6. Enable both switches as the final owner-approved activation and dispatch the
   exact workflow once (or let the hourly event arrive). Observe one model session,
   confirmed deletion, real isolated validation, a draft, ledger completion and
   post-run spend evidence. An uncertain result stops; never rerun paid work.
7. Verify the next wake-up is idle, then record actual costs and canary outcome.
   No-tap coding is distinct from automatic merge or production deployment.

All final settings/signatures need a concrete owner handoff. A broad request to
finish engineering is not a human technical review, a saved acceptance or proof
that runtime settings have changed. Until those steps are observed, report this
as a tested implementation awaiting activation, not all bots running unattended.

## December 4 integration correction

GitHub rejected merging original146 with `10 of 10 required status checks are expected`,
even after identical-head companion153 passed the full matrix. Use153 as the
reviewed adoption, with its own formal human approval and normal merge checks.
The committed map retains136→137 and adds146→153; neither mapping waives review,
CI, candidate identity or merge ancestry.

The recurring selector needs explicit `actions: read` for environment/branch-policy
evidence and `checks: read` for accepted-head checks. Coding admission also needs
`checks: read`; it already has `actions: read`. Validation remains credential-free
and read-only. No write permission, live setting or paid execution is added.
Refresh the final standing authorization policy fingerprint after this correction
is independently reviewed and merged; the earlier unsigned draft is stale.

## Reviewed routing main-update pin

Owner authorized updating153 from main on4December. GitHub created
`4c91b7535c2dc1f141fc79e968e1e985b3d93bf6`, tree
`89aeccf64ffcf2304742537c02f069ca4b7fdc2c`, from candidate
`8f9cecc0bd580a47aa5086376ed840f0392c53b6` and main
`6ae7ec28a8292e3f1f778962c970440151dc8399`.
The binary Git diff of the four routing files against their respective merge bases
is byte-for-byte identical before and after this update. No application patch was
regenerated. The full tree differs because it now includes the reviewed controls.

The146→153 mapping therefore pins that exact candidate/integration/tree triple.
Any mismatch fails closed. Other adoptions still require identical full trees.
This is a reviewed explicit exception, not general patch-equivalence inference.
The updated153 head still needs its own exact-head formal human review, passing
core checks and merged ancestry. This control correction also requires review
and final integration before owner standing authorization is prepared.

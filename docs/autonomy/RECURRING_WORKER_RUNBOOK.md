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

## December 5 handoff for issue #101

Recovery run [47452852840](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/actions/runs/47452852840)
released the active lock. The old canary is permanently consumed.
The ledger retained 497 cents of December reservations. Of that amount, 487 cents
belong to two published drafts, #136 and #146. The remaining 10 cents stay
reserved for the released canary. The recovery observed 149 cents of project
spend at 00:17 UTC on December 5. Provider charges can arrive later.

The proposed next assignment is `technician-dated-hours-guidance-v1` on #101.
It corrects the Dated exceptions paragraph on the technician availability form.
The form already preserves all saved windows when their first window is left
alone. Editing that window replaces the list. The trusted validator checks the
visible paragraph in source and the digest of the entire file. Review the
rendered form and normal application checks on the eventual draft. This one
assignment proposes a 100 US cent internal reservation, subject to the existing
500-cent aggregate ledger ceiling and the dedicated provider project limit.
Actual charges can exceed the internal reservation.

1. Independently review this controller and all required checks, then merge the
   accepted source through normal branch protection. Keep the master switch off
   and the existing required environment reviewer for budget checkpoints.
2. On current protected main, dispatch **Skycar protected coding job** with
   operation **checkpoint-budget** and its exact approved SHA. The task, budget
   and fingerprint inputs do not determine any checkpoint amount. The protected
   job reads provider costs for the dedicated project and writes observations to
   the existing ledger. The run output reports the UTC window, first observation,
   history and effective capacity. An active run or a moved ledger parent blocks
   the update. It uses only the billing-read provider credential.
3. Repeat the protected checkpoint at least six hours after a persisted first
   observation. The next observation reuses the same UTC window across midnight
   within the month. Changed costs restart the six-hour wait. A confirmed
   settlement counts the observed window spend plus one cent and keeps released
   tasks at full reservation. Check the actual capacity and fresh provider
   headroom before admission. Two identical observations are an estimate, subject
   to the existing late-charge policy.
4. After independent acceptance and sufficient capacity, apply only the task
   label `skycar-task:technician-dated-hours-guidance-v1` to #101 alongside
   `agent-approved`. The owner can then record D-011 for this single task and
   the final merged policy digest, with maximum run reservation 100 cents and
   current project-cap confirmation. The existing canary authorization cannot
   start this task. Use the reviewed no-tap settings and observe one draft and
   the next idle wake-up. Independent product review precedes merge.

## Two-job hourly trial after #162

Run #13 published #162 at e828c889b5177a8c173ce17c013c2855d0b7c1b8. Its work is consumed. The executor was stopped and Moogly88's pilot-environment reviewer was restored. Start the next batch only on the reviewed, merged controller with its final D-011 record.

| Order | Reviewed assignment | Issue | File | Internal USD reservation |
| --- | --- | --- | --- | --- |
| 1 | customer-refresh-status-v1 | #165 | src/features/care/journey/customer.tsx | 1.00 |
| 2 | technician-completion-photo-hint-v1 | #166 | src/features/technician/inbox.tsx | 1.00 |

The first change gives the customer refresh message a status role. The second shows why Complete work is disabled until a completion photo is saved. The two drafts touch different files. Each task binds its input and output hashes. The external observer checks the actual file in the isolated validation job.

1. #162 was independently approved, passed all ten application and integration checks on its published commit, and merged directly through branch protection as 4a34cfc70c740292138f6fee004b7d643a3159f3. The same-head CI companion #164 closed with the same merge. The ordinary direct-merge proof uses #162's own approval, head, checks and merge ancestry.
2. Review the batch controller, including the companion lookup, automated tests and CI. After integration, verify both task baselines on current main. Verify that each dedicated issue is open with its own task label and `agent-approved`. The owner saves one D-011 naming exactly the two task IDs under the final policy digest and dedicated project, with max_run_cents 100, a UTC expiry within the month, and the existing project-cap acknowledgements. Verify cumulative ledger capacity and fresh provider headroom before coding. US$2 is the sum of the two internal reservations. The existing US$5 project limit governs provider exposure.
3. Enable the reviewed unattended environment and the executor for the two jobs. Keep the existing hourly workflow. Allow a scheduled event to claim task one. The worker runs one task at a time. While the first draft awaits review/integration, selection blocks before a new reservation or model call.
4. Obtain independent review on the first published draft. If a companion is required for full CI, use `integration/agent-pr-<published PR number>` at exactly the ledger's candidate commit. Once the checks pass, merge the reviewed original through branch protection when possible. If only a companion can be merged, obtain its independent review first. For an original that remains unmerged the selector reads the unique closed PR at that exact branch, verifies the immutable commit, repository and branch, both formal reviews, full checks, actual merge and ancestry. It does not create a branch or perform a merge. A changed head needs a separately reviewed resolution.
5. Leave the next wake-up to GitHub's hourly schedule. Report pickup only when the run event is `schedule` and the run/ledger identify **technician-completion-photo-hint-v1**. Record validation and draft publication separately. A manually dispatched run or a skipped cron is not evidence of automatic pickup. After the two drafts, verify the next wake-up is idle with no additional model call, then stop the executor and restore the required reviewer, prevent-self-review, main-only branches and disabled administrator bypass. Stop and reconcile on an uncertain outcome, expired authority or failed cost verification.

### Nine-role morning handoff

| Role | Assignment and evidence for the coordinator |
| --- | --- |
| Project manager | Deduplicate against #143 and #151. Track the two queue entries, dependencies and actual GitHub run IDs. |
| Product designer | Check that the customer refresh message is announced and the technician sees the prerequisite beside Complete work. |
| Customer developer | Own the one-file status-role draft for #165 and hand its exact commit to QA. |
| Technician developer | Own the #166 completion-photo hint after the customer change is accepted. |
| Backend developer | Verify saved completion-photo counts and existing API responses still drive the UI. Neither task changes the API. |
| QA tester | Verify customer refresh states and the technician's empty/saved photo states in a browser, and record the full required CI results. |
| Security reviewer | Check source scope, credential-free validation and single-use accounting. Send advisory findings to the human reviewer. |
| Release engineer | Verify the two supervised integration steps and the scheduled second pickup, then record idle/stop and restoration. |
| Code reviewer | Inspect each published diff and send findings to Moogly88 for formal independent review. |

The nine roles share the existing coordinator. Only the protected coding worker claims paid jobs. A completed two-job trial is evidence of a sequential handoff; it does not establish nine concurrent coding sessions.

## Customer refresh continuation after run 17

Manual run 47601389467 claimed `customer-refresh-status-v1` and stopped before a
model session. Recovery run 47604132109 released its lock at ledger revision
`fce926fb28a1b0f04bd7e86ad582ba900863db1b`. The original 100-cent booking
and consumed identity remain in the ledger.

The proposed continuation for issue #165 is `customer-refresh-status-v2`. Its
only edit adds `role="status"` to the existing refresh message in
`src/features/care/journey/customer.tsx`. A native scheduled run may reserve
100 cents once. Issue #166 needs separate authority and the reviewed integration
of the customer draft. The shared project ceiling is US$5.

### Proposed D-011 record

Keep the executor stopped during review. After Moogly88 reviews the exact head,
CI passes and the protected merge lands, verify the policy digest on current main.
Apply the matching task label `skycar-task:customer-refresh-status-v2` to the
open, agent-approved issue #165. The owner completes the timestamp and confirms
the checklist against the dedicated project before saving the record. This
template is intentionally invalid until completed. The expiry retains the
original trial deadline. If that window closes, obtain fresh authority.

```json
{
  "version": 1,
  "attestation_type": "owner_standing_authorization",
  "decision_id": "D-011",
  "repository": "jimmoq-hopsup-Hoqde6/skycar-site",
  "reviewer": "jimmoq-hopsup-Hoqde6",
  "project_id": "proj_6X0oPYbwi6a70uC4NP5AXiso",
  "policy_sha256": "35394e64ae10b7b91f8e538b99598752519cc9ca3bb72d039701fb9be05bc45e",
  "month": "2026-12",
  "allowed_tasks": ["customer-refresh-status-v2"],
  "max_run_cents": 100,
  "draft_only": true,
  "independent_review": false,
  "cost_control": "provider_project_cap_only",
  "verified_at_utc": "<actual UTC time of owner verification>",
  "expires_at_utc": "2026-12-06T23:00:00Z",
  "checklist": {
    "reviewed_task_registry_only": true,
    "provider_hard_limit_confirmed": true,
    "accepts_unverified_external_build_risk": true,
    "draft_only_runs_understood": true,
    "understands_reservation_is_not_a_charge_cap": true
  }
}
```

Use the existing hourly activation and restoration procedure. Verify fresh
provider and ledger headroom at admission. Stop at publication, expiry or
terminal failure, restore the reviewed environment, and verify the saved
settings. For a published draft, obtain exact-head checks and Moogly88 review.

# Autonomous operation and activation

Marcel requested autonomous operation of all nine roles on 3 December 2026, with a budget increase if necessary. This authorizes implementation and preparation of the setup. It does not sign a provider acceptance, assert independent human review, or extend D-009's single-pilot exception.

## Operating cycle

One coordinator runs hourly through the existing ChatGPT automation. It reads current source, issue #143 and the active PR heads, then invokes at most three relevant specialists at a time. All nine roles are available; idle roles do not run just to consume a slot. Each assignment has one task, one exact source revision, a concrete deliverable and an end condition. Specialists return to the coordinator; they do not publish independently.

Use the existing queue before creating work. Workspace task #140 and executor PR #142 are first. Reuse BOOTSTRAP.md assessments; only revisit changed evidence or prepare a new deliverable. A cycle can independently inspect source, run credential-free local checks, prepare task contracts and offer advisory QA/security findings. It reports a new result or actionable blocker, and stays silent for unchanged blocked work. A failed tool call is a failed assignment, not a completed role.

The schedule is an external wake-up mechanism, not a resident process or proof of a successful future run. It must retain access to current source and delegation tools. When unavailable, the coordinator reports the missing capability instead of claiming execution.

## Durable handoffs

The proposed coordination runtime is a separate state machine; it never reuses the paid executor ledger. A repository-wide claim binds the cycle, task, source and expiry. Two contenders must not both publish authoritative handoffs. An expired claim is uncertain and requires explicit reconciliation before another claim.

An atomic state update only fences writes to that state. It does not make a later GitHub comment, PR, merge or deployment atomic. Do not enable scheduled GitHub publishing merely because a lease exists. A reviewed adapter and end-to-end competing-writer/recovery evidence must first prove the actual supported mutation path. Until then, scheduled handoffs remain in the ChatGPT run result, and the runtime is an offline proposal.

## Spending

Retain the previously authorised A$100 weekly operating ceiling. Provider controls are denominated in US dollars; the current protected executor also enforces its existing US$5 ceiling and cumulative reservations. The weekly ceiling does not override that smaller technical limit. No new provider, paid subscription, auto-top-up, limit increase or currency-conversion assumption is configured by this change.

Before any proposed increase, identify provider/model, task, maximum run cost, intended cadence, existing committed spend and the resulting weekly total in Australian dollars. An increased headline budget cannot clear an uncertain reservation or prove session cleanup. Preserve existing reservations, verify provider spend and reconcile uncertainty using the reviewed recovery path. Never infer zero spend from a failed run.

The 3 December read-only audit found recovery run [47000754914](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/actions/runs/47000754914) succeeded and the ledger had `active: null` at `ef94f2bc2e015989825f3c59578d2fd03756f429`. The old November reservation is released, not still locked. December retains a US$1.87 reservation; rounded observed spend is not proof of zero cost. Re-fetch these facts before any further run.

## Path to autonomous coding

| Dependency | Required evidence | Owner |
| --- | --- | --- |
| Team instructions | Reviewed #144 at its exact latest head | Human reviewer |
| Coordinator persistence | Reviewed adapter, verified atomic backend and competing-worker/crash recovery checks | Implementation, then QA/security review |
| Workspace executor | #142 reviewed/integrated; exact main CI and task-specific acceptance | Human reviewer and existing protected executor |
| Provider recovery | Current spend, session disposition and reconciled durable reservation | Provider evidence and authorised protected recovery |
| First coding cycle | Completed by run 47001168296; generated #136 integrated through reviewed #137 at 6ef33e42197f24f438e4fcdfbb0fc3dff489c4a8 | Historical evidence; not authority for another run |
| Next coding cycle | New approved source/task/project/budget/fingerprint, current security evidence, protected owner approval; tests, cost report and draft PR | Existing protected executor |
| Recurring paid work | New reviewed authority and implementation for repeated execution, aggregate budget reservations, stop/recovery behavior and publishing isolation | Owner policy plus human security/QA review |

These are dependencies, not a claim that any gate passed. Refresh live GitHub/provider evidence before attempting each step. No AI session or second connected account can substitute for the required independent human reviewer. Do not dispatch a paid run, sign/save acceptance, merge, deploy, change secrets or write hosted data through the preparation schedule.

## Stop and recovery

Pause the nine-role coordinator to stop future preparation cycles. That does not cancel an active specialist or a separate GitHub run; inspect those separately. Preserve state and uncertain outputs, stop new work and reconcile them before restarting. A missing coordination store, failed compare-and-swap, changed source or expired claim must stop publication; none is a reason to reset history.

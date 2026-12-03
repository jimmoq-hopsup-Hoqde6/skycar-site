# Skycar nine-role development team

Requested by Marcel on 3 December 2026. Shared coordination: [issue #143](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/143).

`registry.json` enumerates nine roles. Every role reads `SHARED.md` and its role file. The existing Skycar oversight automation is the coordinator entry point; it selects relevant specialists, collects their handoffs and records changes in #143. Workers communicate through the coordinator and durable GitHub evidence.

This is an operational preparation team with an external background schedule, not a replacement for the protected coding executor. All eight specialists completed an initial read-only assignment on 3 December; see `BOOTSTRAP.md`. Subsequent scheduled execution still depends on successful automation runs and available tools. Roles are started on demand and finish their assignment; they do not remain resident.

The nine roles are project manager, product designer, customer app developer, technician app developer, backend developer, QA tester, security reviewer, release engineer and advisory code reviewer. The ninth role supplies technical review; qualified independent human approval remains a separate gate.

Marcel subsequently requested autonomous operation. See [AUTONOMY.md](AUTONOMY.md) for the hourly operating cycle, spending boundaries and concrete dependencies for recurring coding. The schedule can run preparation without a new chat instruction; paid execution still requires the existing protected path and reviewed recurring-run authority.

## Current queue

1. Workspace landing #140: await current-head independent review and integration of executor PR #142; fresh run-specific approvals remain required.
2. Product designer: role-aware sign-in UX contract coordinated with #140.
3. Technician developer + QA: one dated-exception persistence reproduction.
4. Customer developer: open-page quote-expiry contract and regression plan.
5. Backend: saved-hours/confirmation contract, with missing-schedule and override decisions identified.
6. Release engineer: exact-deployment evidence manifest, phone/backup gaps.
7. Security and code reviewers: advisory findings on the next proposed change, tied to its actual head.

This queue does not mark tasks agent-approved, authorise execution, install a new task registry or supersede issue acceptance criteria. Reconcile against live GitHub before each run.

## Pause and recovery

Pause the Skycar team coordinator in ChatGPT Automations to stop future team preparation runs. This does not cancel an already running specialist, a separate notification automation or a GitHub executor run. Inspect and stop those separately if needed. The existing executor kill switch and protected approvals are unchanged.

If source/head changes, discard stale readiness conclusions and recheck. If a specialist fails, record the failure; do not retry paid work or report completion. Keep existing work recoverable in the draft PR and coordination issue.

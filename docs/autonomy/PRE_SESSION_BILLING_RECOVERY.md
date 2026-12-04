# Pre-session billing failure recovery

This change handles the observed failure in run `47437169685`. It does not
authorize another paid run, refund reserved capacity, or clear an unknown session.

## Observed boundary

The reviewed source was main `4a35de6263618cba94863c76447cceb8b536b989`.
The first billing proof and durable claim succeeded. The subsequent Costs read
returned HTTP 429 inside `pilot.execute`'s initial budget verifier. That verifier
runs before the run directory and `creation_pending` state are written, and before
the first session-create request. The uploaded artifact contains only approval.json.
The exact failed log, artifact digest, source hashes and active ledger parent are
pinned in `scripts/autonomy/recovery/pre-session-47437169685.json` for independent
review. Absence of a state file alone never qualifies a different run for release.

No session ID is invented and no provider 404 is inferred. This is a separate
proof that the creation call was not reached, bound to this one reviewed failure.
It is not a provider receipt proving total project charges are finalized.

## Billing pacing

The read-only Costs snapshot restarts once after a 60-second cooldown when a 429
exhausts existing bounded SDK retries. Restarting discards partial pagination and
refreshes the query window for current-month reads; fixed settlement windows stay
fixed. Proof freshness starts when the Costs snapshot is read, so slower later
project reads cannot make an old snapshot appear fresh. A numeric Retry-After greater than 60 seconds,
an invalid delay, any other error, or another 429 stops the operation. No proof is
cached or given a new verification timestamp without a new provider response.
Session creation, model input and generated-code execution receive no new retries.

## Recovery gates

Recovery requires all of the following:

- Independent review and required CI on the complete source and recovery manifest.
- Current protected main and a first-attempt manual protected-executor workflow.
- Executor master explicitly false and the environment's required-reviewer gate
  restored. The no-tap environment does not authorize recovery.
- The exact unchanged active reservation and ledger parent in the manifest.
- Failed first-attempt run and job metadata, pinned failed source files, successful
  evidence upload, exact artifact ID/digest and unexpired artifact.
- Exactly approval.json in the downloaded evidence, its pinned bytes, and the
  canonical SHA-256 of the exact failed coding-job log. Any state, changes file,
  extra file, identity mismatch or modified evidence blocks release.
- A fresh provider budget proof immediately before release. Billing failure
  retains the lock. The ledger write rejects a moved parent.

The workflow injects only the billing-read credential. Recovery has no coding API
key and cannot create sessions, submit turns, publish, merge, deploy or reset the
ledger. It shares the normal executor concurrency group.

## Operator sequence after independent acceptance

1. Keep `SKYCAR_EXECUTOR_ENABLED=false`. Restore the required reviewer for
   `skycar-agent-pilot`, with administrator bypass disabled and main-only branches.
2. Select **Skycar protected coding job**, main, operation **release-pre-session**,
   approved_sha equal to the final reviewed current main, release_run_id
   **47437169685**, project unchanged and budget_cents **10**. The task input is
   unused by this control operation; it does not request a coding run.
3. The required human reviewer approves that recovery workflow. The job downloads
   the bound artifact and job log, checks evidence and billing, then releases only
   the active lock. A read-only `verify-evidence` command is available to reviewers
   before any release; it needs no billing/coding key and performs no ledger write.
4. Verify the released record, unchanged months and retained 10-cent budget. The
   old task remains permanently consumed under D-011. A new source SHA, environment
   toggle, month or this release does not authorize repeating it.

Do not dispatch another recurring run merely after release. An explicitly reviewed
fresh assignment or recovery/continuation contract and owner authority are needed
before more paid work. The existing 497/500 cents of December reservations remain;
there is no budget increase or unsupported charge-cap promise in this change.

The owner must not be asked to keep re-saving the current standing authorization
while this recovery change is under review. Prepare the final executable scope
and final policy fingerprint together before any later activation request.

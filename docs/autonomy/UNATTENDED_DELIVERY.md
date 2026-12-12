# Sequential unattended delivery: implementation and activation

Status: implementation proposal, not live execution or owner acceptance.
Related: #143, team preparation draft #144, tested product draft #146.

Marcel requested unattended app development on 3 December 2026. Implement the
controller without spending another pilot budget or repeatedly asking for task
microsteps. This request permits preparation and implementation; it does not
assert independent human review, expand credentials or install a paid service.

## Operating model

One durable coordinator selects one reviewed task manifest. A coding worker
produces a candidate; credential-free validation checks it; a trusted publisher
creates one draft PR. Design, customer, technician, backend, QA, security and
release roles supply bounded inputs when relevant. Nine simultaneous paid
sessions are not required. AI reviews remain advisory.

The first implementation is a standard-library SQLite queue with real atomic
transactions on one persistent host. It deliberately has no provider, GitHub,
subprocess, shell, scheduler or credential adapter. A queue claim is not authority
to execute a paid task. It cannot replace the existing executor ledger or D-010.
Do not enable the paid switch or install a schedule on the strength of queue tests.

The database must live on a persistent local disk with exclusive control of its
parent directory, outside generated-code mounts. A fresh ephemeral job workspace
or shared/network filesystem is not an acceptable production store. The runtime
needs supervised installation, backups and restore/reconciliation drills before
use. Restoring an older database can otherwise replay paid work. SQLite fencing
protects this store only; it cannot make an external model request or GitHub write
atomic. At-most-once submission requires the trusted adapter to consume a claim
before sending, record external identifiers, and stop after uncertain outcomes.

## Required execution invariants

- A reviewed batch binds repository, project, expiry, exact source revisions,
  registered task identities, request fingerprints and per-task budgets.
- A task never comes from arbitrary executable issue text or an untrusted worker.
- Only one task may be in flight, including while awaiting review/integration.
- Reserve the full task maximum before external submission. Never free a failed
  or uncertain reservation based on rounded spend or an elapsed timeout.
- A restarted worker does not resubmit a claimed task. Missing state, stale source,
  expired authority, insufficient budget, conflict and stop state block new work.
- Record the validated artifact and draft identity. Repeated publication or a
  changed outcome must be rejected; recovery needs explicit reconciliation.
- Independent approval and passing integration evidence must be obtained by a
  trusted host before the next task becomes eligible. Queue API inputs are not
  themselves proof of human review or CI success.
- Merge, deployment, migrations, customer messages and production writes remain
  outside unattended task authority.

## Concrete activation dependencies

| Component | Evidence needed before activation |
| --- | --- |
| Queue | Concurrent-process claim, replay, stop, expiry, spending and crash tests; persistent-host installation and backup review |
| Trusted executor adapter | Reviewed manifest -> exact fingerprint -> existing isolation/cleanup -> one draft; no automatic paid retries; external idempotency and uncertainty handling |
| Spending | One aggregate authority shared with the existing ledger; historical reservations retained; live provider cap/headroom verification and coherent code limits |
| Recurring policy | Explicit bounded batch acceptance, allowed task/files, expiry and aggregate cost; D-009/D-010 cannot be reused |
| Integration | Independently reviewed controller/workflow policy, exact-head CI and live backend recovery evidence |
| Service | Trusted persistent host, least-privilege credentials, stop/cancel behavior, monitoring and a successful unattended canary |

The queue is a separate controller component, not a second independent spending
allowance. Do not sum its budget with the old ledger or allow both controllers to
dispatch. The adapter must reconcile all prior reservations into one authority
before activation. The currently observed December ledger reserves 487/500 US
cents. Do not reset it, treat rounded spend as free capacity, or raise only the
provider dashboard cap. No provider or internal ceiling is changed in this PR.

## Work queue after workspace routing

1. Complete #146 human review and full head/integration database/browser CI; verify
   real customer, technician and operations default sign-ins on staging.
2. Reproduce technician dated exceptions through UI/API/reload; create a bounded
   fix only if the reproduction demonstrates a defect.
3. Reproduce quote expiry while continuously open and define stale-selection and
   retry behavior, preserving server expiry and account boundaries.
4. Specify saved-hours booking enforcement, timezone/DST, dated exceptions,
   absent schedules, interval containment and concurrent schedule edits.
5. Refresh release/source/migration/backup evidence and negative/device checks.

No executable batch is installed by this document. Later task manifests must pin
source after prior integration; an old batch is not silently rebased as main moves.

## Verification and next delivery

Run `python3 -m unittest discover -s tests/coordination -v` for the queue contract.
These tests use disposable local databases and no paid APIs. They do not prove
hosted execution, provider spend enforcement, external publishing idempotency,
independent approval or service liveness.

After this queue has review evidence, implement the trusted adapter and a
non-paying end-to-end simulator. Only then prepare the exact recurring policy,
spending changes and service installation for final owner approval and independent
technical review. Keep execution disabled until that concrete result is reviewed.

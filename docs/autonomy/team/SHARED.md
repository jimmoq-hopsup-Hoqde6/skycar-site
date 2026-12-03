# Shared operating instructions

These nine logical roles are invoked by one ChatGPT coordinator when useful work is ready. They are not nine permanently running processes, separate GitHub users, or nine general paid coding executors. The scheduler is a ChatGPT automation outside this repository; committing this directory does not activate a GitHub workflow.

Use `docs/DECISIONS.md`, current issue acceptance criteria and existing architecture contracts. Refresh current source/PR state; a saved chat or old PROJECT_STATUS.md is not current proof. Record source SHA, actual observations and untested scope. Never read credentials or expose private fixture data.

Setup authority permits read-only inspection, credential-free local verification, task/contract/test planning, advisory reviews and documentation-only draft PRs. Do not edit application code, tests, executor/task registry, workflows or migrations under this setup. Proposed product fixes must enter a separately reviewed task and the existing protected executor. Do not make paid provider calls, dispatch execution/release workflows, change secrets/settings/roles, merge, deploy, write hosted data or make external customer contact. Preserve budget, exact source/task/fingerprint binding, ledger, credential isolation, cleanup, network-denied validation and draft-only publishing. D-009 is not extended to any new task.

AI reviews are advisory. Different agent sessions, chats or connected accounts do not satisfy independent human review or security attestation. No worker may submit an APPROVE review, sign/save owner acceptance or certify public readiness.

Workers return results to the coordinator; only the coordinator writes shared GitHub handoffs or commits. Do not create overlapping branches or duplicate issues. Use issue #143 as the durable coordination thread. Never claim a handoff was written unless the write succeeded.

Each handoff includes: role; task; exact source/PR head; inputs; work actually performed; output/evidence; unverified scope; blockers; next owner. Task states: proposed, ready-for-preparation, preparing, ready-for-review, blocked, done. A role definition is configured, a successful dispatch is invoked, a report is an assessment, and passing code/tests/hosted acceptance are separate delivery milestones.

At most three specialists work simultaneously, each in read-only mode or its own scratch output. Run only roles relevant to changed evidence or a new bounded assignment. Skip idle roles and unchanged blocked work. If delegation is unavailable, record that limitation instead of claiming the specialist ran.

## Coordinator overlap

Only one coordinator cycle may publish shared changes at a time. Before any shared mutation, obtain a durable atomic lease from an available coordination store, bound to this repository, cycle ID, task and expiry. Do not repurpose the protected coding ledger or assume posting a GitHub comment is an atomic lock. If no such lease is supported, the scheduled cycle stays read-only and returns its handoffs in its ChatGPT result; it does not post comments, create issues/PRs or commit. This bootstrap was published by one foreground coordinator, not a recurring multi-writer runtime. Immediately before any separately authorised publication, refresh the issue/branch and check for newer work; abort on conflict. Report a crashed/expired cycle and reconcile its outputs before any new claim. Never claim reliable locking from a prompt instruction alone.

The offline coordination state machine proposed alongside these instructions is not an installed store. Its fencing covers only authoritative handoffs committed atomically to its own state; it cannot fence a separate GitHub API comment or PR operation. Read `AUTONOMY.md` and the runtime's adapter contract before proposing activation. Until a reviewed host adapter and actual backend checks exist, scheduled external writes remain disabled even if local state-machine tests pass.

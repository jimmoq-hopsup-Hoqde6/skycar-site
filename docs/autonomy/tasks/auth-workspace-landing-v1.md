# Next supervised bot task: authenticated workspace landing

Status: executor implementation merged through #142; the separate D-010 owner
alternative remains proposed and unsigned. No new paid run is approved or
dispatched by this document.
The independent security-attestation path remains available. Proposed D-010 adds
one task-specific owner-risk alternative (at most 300 US cents), pending personal
owner policy acceptance and protected integration; no acceptance is active from
this document. The historical D-009 owner exception is not accepted.
Issue: #140.
Proposed task ID: `auth-workspace-landing-v1`.
Dependency: independently accepted operations return-link fix #138.
Evidence motivating the task: hosted staging journey #139.

## User outcome

Without an explicit return destination, a successful sign-in opens the account's
workspace. Customers see Garage, technicians see their job inbox, and operations
administrators see the Care command centre. During the hosted test all three
accounts instead landed at Garage. The owner authorised this next improvement
on 3 December 2026.

Routing is a navigation choice. Every destination retains its current account,
role, ownership and feature gates. No role is granted or inferred by navigation.

## Contract to review

| Input | Destination / outcome |
| --- | --- |
| Safe explicit `next` | Preserve the validated pathname, query and fragment |
| No explicit `next`; verified roles include `admin` | `/operations/care` |
| No explicit `next`; no `admin`, roles include `technician` | `/technician/jobs` |
| No explicit `next`; other known roles or empty role set | `/garage` |
| Failed session or role lookup; malformed or foreign-account rows | Generic retryable unavailable response; no successful redirect |
| Unsafe explicit `next` | Reject before sign-in/provider work |

Precedence for multiple known roles is admin, technician, then Garage. Role row
order and duplicate roles do not change the result. The known role set is the
current database enum: customer, technician, fleet_member, fleet_admin, admin.
Unknown or malformed roles fail closed rather than selecting a privileged page.
An explicit valid destination wins over the default mapping; the destination's
existing authorization still decides access. No client-supplied role, metadata,
email address, query parameter or user ID may select an automatic workspace.

`undefined`, null and an empty `next` are treated as absent, consistently with
the existing return validator. Malformed types are rejected. The sign-in page
and client form must preserve absence instead of replacing it with `/garage`
before the server can distinguish a default from a deliberate return request.

## Server authority

1. Retain same-origin/CSRF, content-type, bounded JSON and strict request-key checks.
2. Validate an explicit return path before calling the provider.
3. Use the existing session-scoped Supabase client for password sign-in.
4. For automatic routing, verify the authenticated user with that client. Bind
   any returned role rows to that exact verified user ID. Reject a mismatch with
   the sign-in result; never query another user's roles or use a service key.
5. Read only the required user ID/role fields from `user_roles`, scoped to that
   verified user. Reject lookup errors, invalid shapes and unexpected roles.
6. Select a fixed internal destination and return through the existing private,
   no-store, Vary: Cookie response boundary. Keep provider details and all
   credentials/session tokens out of response errors and logs.

No schema, role grants, endpoint permissions, account creation, password reset,
payment, external notification or deployment changes belong to this task.
Explicit-return behavior should avoid an unnecessary role lookup; role lookup
failure must not affect a valid explicit return if that lookup is not required.
Authentication failure retains the current generic invalid-credentials response.

## Proposed candidate file scope

The reviewer must pin a new exact source SHA and baseline hashes after #138 is
accepted. Paths below are proposed, not an active write allowlist.

Production writes:

- `src/server/auth/http.mjs`: absence/explicit-return distinction, authenticated
  role lookup and default workspace choice within the existing handler.
- `src/features/auth/auth-entry.tsx`: retain absent return destination when
  serialising the sign-in request; credentials remain private form inputs.
- `src/app/auth/sign-in/page.tsx`: preserve missing `next` rather than forcing
  the customer default into every role's request.

Candidate test writes:

- `tests/unit/auth-http.test.mjs`: retain all existing tests and add role/default,
  explicit return, session binding, failure and error-redaction regressions.

Read-only dependencies include the current request-origin/API boundary modules,
session client implementation and role/RLS definitions. Candidate code cannot
edit those dependencies, workflows, policy, acceptance probes or task metadata.
If implementing the reviewed contract needs another writable file, stop and
revise the task definition through independent review before execution.

## Acceptance cases and verification

The companion JSON records mapping and explicit-return cases. It is test input,
not proof that the current application implements this task. It deliberately
does not contain a production implementation or credentials.

Trusted tests outside the candidate must additionally verify:

- Absence reaches the server through the page/form instead of becoming `/garage`.
- All three default destinations and mixed/duplicate/order-independent roles.
- Safe explicit destinations survive exactly; invalid return paths are rejected
  before provider calls, including foreign URLs, protocol-relative paths,
  backslashes, control characters and traversal to an unapproved page.
- Role queries are session scoped; a foreign user ID, inconsistent signed-in
  account, provider error, auth lookup error, role query error, bad row shape or
  unknown role cannot produce a successful automatic redirect.
- Existing endpoint access remains protected. A customer cannot gain operations
  access by visiting its URL or by forging a role/next/request-body field.
- Error output/logs remain generic and omit passwords, cookies, tokens, roles
  from foreign accounts and provider diagnostics. No tests may read live secrets.

Candidate unit tests alone cannot authorize publication. The existing executor
accepts only an exact reviewed production transformation because its external
probe cannot establish safety of arbitrary JavaScript. The new task must retain
that boundary: independently review and pin the exact allowed production
transformation, or separately review a stronger validation design. Do not replace
the old byte-level guard with a path-only allowlist or candidate-reported TAP.

## Executor work required before a paid run

The previous executor supported only `technician-command-account-v1`, issue #101 and
its exact insertion. The companion executor implementation adds the separate task
with a pinned production transformation and task-specific external assertions.
Registration in code does not approve execution.

Prepare a separate reviewed implementation covering all of these together:

1. Immutable task selection, issue #140 binding and approved-label checks;
   issue bodies never become prompts or arbitrary path selectors.
2. Exact read/write paths, fixed prompt, baseline hashes and exact production
   change verification for this task. Preserve the old task's behavior.
3. Task-specific unit command and trusted external acceptance probe; bind the
   exact case inventory and task to the validation receipt. Reject a receipt
   from the other task, empty/truncated/forged output, early exit and code that
   changes a trusted probe or authority boundary.
4. Task selection through prepare, coding, validation, publishing and workflow
   dispatch. Remove no source/current-main, fingerprint, budget, project,
   credential isolation, cleanup, ledger or draft-only checks.
5. Include new trusted policy/probe/registry files in the build-policy digest.
   Do not reuse the old pilot's task-specific D-009 owner acceptance for this
   task. Any new acceptance path needs an explicit reviewed decision; existing
   independent security-attestation handling must remain accurate.
6. Negative regression coverage for unknown tasks, cross-task receipts, changed
   budgets/source/project, broad path changes and missing/expired approval.

Only after that implementation and #138 have independent review, required CI,
merge and offline preflight can a new run be prepared with the current provider
headroom. The selected path requires a fresh independent security attestation for source and
policy, or the exact-run D-010 owner-risk acceptance described in
`docs/autonomy/WORKSPACE_OWNER_APPROVAL.md` after that separate policy is accepted
and integrated. Both paths require a new approved request fingerprint bound to
source/task/project/budget and protected environment approval for that run.
D-010 permits only one attempt at at most 300 US cents and asserts no independent
audit. D-009 remains limited to the original pilot.
No workflow/run number, budget or acceptance from the completed pilot is reused.

## Definition of done

The independently reviewed candidate merges, normal CI passes, and the three
dedicated staging account types land at their intended defaults through real
sign-in. Safe explicit customer journey return still works, and existing
operations/technician/ownership denials continue to hold. Record source,
deployment and hosted results before calling this task delivered.

This specification does not activate the bot, alter the deployed application,
authorise a specific paid run, or remove any independent review requirement.

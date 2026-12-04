# Explicit standing-authorized unattended environment mode

Status: proposed code and installation procedure. No GitHub setting, acceptance,
credential, spending ceiling or paid execution is changed by this document.

The original protected executor requires a reviewer in `skycar-agent-pilot`.
Monthly D-011 standing authorization alone does not remove that requirement.
This companion change introduces a separate default-off environment mode, gated
by `SKYCAR_UNATTENDED_ENABLED=true` **and** the valid current build-policy-bound
D-011 acceptance. A flag by itself never authorizes work.

## Trusted controller boundary

`require_execution_environment(github, root, sha, context)` validates the current
source/acceptance first. It returns the same verified acceptance marker used to
bind the durable ledger reservation and publication. Only when all hold does it
request no-tap environment verification:

- the separate unattended switch is the exact string `true`;
- the per-run `SKYCAR_GENERATED_BUILD_ATTESTATION` is absent/empty;
- standing authority validates the current owner, policy, project, UTC month,
  expiry, named reviewed task and requested reservation;
- project-cap-only cost mode and explicit acknowledgement that the reservation
  is not a provider-enforced per-run charge ceiling;
- the resulting marker is D-011, not an old D-009/D-010 record or independent
  per-run attestation.

Present per-run evidence retains precedence, including expired, malformed or
consumed evidence. It cannot silently fall back to D-011. The owner must handle
that stale protected variable explicitly during setup. With the switch absent or
`false`, valid standing authority still requires the normal reviewer environment.
Invalid switch values fail closed.

`GitHub.environment(unattended=True)` requires the existing exact environment,
admin bypass disabled, an explicit empty protection-rule list, and exactly one
custom deployment branch policy for branch `main` with no tags. Missing, reviewer,
timer, custom or otherwise unknown rule evidence is rejected. This mode verifies
the selected configuration; it does not grant permissions or mutate settings.

Legacy, billing and recovery callers continue using `github.environment()` with
reviewers required. Removing environment reviewers means those legacy operations
will fail closed until the owner restores the reviewer configuration. A reviewed
recovery procedure must account for that operational requirement. Do not relax
recovery to accept arbitrary standing records merely to avoid an owner action.

## Owner-controlled activation sequence

1. Finish independent technical review and exact final-head/integration tests of
   the combined dispatcher, ledger, standing acceptance, no-tap helper, workflows,
   task manifests and policy pins. A helper test is not end-to-end activation.
2. Confirm the exact reviewed task batch, valid provider project hard limit,
   aggregate capacity and existing reservation/session disposition. Resolve budget
   reconciliation residual risks explicitly; no limit is increased here.
3. Present the final policy digest and bounded standing-authorization template.
   The owner enters current verification/expiry values and saves their acceptance
   through the existing protected setup. AI code must not sign/save it for them.
4. The owner explicitly chooses the no-tap environment setting: remove required
   reviewers from `skycar-agent-pilot`, retain admin-bypass prohibition, and retain
   only the custom `main` branch policy. This is a material change to the approval
   mechanism and needs its own concrete action-time owner decision. Do not apply
   it just because broad autonomous work was requested.
5. Enable the reviewed unattended switch and executor only as part of the final
   approved activation. Verify an actual one-task canary, including cleanup,
   isolation, post-run spend evidence, one draft PR and no duplicate wake-ups.
6. Preserve human review/merge/deployment requirements. No-tap coding produces
   draft changes; it is not auto-merge or release authority.

A missing task, policy mismatch, uncertain paid outcome, stopped switch, month
expiry or failed proof blocks new work. Do not clear/reset ledger history to make
an unattended trial start. Stop scheduling and cancellation of already submitted
provider work are separate operations, both requiring observed disposition.

## Verification

`python3 -m unittest discover -s tests/autonomy -p test_unattended_environment.py -v`

These credential-free unit tests verify strict mode selection and environment
metadata rejection. They do not perform settings changes, provider calls, hosted
execution or actual human-review verification. Final integration must test that
the real coding and publication paths use this boundary before paid mutation.

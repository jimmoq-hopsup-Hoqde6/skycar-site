# Proposed owner approval for the workspace task

This is a proposal requested by Marcel on 3 December 2026. No owner acceptance is
signed, installed or active. It replaces the independent live-security sign-off
for one bounded invocation only if Marcel personally accepts D-010 and the tested
implementation is integrated through the protected process.

## What Marcel would approve

One supervised AI coding request for issue #140, `auth-workspace-landing-v1`, with
a maximum requested budget of US$3.00. Its output is a draft PR. Generated code
must still pass the reviewed byte-exact production guard, existing tests and
trusted external acceptance in credential-free, network-disabled containers.
There is no automatic merge or deployment. This is not activation of nine
unattended coding agents.

The assistant supplies technical findings and test evidence. Marcel accepts the
unverified external integration risk as owner; neither his wife's GitHub account
nor another AI session is represented as an independent technical reviewer.
Protected branch review and merge rules still apply and are not changed here.

## Observed evidence and its limits

| Observation on 3 December 2026 | What it establishes | What remains unverified |
| --- | --- | --- |
| #142 approved by moogly88 and merged at 95ad6edface1945d65f6e347aff0fc3154400170; 12 PR checks passed | Existing workspace-task implementation and exact tests passed | The account approval alone does not establish an independent live integration audit |
| Current committed policy suppresses `agent/` workflow jobs and `agent/**` Vercel builds | Repository build configuration guards generated branches | External integration behavior, inherited settings and other build consumers |
| Protected `skycar-agent-pilot` requires owner/moogly88 approval, main only, admin bypass disabled | Observed GitHub environment protections | This is not proof of every external credential's privilege |
| Expected billing/coding/publisher secret names exist; no values were accessed | Credentials are configured by name | Actual publisher/billing scope and isolation across other workloads |
| Vercel `skycar-v2-staging` project metadata listed SUPABASE_SECRET_KEY as Production-only; listed Preview variables were public/client/feature/origin settings | Observed project-level target scopes | Shared/inherited/custom-environment secrets and Preview tracking were not fully audited |
| GitHub Apps page listed ChatGPT Codex Connector, Claude, Netlify and Vercel; Cursor, Grok and Lovable were marked Suspended | Visible repository integration state | Enabled integrations' precise branch behavior, permissions and credential access; no app was changed |
| Read-only billing run 47100779244 succeeded at 12:00:07 UTC on source 95ad6ed | Coding key authenticated; provider USD monthly cap 500 cents; rounded observed spend 0; a 300-cent request fit then | Current spend at a later run and the dashboard's Enforce a hard limit switch; rounded 0 is not zero-cost proof |
| Ledger ef94f2bc2e015989825f3c59578d2fd03756f429 had active null and December reservations 187 cents | Historical completed pilot and retained reservations; 187+300=487 fits 500 | Current lease/reservations must be read again before a new run |

These observations support a limited owner decision. They do not certify all
external settings. No previously signed D-009 acceptance is reused or renewed.
The new code/policy changes the source and policy digest, so the old preflight
fingerprint and billing result are historical preparation, not final approval.

## Specific residual risk

If a connected build/deploy integration unexpectedly processes the generated
branch with credentials, it could disclose credentials or private data accessible
to that integration. Local isolation and the US$3 request ceiling do not prevent
that external event or bound its resulting harm. D-010 deliberately records
`external_integrations_audited=false` and `independent_review=false` so the owner
accepts this uncertainty explicitly. It is not an independent assurance.

Existing controls still reject unreviewed candidate edits, unknown tasks,
insufficient headroom, missing/stale approval, unsafe execution, failed cleanup,
ambiguous reservations and non-draft publication. Provider reporting/enforcement
may lag; the requested budget is not an exact final-invoice guarantee.

## Personal owner steps after policy acceptance and integration

1. Review the proposal, tests, known facts and residual risk. Record explicit
   acceptance of D-010. Preserve branch protections and the protected merge path.
2. Generate fresh offline preflight on actual merged current main for task
   `auth-workspace-landing-v1`, selected dedicated project and `budget_cents=300`.
   Obtain the new policy digest and request fingerprint. Recheck provider billing
   and the ledger; do not reset reservations or create duplicate paid sessions.
3. Personally verify in OpenAI Platform that the dedicated project's monthly
   US$5 or lower limit has Enforce a hard limit enabled. The read-only API's
   `enforcement=inactive` observation does not prove that dashboard switch.
4. Prepare one `operation=run` with those exact inputs and stop at the protected
   coding approval. Copy its numeric run ID. No model session is created before
   that gate. Do not approve while the acceptance is incomplete.
5. Marcel fills and saves his actual run-bound D-010 acceptance in the protected
   environment variable `SKYCAR_GENERATED_BUILD_ATTESTATION`. Preserve the old
   D-009 record as historical evidence. An assistant may provide this unsigned
   template but must not sign, timestamp or install an acceptance on his behalf.
6. Marcel personally approves the coding job and, after successful isolated
   validation, the publication job. The identical unexpired acceptance must be
   present at both stages. The result remains a draft requiring review.

If source, task, project, budget or fingerprint changes, stop and prepare fresh
inputs before any coding. Once D-010 is reserved, it is consumed even if session
creation fails, cleanup is uncertain or a reservation is later released. New
timestamps, another month or another source cannot authorize a second attempt.
No paid retry is implemented. Keep uncertain outcomes stopped for reconciliation.

## Unsigned template

Placeholders deliberately fail validation. Every acknowledgement is the owner's
personal decision, not a claim supplied by the assistant. Exact keys must match
the reviewed implementation. Do not add the D-009 supersession field.

```json
{
  "version": 1,
  "repository": "jimmoq-hopsup-Hoqde6/skycar-site",
  "source_sha": "NEW_MERGED_CURRENT_MAIN_SHA",
  "policy_sha256": "NEW_PREFLIGHT_POLICY_SHA256",
  "reviewer": "jimmoq-hopsup-Hoqde6",
  "verified_at_utc": "OWNER_ACTUAL_UTC_ACCEPTANCE_TIME",
  "expires_at_utc": "OWNER_EXPIRY_WITHIN_24_HOURS",
  "external_integrations_audited": false,
  "attestation_type": "owner_risk_acceptance",
  "independent_review": false,
  "decision_id": "D-010",
  "run_id": "WAITING_PAID_RUN_ID",
  "project_id": "SELECTED_DEDICATED_PROJECT_ID",
  "task_id": "auth-workspace-landing-v1",
  "budget_cents": 300,
  "request_fingerprint": "NEW_PREFLIGHT_REQUEST_FINGERPRINT",
  "draft_only": true,
  "max_runs": 1,
  "checklist": {
    "reviewed_assistant_evidence": true,
    "accepts_unverified_external_build_risk": true,
    "provider_hard_limit_confirmed": true,
    "supervised_draft_only_understood": true
  }
}
```

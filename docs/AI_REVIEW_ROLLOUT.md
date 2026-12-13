# Skycar independent review rollout

**High risk. Disabled by default.** Moogly88 should review this workflow, both
Python files, the App permissions and the environment restrictions. Keep the
existing CI checks, human approvals and `skycar/ai-review` requirement in place.
The reviewer never approves, merges, enables auto-merge or changes settings.

## What is trusted

- Only the protected default branch `main` supplies the workflow and Python
  code. Both checkouts use the triggering main SHA, with credentials discarded.
  Automatic events use `pull_request_target`. Manual runs must select `main`.
- The reader checks the live open, non-draft, same-repository PR. It compares
  two immutable commit IDs via GitHub, verifies file and line counts, and
  validates hunk lengths. It never checks out, builds, imports or runs PR code.
  Forks, missing patches, binary files, rename-only or mode-only changes,
  more than 300 files or 260,000 patch bytes stop automatic review. Split
  oversized changes or arrange an independent review with a trusted publisher.
- The model gets the diff as untrusted text and the policy files from main.
  The pinned Claude CLI runs with an empty working directory and home,
  no built-in tools, no MCP servers and no GitHub credentials. Its only
  credential is the subscription token. Findings go into the Actions summary,
  which is public on a public repository. Keep sensitive data out of PRs.
  Model judgments can be wrong. High-risk work still needs human review.
- A fresh runner receives only the validated head SHA and verdict from the
  review job. It receives neither the PR files nor the model report. Only this
  job can mint a short-lived installation token. It checks the App ID, rule,
  main SHA and PR head again, and reads back the exact check and conclusion.
  The App posts `success` for PASS and `failure` for CHANGES_NEEDED.
- The App's completed review of a PR, base and head is reused on repeated
  events. A changed head requires a new review. Comments and checks from
  other publishers never count. The workflow does not backfill verdicts.
  Keep the requirement to bring branches up to date with main. GitHub binds
  a check to a commit, so an old success cannot by itself detect base changes.

## Setup and first run

1. **First merge needs independent coverage.** This workflow cannot run from
   main until it has landed. A draft branch must never receive signing credentials
   or certify itself. Arrange a genuine review of the exact bootstrap commit
   through an independently trusted publisher with permission to record its
   result. If no such publisher exists, leave the first merge blocked. A human
   approval alone does not satisfy the separate required check.
2. Create a dedicated GitHub App for this repository only. Grant Checks read
   and write and the mandatory Metadata read permission. No repository contents
   write, administration, workflow or PR permissions. Disable webhooks if unused.
   Install only on `jimmoq-hopsup-Hoqde6/skycar-site`. Set repository variable
   `SKYCAR_REVIEW_APP_ID` to its numeric App ID, not the installation ID.
3. Before storing secrets, create the two environments below. For **each**,
   choose selected deployment branches and tags, add only the branch `main`,
   and allow no tags, wildcard refs, pull request refs or bypasses. Verify
   these rules before enabling. Check every other main workflow that could
   request these environments. An environment restricts refs, not workflow
   filenames. Protect workflow and reviewer changes with independent review.
   Never store these credentials at repository or organisation scope.

   | Environment | Only secret | Purpose |
   | --- | --- | --- |
   | `skycar-review-model` | `CLAUDE_CODE_OAUTH_TOKEN` | Generate locally via `claude setup-token` for the authorised subscription |
   | `skycar-review-publisher` | `SKYCAR_REVIEW_APP_PRIVATE_KEY` | Dedicated App PEM, including its header and footer |

4. After the reviewed code is on main, set repository variable
   `SKYCAR_REVIEW_MODE` to `manual`. Dispatch **Skycar independent review**
   on main with a single open PR number. Check its exact head first. This uses
   Claude subscription capacity and GitHub Actions minutes. The CLI is used
   directly so the model never receives a GitHub tool or checkout.
5. In the main ruleset, select the dedicated App as the required source for
   `skycar/ai-review`. If the App needs a first check to appear in the selector,
   a manual review creates an in-progress check after receiving a valid verdict.
   It intentionally stops there until the source is pinned. Save and verify
   the active rule, then dispatch again. The job performs a fresh review
   before completing that record. If GitHub cannot select the App, stop.
   Do not accept Any source or GitHub Actions as the final source.
6. Verify the check detail link, App ID, reviewed head, conclusion and PR merge
   panel. Test both a genuine changes-needed case and a genuine pass before
   turning on automatic reviews. Review outstanding auto-merge requests first.
   A successful check may let an already-approved PR merge immediately.
7. Once verified, coordinate retirement of the overlapping scheduled reviewer
   and set the mode to `active`. Existing PRs can be dispatched individually
   from main. Recheck the live head and update a behind branch before reviewing.
   CI, code-owner review and auto-merge remain separate repository controls.

## Failure and rollback

Leave the check required. Inspect the run summary and fix the cause. A stale
head, incomplete diff, unreadable response or refused API request cannot
produce a fallback status. Re-dispatch from current main after fixing an
operational error. For review findings, push the corrected code for fresh review.
To suspend new runs, remove the mode variable and cancel in-flight runs.
Revoke compromised credentials at their issuer and rotate them in their
respective environments before resuming.

Run the offline tests from the repository root with
`python3 -B -m unittest discover -s .github/skycar-review -v`.

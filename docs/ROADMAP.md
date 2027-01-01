# Skycar roadmap

This is the single source of truth for what Skycar is building next.
If another doc disagrees with this one, this one wins. Last updated 6 December 2026.

## The product in one line

Services bring customers in (repair and cleaning). The free Garage keeps them
coming back (their car, its history, reminders, membership).

## Where we actually are

- **The full service loop works on staging.** On 3 December 2026 a synthetic customer
  went all the way through on the hosted staging site: request with photo → technician
  quote → customer picks a time → operations confirms → technician starts and completes
  with photos → customer confirms → the job appears in the Garage history.
  Evidence: `docs/qa/staging/connected-journey-20261203.md`.
- `main` holds the Garage, Care requests, the customer journey, the technician
  workspace (jobs, availability, quotes, completion) and the operations workspace,
  with 27 database migrations.
- **Not done yet:** payments, outbound notifications (SMS/email/push), real
  customers, a production site.

## How the last month went

Since 10 November, 35 pull requests were merged. About 24 of them built
infrastructure for the bot team (budgets, billing checks, run reservations,
admission gates, recovery). The bots themselves delivered 3 small changes.
The bot system cost more time than it saved.

**Decision (proposed):** pause building the nine-bot team. One coding agent works
directly from the issues below, in small pull requests. The bot code already on
`main` stays there, switched off, and can be revisited after Phase A is live.

## Phases

Each phase goes live before the next one starts. Issues are grouped into GitHub
milestones with the same names.

### Phase A — Private pilot

Real Adelaide customers, a few suburbs, repair and cleaning only. A person writes the
quotes. Payment by Stripe payment link.

Must finish:

- PR #110: technician availability enforced when quoting and confirming
- PR #111: postcode re-checked when request details change
- PR #112: unreadable photos reported instead of hidden
- PR #75: journey timeline on My Jobs
- #101: technician sign-in, jobs, availability and completion
- #140: signed-in people land in the right workspace
- #165, #166: small customer/technician polish
- #54: payment by Stripe link (simple version first)
- #52: email or SMS when a quote arrives and when a job is confirmed
- #8: release gate, then production site and domain
- #192: pilot ops console in the Care command centre — refunds, payment release,
  technician payout setup, problem tickets (#183)
- #90, #100: one real booking tested on real phones

Known engineering debt to fix along the way: #114 (flaky test), #133 (lock-order test gap).

### Phase B — Reasons to come back

- #169: add a car by number plate
- #170: reminders for rego, service, insurance and recalls
- #171: install to home screen and push notifications
- #2: Garage foundation (umbrella)

### Phase C — Wow moments

- #172: price estimate from a damage photo
- #173: live technician tracking on the day
- #174: digital service book

### Phase D — Membership

- #36: Skycar+ membership and partner benefits

### Later

Fleet (#6), full admin control panel (#7 — the pilot essentials moved to #192 in Phase A), community (#15), reports (#32),
technician cards (#38), payments/notifications design drafts (PR #65).

## Working rules

1. **Merge small and often.** Every pull request branches from `main` and goes back
   into `main` within a day or two. No stacking pull requests on top of each other.
   Unfinished features hide behind a flag.
2. **Review scales with risk.**
   - Every pull request gets an independent AI review (D-015).
   - Payments, sign-in, permissions, customer data, database, server code and
     configuration: also an approving review by a person before merge.
   - Everything else (copy, layout, UI, tests, docs): merges once CI and the AI
     review pass. `.github/CODEOWNERS` enforces the split.
3. **Docs stay short.** This roadmap, `DECISIONS.md` and the API docs. No new status
   or recovery logs; progress shows in the milestones.
4. **One open pull request per area at a time**, so work never needs rescuing
   from merge conflicts again.

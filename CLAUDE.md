# Skycar — instructions for coding agents

Read this first, then `docs/ROADMAP.md` (what to build, single source of truth) and
`docs/DECISIONS.md` (why things are the way they are). If they disagree with this
file, the roadmap and decisions win.

## The product
Skycar (Skycar Pty Ltd, skycar.au) is a car-service booking app for Adelaide.
Services (cleaning, detailing, paintless dent repair, scratch repair) bring customers
in; the free Garage keeps them coming back. Three workspaces: customer, technician,
operations (Skycar staff). The customer is the priority.

## Stack and layout
- Next.js (App Router) + TypeScript, Node 24. Supabase/PostgreSQL. Stripe + Stripe Connect.
- `src/app/` pages and `src/app/api/v1/**/route.ts` HTTP routes (`api/internal/` is server-only).
- `src/features/` UI by area (auth, care, garage, technician). `src/components/` shared UI.
- `src/server/` server logic: `care/`, `garage/`, `technician/`, `payments/`, `auth/`,
  `notifications/`, `supabase/`, `http/`, `env.ts`. `src/domain/` pure business rules.
- `supabase/migrations/` ordered SQL migrations. Business state lives in the database
  (D-005): state changes go through `SECURITY DEFINER` functions with explicit grants
  and row locks, not ad-hoc queries from the app.
- `scripts/`, `ops/`, `tests/autonomy/`, `tests/coordination/` and the `skycar-*` bot
  workflows belong to the paused nine-bot system. Leave them alone.

## Commands
- `npm run check` = lint, typecheck, unit tests, build. Run it before every push.
- Individually: `npm run lint`, `npm run typecheck`, `npm test` (`tests/unit/*.test.mjs`),
  `SKYCAR_ENV=demo npm run build`, then `node --test tests/api/*.test.mjs`.
- Database acceptance tests need a fresh **local** PostgreSQL 17 (never Supabase or
  staging); see `tests/integration/README.md` for the database names and env vars.
  The combined suite is `tests/integration/garage-care-db.test.mjs`.
- UI suites are in `tests/ui/` and `tests/e2e/`; CI runs them via the
  `care-entry-ui` workflow.
- CI runs every check twice: on the branch head and on the merge with main
  (`(head)` / `(integration)`). All ten must pass.

## Rules that reviews keep enforcing
- **Migrations are forward-only.** Never edit a migration that is on main or installed
  on staging; add a new, later-dated file. Mention the staging install order in the PR.
- **Lock order matters.** Commands lock the journey row first, then payout, then
  payment. Copy the order used by existing functions; add a concurrency test for any
  new transition.
- **Check access before reading anything private** (#194: assignment check before
  payment status). Never leak another customer's or technician's data in errors.
- **Money is never "probably" done.** Treat Stripe timeouts, 409/429/5xx and
  `pending`/`requires_action` as unknown, not failed: keep the blocking state, keep the
  audit fields, and reconcile against Stripe (idempotency keys, metadata, list calls)
  before releasing anything. Only a definite outcome changes state. One payout per
  journey; refunds only by Skycar staff with a reason (D-012, D-013, D-014).
- **Webhooks:** platform and Connect endpoints have separate secrets; check source and
  test/live mode; return 500 on any read/save failure so Stripe retries; handle repeats.
- **Server rules decide, the UI explains.** Re-check rules in the database
  transaction that changes state, not only in an earlier read.
- Every behaviour change ships with tests. Unfinished features go behind a flag.

## Business rules
- Pricing (D-011): technician quotes before GST, +15% Skycar service fee, GST on the
  whole; the customer sees one total "all fees included" ($200 + $30 + $23 = $253).
- Customers pay only after Skycar confirms the booking; money is held by Skycar until
  the technician completes the job and the customer confirms, then the technician is
  paid automatically. Tell customers this before they pay.
- The "full refund if no technician accepts within 24 hours" rule is on hold. Don't build it.
- Quotes are a booking card, or "Needs technician review" with no price or button.
- Customer messages come from "Skycar".

## Safety
- Stripe test mode only. Never use live keys, real charges, payouts or refunds.
- Never commit `.env` files or secrets. Never send real SMS or email.
- Never touch production or the protected staging environment.

## Pull requests
- Branch from the latest main, one small PR per item, one open PR per area.
- Fill in `.github/pull_request_template.md`. Reference the issue and say what you tested.
- Review by risk (D-015, `.github/CODEOWNERS`): UI, docs and tests can merge after CI
  and the AI review; anything else needs Moogly88. Keep low-risk UI changes in their
  own PR where it's natural.
- Never merge, approve, enable auto-merge, push to main, or change CI, CODEOWNERS or
  repo settings yourself.

# Going live

What has to be true before real customers and real payments. Issue #8 is the release gate; this is its checklist.
The investor demo at `skycar.au` is a separate site. Launching the app does not need to replace it: the app can start at
its own address, such as `app.skycar.au`.

## Blocks launch

- [ ] **Owner's launch decision**, including taking real payments.
- [ ] **Live database.** A new Supabase project in Sydney with every file in `supabase/migrations`, in order. Never reuse the
      test database, and create no practice logins (`@skycar.example`) in it. Run the security advisor afterwards and turn on leaked-password protection.
- [ ] **Live website.** A separate Vercel project with its own settings. `node scripts/ops/launch-check.mjs`, run with those
      settings loaded, reports no fixes.
- [ ] **Stripe live mode.** Business verified, Connect enabled, both live webhooks created.
- [ ] **Stripe pays Skycar by hand.** Set the live account's own payout schedule to manual. On an automatic schedule Stripe
      sends the whole balance to Skycar's bank, including money held for unfinished jobs. Stripe holds money for 90 days at most.
- [ ] **Instant payouts, only if wanted.** Off until `INSTANT_PAYOUTS=on`. The steps in Stripe and the contract are in
      `docs/INSTANT_PAYOUTS.md`.
- [ ] **Practice refund in Stripe test mode.** On the test site: pay, refund, then press "Check refund status" on a stale
      page, and confirm in Stripe that only one refund exists. The automated refund tests use a stand-in for Stripe.
- [ ] **Email.** Sending domain verified in Resend, and `NOTIFICATIONS_*` set ([details](NOTIFICATIONS.md)).
- [ ] **Accounts.** Resend key saved, then `FEATURE_ACCOUNTS=true` ([steps](ACCOUNTS.md)). Try one
      sign-up, one password reset and one technician application with real inboxes.
- [ ] **Staff sign-in.** Every staff member has set up their phone, then `FEATURE_STAFF_TWO_STEP=true` ([steps](STAFF_SIGN_IN.md)).
- [ ] **Technicians.** At least three with current insurance, postcodes, published hours and Stripe payouts ready. Each one has
      confirmed the jobs they can do in their job inbox: nothing is sent to them until then ([rules](JOB_DISPATCH.md)).
- [ ] **Technicians' codes.** The sender name is approved and texts arrive, then `TECHNICIAN_PHONE_CHECK=on` ([steps](TECHNICIAN_PHONES.md)).
- [ ] **Cleaning prices.** Cleaners have set theirs, then `FEATURE_CLEANING_PRICES=true` ([steps](CLEANING_PRICES.md)).
- [ ] **Regular cleaning.** Cleaning prices are on, then `FEATURE_CLEANING_PLANS=true` ([steps](CLEANING_PLANS.md)).
- [ ] **Legal pages.** The owner has approved `/privacy`, `/terms` and `/guarantee`, ideally after a lawyer's review, then set
      `SKYCAR_LEGAL_NAME`, `SKYCAR_BUSINESS_ADDRESS`, `SKYCAR_ABN` and `SKYCAR_LEGAL_EFFECTIVE_DATE`. Until then they say "draft".
- [ ] **"How it works" film.** Hidden while `SKYCAR_ENV=production`. Show it only after the lawyer has approved the warranty, the
      1800 number and office address exist, and customers get a text when a quote arrives. Then change `howItWorksShown`, take the
      "coming soon" line off the page and copy the film to a private `films` bucket in the live database (D-039).
- [ ] **GST.** The accountant has confirmed D-011 and a sample [invoice](INVOICES.md), then `INVOICES=on`.
- [ ] **One full rehearsal on the test site**, on phones: request, quote, booking, test payment, work, confirmation, payout,
      refund, review, and every email.
- [ ] **One real job** with a known customer before opening to everyone.

## A small launch first, with the owner as the only technician

For invited customers in Adelaide. Everything under "Blocks launch" still applies, except:

- **Technicians:** one is enough. Skycar keeps looking for more after a request, and every quote still reaches the customer.
- **Payouts:** the owner can finish Stripe's payout form later. The technician's part waits in Stripe until then, for 90 days at
  most.
- **Technician contract, warranty reserve, business accounts, vouchers, referrals and cleaning prices** wait for the first
  outside technician or a later step. Leave their settings off.
- **Car lookup** can stay off. Customers type their car in.

Reviews and finished-job counts must come from real Skycar jobs. Practice ones stay on the test site: made-up reviews mislead
customers, which Australian Consumer Law forbids. Past work outside Skycar can be described in the technician's own words.

## Can wait

**Premium Skycar contractors** (technicians without a business name) stay off until a lawyer has answered the questions in
[CONTRACTORS.md](CONTRACTORS.md).

Reminders, push notifications, live tracking, switching on [car lookup](VEHICLE_LOOKUP.md) or
[referral rewards](REFERRALS.md), [business accounts](BUSINESS_ACCOUNTS.md), selling [gift vouchers](GIFT_VOUCHERS.md), service book, favourites, community and
the full admin panel.

## Watching it

Vercel's runtime logs hold one JSON line per failure. Search for: `unhandled_server_error`, `care_payment_needs_refund`,
`care_payout_pending`, `staff_alert_not_sent`, `notification_not_sent`, `voucher_payment_needs_refund`,
`voucher_email_not_sent`, `stripe_request_failed` (with Stripe's reason).

## Rolling back

- **Website:** in Vercel, promote the previous deployment.
- **Stop new requests:** set `FEATURE_CARE` to `false` and redeploy.
- **Database:** migrations only move forward; fix with a new one. Restore a Supabase backup only for lost or damaged data,
  because it also undoes newer bookings and payment records. Reconcile with Stripe afterwards.

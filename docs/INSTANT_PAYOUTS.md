# Instant payouts for technicians

Once the customer signs off, Skycar moves the technician's money to their Stripe account (D-013). From there (D-054):

- **Free:** Stripe pays their bank by itself, in a couple of business days. Nothing changed here.
- **Instant:** on `/technician/payouts` they can take it at once for a fee, usually within 30 minutes, any day of the week.

Top technicians get one free instant payout a week. "Top" comes from `care_top_technicians` (`20270213090000`). Until that script has
run nobody is top, and the two scripts can run in either order.

## What Stripe says (checked 1 January 2027)

- Instant payouts work in Australia, to debit cards and to bank accounts that support them, from 50 cents to $9,999 each
  ([Connect](https://docs.stripe.com/connect/instant-payouts)).
- Card payments can be paid out instantly as soon as the charge is complete. Without that, Australian money is ready after 2 business
  days ([payouts](https://docs.stripe.com/payouts)). Other payment methods, such as Zip, may have to settle first.
- Stripe charges the platform 1% of each instant payout. It also lists 0.25% + 25 cents for each payout and $2 a month for each
  technician paid that month ([AU pricing](https://stripe.com/au/connect/pricing)), which also apply to free payouts.
- New Stripe users can't use it straight away, and the platform has a daily limit. Technicians over the limit see nothing ready.
- The first normal payout on a new account can take 7 to 14 days. Don't promise "never wait" until that is known for technicians.

## How it works

1. The page asks Stripe for the balance that can go now and for a card or bank account that can take it.
2. The tap carries the amount and fee the technician saw. If either has changed, nothing is sent and they see the new one.
3. Skycar saves the attempt, asks Stripe for the payout, then takes the fee from what is left in their Stripe balance as an
   [account debit](https://docs.stripe.com/connect/account-debits). Stripe keeps 1.5% of that debit.
4. If Stripe's answer is lost, the page asks Stripe later and never sends twice. A fee that couldn't be taken is collected next time.

The fee is `INSTANT_FEE_BPS` in `src/domain/technician/instant-payout.mjs`. At 1% it only passes on Stripe's charge, so Skycar is a
little short each time: on $1,200 it takes $12, owes about $1.09 GST on that and pays about 18 cents for the debit.

 The warranty reserve (D-025) is kept before the money reaches
the technician, so it isn't affected. A customer refund after an instant payout has to be recovered from the technician or paid by
Skycar, as with a normal payout that has already arrived.

## Before `INSTANT_PAYOUTS=on`

Everything below is done by the owner or needs the owner's yes.

1. Stripe shows an instant payout limit for Skycar's account, and one practice payout has worked with `INSTANT_PAYOUTS=practice`.
2. In Stripe, Connect settings, External accounts: allow debit cards, and require a bank account first.
3. In Stripe, leave instant payouts off in the technicians' own Express page, or they skip Skycar's fee. Don't set a fee for instant
   payouts in Stripe's pricing tool, or they pay twice.
4. The "Connected accounts" webhook also sends `payout.failed` and `payout.canceled`.
5. The technician contract says Skycar may take this fee from their Stripe balance. Stripe requires binding consent.
6. The accountant confirms GST on the fee and how technicians get a tax invoice for it. The app doesn't make one.

## Settings

`INSTANT_PAYOUTS`: blank is off, `practice` works with Stripe test keys only, `on` covers real payouts. Run
`20270221090000_care_instant_payouts.sql` before the release even while it is off: the staff dashboard reads the fees.

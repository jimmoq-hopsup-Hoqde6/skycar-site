# Credit towards a booking

Money that comes off what a customer pays by card. Two kinds use it: gift vouchers, and referral
rewards given before 2027 ([REFERRALS.md](REFERRALS.md)); referrals now give points. Skycar covers the credit. The quote, the technician's price and the payout never change.

`job total = care_payments.amount_cents (card) + care_payments.credit_cents`

Refunds, Checkout and the Stripe checks use `amount_cents`, so they only ever deal with card money.

## How it works

| Step | What happens to the credit |
| --- | --- |
| Someone adds it (`care_credit_apply`), or it is the customer's own reward | Shown on the booking. Nothing is set aside. |
| Checkout opens (`care_payment_start`) | Set aside for this booking for 25 hours. Stripe closes a checkout after 24. |
| The payment goes through | Used. |
| Full refund, from Skycar or the Stripe dashboard | Given back once, with at least 90 days to use it. |

- `care_credit_plan(booking, total)` decides what comes off: one referral credit at most, then vouchers.
- `care_credit_summary(booking)` is what the customer sees.
- A voucher keeps whatever a booking didn't use. `care_credit_available(credit, booking)` says what is left.
- If credit is taken off while a checkout is open, that checkout's lower amount is refused.
- The card pays nothing, or at least 50 cents, the smallest amount Stripe takes. When it pays nothing there is no Stripe
  payment or Stripe refund: `care_payment_hold_without_card` and `care_refund_without_card` do both in the database.
- A payout is a transfer from the card charge, so it can't be larger than the charge. When the card paid less than the
  technician is owed, the payout comes from Skycar's own Stripe balance instead ([GIFT_VOUCHERS.md](GIFT_VOUCHERS.md)).

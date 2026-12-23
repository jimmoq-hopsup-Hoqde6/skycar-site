# Referral rewards

A customer shares their code. A friend who is new to Skycar gets $20 off their first job, and the customer gets $20 off
a later one. Off unless `REFERRALS=on`.

## Rules

Only the $20 for each side came up in the owner's conversation on 23 December 2026. The rest are defaults he can change.

| Rule | Default |
| --- | --- |
| Smallest job | $200, for both discounts. Skycar's fee on a $200 job is about $23.70, which covers one $20 discount. |
| When the reward is earned | When the friend confirms the finished work, so not for a cancelled booking. |
| Who counts as new | Nobody with an earlier paid booking on the same account, email or phone. A fully refunded one doesn't count. |
| How long a reward lasts | 12 months |
| Limit | 10 rewards a year for each customer. Their friends still get the discount after that. |
| Per job | One referral discount |
| Not allowed | Using your own code. Technicians earning from jobs they do themselves. |
| Refunds | A full refund gives a used reward back. If the friend is refunded, an unused reward is cancelled. |

The amounts live in `care_referral_rules()`. Change them there in a new migration, and in `REFERRAL_OFFER`
(`src/domain/care/credit.mjs`) and the "too small" message. A unit test checks that they match.

## What it costs

Skycar pays both discounts. The technician always gets their full price. A referral used on both sides costs $40. On a
$420 job, Skycar's 15% fee is about $49.80 before Stripe's charges. The accountant should confirm how the discount is
treated for GST, together with D-011.

## How it works

1. `/garage/invite`: a signed-in customer gets a code and link, and sees their rewards. It is linked from My Jobs and
   from a finished booking.
2. `/invite/CODE`: the friend's link. It remembers the code in their browser and starts a request. No account needed.
3. The friend uses the code on their confirmed booking, next to the payment. It is checked again when checkout opens, so
   one person with two open bookings gets one discount.
4. The reward comes off the customer's next payment by itself. It needs a signed-in booking, not a guest one.

Taking the money off is shared with gift vouchers: [CREDITS.md](CREDITS.md).

## Switching it on

1. Run `20270104080000_care_credits.sql`, then `20270105090000_care_referrals.sql`, before the release. With no codes
   made, payments work as before.
2. Set `REFERRALS=on` and redeploy. Customers need sign-up (`FEATURE_ACCOUNTS`) to get a code.

Switching it off stops new codes and new friend discounts. Rewards already earned, and codes already on a booking, still
count.

Not built: an email when a reward is earned, and a staff page listing referrals.

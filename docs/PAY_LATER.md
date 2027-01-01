# Paying bigger jobs over time (D-049)

Customers can pay for a bigger job with Zip. Zip pays Skycar the full amount at booking and the customer repays Zip. Off until
`PAY_LATER` is set.

## Why Zip and not Afterpay

Checked on 1 January 2027. Check again before switching it on: these terms and prices change.

| | Zip | Klarna | Afterpay |
| --- | --- | --- | --- |
| [Stripe's price](https://stripe.com/au/pricing/local-payment-methods), including GST | 5.49% + 30c | 4.99% + 55c | 6% + 30c |
| Largest payment through Stripe | $50,000 | $2,000 | $20,000, but [customers reach $2,000 at most](https://www.afterpay.com/en-AU/business/resources/education-hub/afterpay-merchants-vs-customer-limits) |
| Car repairs allowed? | [Not on its banned list](https://docs.stripe.com/payments/zip) | [Not on its banned list](https://docs.stripe.com/payments/klarna/compliance) | **No.** [Stripe's Afterpay terms](https://stripe.com/legal/afterpay-clearpay) ban "Auto services" and "Cleaning services" |
| Refunds | Up to 180 days | Up to 180 days | Up to 120 days |

A domestic card costs [1.65% + 30c](https://stripe.com/au/payments/pricing). On a $1,000 job that is $16.80, and Zip is $55.20. Zip's
plans of 12 months or more cost 7% to 11% and need its approval, so don't ask for them. Customers can't be charged extra for
using Zip ([Zip's terms](https://stripe.com/legal/zip)), so Skycar carries the fee. The technician's price and payout don't change.

## How it works

- **Which bookings:** `PAY_LATER_FROM` dollars or more (blank is $1,000) left to pay, with the work ending within 45 days. Zip's terms
  want the work done within 60 days of paying. Extra work and gift vouchers are card only.
- **Checkout:** Stripe shows every method that is switched on in its dashboard, so the app names the ones to leave out
  (`excluded_payment_method_types`). Afterpay and Klarna always stay out. With live keys and the setting blank, all three do. With test
  keys and the setting blank, the checkout is exactly as before.
- **Holding, sign-off and payout** work as for a card. Skycar has the money from the start, and the payout is a transfer from that charge.
- **Refunds** use the same buttons. They go to the customer's Zip account and stay "in progress" until Stripe confirms, usually in 3 to
  5 business days. Assume Stripe keeps its fee on a refund, as it does for cards.
- **Disputes:** a customer can complain to Zip for 180 days. Stripe then takes the money back while Zip decides, even if the technician
  has been paid. Losing one also costs $4.
- **Records:** Stripe's webhook saves which bookings used Zip and the fee (`care_pay_later`). The dashboard shows both. They are
  already inside "Customers paid". The invoice says "Paid with Zip".

## Before switching it on

1. Run `20270216090000_care_pay_later.sql` before this code goes live. Without it the staff dashboard can't load.
2. Test site: switch Zip on in Stripe's test payment methods and set `PAY_LATER=practice`. Try one payment, one that Zip declines, one
   refund and one payout. **None of this has been tried against Stripe yet.**
3. Real payments need Marcel's yes to the fee. Then Marcel switches Zip on in Stripe and accepts its terms. Ask Stripe to confirm that
   mobile car repairs paid at booking are fine. Set `PAY_LATER=on`.
4. Ask the lawyer whether naming Zip on the booking page needs anything more, such as Zip's own wording.

# Gift vouchers

Someone buys a voucher, gives it to a person, and that person uses its code to pay for a Skycar booking. Off by default.

- `FEATURE_VOUCHERS=true` lets customers pay with a voucher, and shows the voucher terms.
- `VOUCHER_SALES=on` as well opens the shop. On the live site emails must be on too, or the shop stays closed.

Marcel, 26 December 2026: customers may use vouchers, but Skycar doesn't sell or give any out yet.

## Rules

These are Claude's defaults. Marcel can change any of them.

| Rule | Value |
|---|---|
| Amounts | $50, $100, $250, $500, or any whole dollar amount from $20 to $1,000 |
| Lasts | 3 years after the day it was bought. The last day is shown on the voucher |
| Fees | None |
| Costs less than the voucher | The rest stays on it |
| Costs more | The card pays the difference. If that would be under 50 cents, the card pays 50 cents and the rest stays on the voucher |
| Change of mind | Full refund within 30 days if none has been used. Staff do it, and the app doesn't check the 30 days |
| Refunded booking | The voucher part goes back on the voucher, with at least 90 days to use it. The card part goes back to the card |
| Lost voucher | Staff find it at `/operations/vouchers` and send its link to the buyer |

## The law behind them (checked 23 December 2026)

- [ACCC](https://www.accc.gov.au/business/treating-customers-fairly/rules-for-gift-cards): at least 3 years, the last day shown
  prominently, and no fees after purchase.
- [ATO](https://www.ato.gov.au/businesses-and-organisations/gst-excise-and-indirect-taxes/gst/in-detail/rules-for-specific-transactions/gst-and-vouchers):
  no GST when a voucher is sold for its face value. GST is due when it is used, and on value that is written off after it expires.
- ASIC exempts gift products from financial services licensing if they can't be topped up, are only sold as gifts and show
  their last day ([2026 instrument](https://www.legislation.gov.au/F2026L00318)). These rules are built to fit that. The
  conditions were read in the 2016 version it replaced, so an accountant or lawyer should confirm before sales start.

## How it works

1. `/vouchers` saves an unpaid order and opens Stripe Checkout. Unpaid orders are deleted after a week.
2. Stripe says it is paid, by webhook or when the buyer returns. The voucher becomes a `voucher` credit ([CREDITS.md](CREDITS.md)).
3. The buyer sees it at `/vouchers/view#<private link>` to print or share. With emails on, it is emailed too.
4. On a confirmed booking, the code comes off the price before paying. If it covers everything, there is no card payment and
   no Stripe refund.
5. The technician is always paid their full price. When the card paid less than that, the payout comes from Skycar's Stripe
   balance. If the balance is too low, it stays pending and staff press "Retry payout".

Any refund of a voucher in the Stripe dashboard, even part of it, stops the voucher.

## Before selling them

- [ ] Marcel approves selling vouchers.
- [ ] Emails are on ([NOTIFICATIONS.md](NOTIFICATIONS.md)).
- [ ] Stripe's automatic bank payouts for Skycar's own account are manual, or leave enough in the balance to cover unused
      vouchers. Otherwise the voucher money is gone when the technician has to be paid.
- [ ] An accountant confirms the GST and licensing points above.
- [ ] One practice run with Stripe's test card: buy, use part, use the rest, refund an unused one.

Not built: choosing a delivery date, and stopping a voucher when its buyer disputes the card payment. Stripe won't refund a
disputed payment, so until that is built a disputed voucher keeps working.

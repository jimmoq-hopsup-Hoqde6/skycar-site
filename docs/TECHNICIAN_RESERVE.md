# Technicians' warranty reserve

Skycar gives customers the 7-day guarantee and the 2-year repair warranty (D-017), so Skycar pays if a technician won't fix
their own work. The reserve covers that: 10% of each payout, up to $1,000 for each technician (D-025).

## How it works

1. The technician agrees on `/technician/payouts`. Without that they are paid in full.
2. Each payout sends Stripe the full amount less the part kept. The amount is decided once, so a retry sends the same.
3. The part kept stays in Skycar's own Stripe balance and reaches Skycar's bank with its normal payouts.
4. If someone else has to redo a reported job, staff pay them, then record it on `/operations/technicians`.
5. When the technician leaves, the app says when the rest can go back. Staff pay it, then record it.

The dashboard shows the total. Refunding a customer after the technician was paid doesn't change the reserve: settle that by hand.

## Where the money sits

Stripe can hold funds for 90 days in Australia ([Stripe](https://docs.stripe.com/connect/account-balances)), and its own reserves on
technician accounts end after 180 days ([Stripe](https://docs.stripe.com/connect/connected-account-reserves)). Neither lasts 2 years, so
the money has to sit in Skycar's bank. Move it to a separate account, and match it to the dashboard each month.

## Before `TECHNICIAN_RESERVE=on`

Ask a lawyer:
- The technician contract must allow the reserve, say what it can be used for, and let the technician dispute a claim. A one-sided
  term in a standard contract with a small business can be void and bring penalties ([ACCC](https://www.accc.gov.au/business/selling-products-and-services/small-business-toolkit/unfair-contract-terms/introduction)).
- Is holding it for up to 2 years after the last job reasonable, and must it be held on trust?
- Does holding other businesses' money this way need any licence?

Ask the accountant:
- When does a GST-registered technician owe GST on the part kept, and when can Skycar claim it? In building work it is
  usually when the money is released ([HIA](https://hia.com.au/resources-and-advice/managing-your-business/dealing-with-contracts/articles/gst-on-retention-money)).
- How should the books show it? It is money owed to technicians, not income.

Every active technician must also have agreed, and the bank account must exist.

## Settings

`TECHNICIAN_RESERVE`: blank is off, `practice` works with Stripe test keys only, `on` covers real payouts. Switching it off
keeps nothing new and changes nothing already kept. Needs `20270120090000_care_technician_reserve.sql`, even while off: without
it, payouts wait as "pending" and no money is sent.

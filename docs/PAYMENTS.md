# Card payments (Stripe Connect)

Customers pay for a confirmed booking inside Skycar. Stripe keeps Skycar's 15% service fee and sends
the rest to the technician business's own Stripe account, which pays out to their bank. Skycar never
sees card numbers or technicians' bank details. Off until switched on.

## How it works

1. **Technician payout setup:** on **Technician → Payouts**, the technician taps *Set up payouts* and
   fills in Stripe's form (ABN, bank account, ID). Skycar stores only the Stripe account id and
   whether Stripe has approved it.
2. **Customer payment:** once a booking is confirmed, the booking page shows *Pay $X*. Stripe's
   checkout opens inside the page. Skycar's fee goes to Skycar's Stripe balance, the rest goes to
   the technician (a "destination charge"). Stripe's card fee is taken from Skycar's share.
3. **Confirmation:** Stripe calls `/api/v1/payments/stripe/webhook`. The signature is checked, the
   amount is checked against what was charged, and the booking shows *Paid*. Each event is applied once.
4. **Refunds:** issue them in the Stripe dashboard. A full refund marks the payment *Refunded*.

Safety: one open checkout and at most one paid payment per booking (enforced by the database);
an old checkout is closed at Stripe before a new one is opened.

## Fee settings

| Variable | Default | Meaning |
|---|---|---|
| `PAYMENTS_FEE_BPS` | `1500` | Skycar's fee in basis points (1500 = 15%) |
| `PAYMENTS_FEE_MODE` | `commission` | `commission`: customer pays the quote, Skycar keeps 15% of it. `customer_fee`: customer pays quote + 15%, technician gets the full quote |

## Switching it on

1. In Stripe: **Connect → Get started**, choose *Marketplace*, and complete the platform profile.
2. In Stripe: **Developers → API keys**, create a **restricted key** with write access to
   *Checkout Sessions*, *Connect (Accounts, Account links, Login links)* and read access to *Accounts*.
3. In Stripe: **Developers → Webhooks → Add endpoint**:
   - URL: `https://<your site>/api/v1/payments/stripe/webhook`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
     `checkout.session.expired`, `charge.refunded`, and (under "Connected accounts") `account.updated`
   - Copy the signing secret (`whsec_…`).
4. Apply migration `20261208090000_care_stripe_payments.sql`.
5. In the hosting settings (never in chat or GitHub):

| Variable | Value |
|---|---|
| `PAYMENTS_STRIPE` | `on` |
| `STRIPE_SECRET_KEY` | the restricted key (`rk_live_…`) |
| `STRIPE_WEBHOOK_SECRET` | the signing secret (`whsec_…`) |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | the publishable key (`pk_live_…`) |
| `SKYCAR_PUBLIC_URL` | the site address, e.g. `https://skycar.au` |

Test first with Stripe **test mode** keys (`rk_test_…`, `pk_test_…`) and card `4242 4242 4242 4242`.

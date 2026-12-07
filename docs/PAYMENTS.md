# Card payments (Stripe Connect)

Customers pay for a confirmed booking inside Skycar. **Skycar holds the payment** in its Stripe
balance. The technician's share (the quote minus Skycar's 15%) is released to their own Stripe
account only after the technician has completed the job **and** the customer has reviewed and
confirmed the work. If the customer reports a problem, nothing is released until Skycar resolves it.
Skycar never sees card numbers or technicians' bank details. Off until switched on.

## How it works

1. **Technician payout setup:** on **Technician → Payouts**, the technician taps *Set up payouts* and
   fills in Stripe's form (ABN, bank account, ID). Skycar stores only the Stripe account id and
   whether Stripe has approved it.
2. **Customer payment:** once a booking is confirmed, the booking page explains that the payment is
   protected (held by Skycar, released only after the customer confirms the work) and shows
   *Pay securely*. Stripe's checkout opens inside the page. The whole amount lands in Skycar's
   Stripe balance (a "separate charge"). Stripe's card fee is taken from Skycar's share.
3. **Confirmation:** Stripe calls `/api/v1/payments/stripe/webhook`. The signature is checked, the
   amount is checked against what was charged, and the booking shows *Paid — held securely by Skycar*.
4. **Release:** when the customer confirms the completed work, Skycar transfers the technician's
   share, tied to the original charge (`source_transaction`) and sent once per payment. The booking
   then shows *Released*. A backup sweep `GET /api/internal/payments/release`
   (`Authorization: Bearer $CRON_SECRET`) releases anything missed.
5. **Disputes:** if the customer reports a problem, the money stays held. Operations decides in the
   Stripe dashboard: refund the customer, or send the technician a transfer by hand.
6. **Refunds:** issue them in the Stripe dashboard. A full refund of a held payment marks it
   *Refunded*. Refunding after release also needs the transfer reversed in Stripe.

There is no automatic release: money stays held until both sides have confirmed. Release only after
review means money can sit in Skycar's balance for a while. Stripe pays Skycar's
balance out automatically; transfers tied to the original charge still succeed, but keep an eye on
held payments older than a few weeks and follow up with those customers.

Safety: one open checkout and at most one paid payment per booking (enforced by the database);
an old checkout is closed at Stripe before a new one is opened.

## Fee settings

Skycar's 15% is **built into the quote**. The technician enters what they want to receive (e.g.
$200); the customer is quoted one total ($230) with no separate fee line, and pays exactly that total.
The technician receives their full $200, Skycar keeps $30 (less Stripe's card fee).

| Variable | Default | Meaning |
|---|---|---|
| `PAYMENTS_FEE_BPS` | `1500` | Skycar's fee in basis points (1500 = 15%) |
| `NEXT_PUBLIC_SKYCAR_FEE_BPS` | `1500` | the same number, for the technician's quote form. Keep both equal |
| `PAYMENTS_FEE_MODE` | `included` | `included` (above). Alternatives: `commission` (fee taken out of the quote) or `customer_fee` (fee added on top at payment) |

Quotes written by operations on an expert's behalf are taken as the customer total.

## Switching it on

1. In Stripe: **Connect → Get started**, choose *Marketplace*, and complete the platform profile.
2. In Stripe: **Developers → API keys**, create a **restricted key** with write access to
   *Checkout Sessions*, *Transfers* and *Connect (Accounts, Account links, Login links)*, and read
   access to *Payment Intents*.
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
| `CRON_SECRET` | optional, 32+ random characters, for the release sweep |

Test first with Stripe **test mode** keys (`rk_test_…`, `pk_test_…`) and card `4242 4242 4242 4242`.

# Invoices

When the customer signs off a paid job, they get an invoice (D-023). They paid when they booked, so it shows nothing left
to pay. Asked for by the owner on 23 December 2026. Off until switched on.

## What happens

1. The technician marks the job completed, and the customer signs it off or it finishes by itself (D-020). The server issues
   the invoice straight after. The 10-minute retry (`/api/internal/notifications/dispatch`) picks up anything missed. If a
   job is never signed off, the invoice is issued 7 days after the work was done, because customers must get one.
2. The customer can download the PDF from their booking, and from **Invoices** in their Garage, under the car it is for.
3. A guest finds it on their booking. If they sign in, "Save to my Garage" keeps it there.
4. Once [email](NOTIFICATIONS.md) is on, the PDF is also emailed. Until then it waits, and is emailed when email is switched on.
5. If finished work is refunded, an adjustment note for that part is issued and sent the same way.

An invoice is a saved copy. Changing a booking, or Skycar's details, never alters one already issued. Invoices and
adjustment notes share one run of numbers, from 1001, without gaps.

## What it says

Skycar Pty Ltd is the seller, because customers buy from Skycar and technicians do the work for it (D-011, `/terms`).

| | Registered for GST | Not registered |
| --- | --- | --- |
| Title | Tax invoice | Invoice |
| GST | Amount shown: one eleventh of the total | Never mentioned |
| After a refund | Adjustment note | Credit note |

Always shown: seller, ABN, date issued, customer's name (needed from $1,000; an approved dealer or fleet's business name is
used), the car, and each piece of work with its quantity and price.

| Money | How it is shown |
| --- | --- |
| The booked quote | First line, at the full quoted price |
| Referral credit | A discount, so the total and the GST are lower |
| Gift voucher | A way of paying, so the total and the GST stay the same |
| Extra work approved and paid on the job | Its own line. Declined, unpaid, late or refunded extras are left out. |

Extra work and credit come from other scripts (20270109 and 20270104). This one looks for their tables when it runs, so
it works with or without them.

## Switching it on

1. Run `20270110090000_care_invoices.sql` and `20270116090000_care_invoice_after_sign_off.sql`.
2. **Confirm that Skycar Pty Ltd is registered for GST.** If it isn't, prices must change first: every quote now adds 10%
   GST (D-011), and a business that isn't registered can't charge it.
3. Show the accountant a sample. Ask about the timing (paid at booking, invoiced at sign-off), the refund wording, and how
   referral credit and vouchers are treated.
4. Set `SKYCAR_LEGAL_NAME`, `SKYCAR_ABN`, `SKYCAR_GST_REGISTERED` (`yes` or `no`) and `INVOICES=on`, then redeploy.

Anything missing or invalid keeps invoices off. Paid jobs already signed off get their invoice once it is on. Switching it off
stops new ones; customers keep those they have.

## Itemised, for an insurer or whoever pays the customer back

Asked for by the owner on 1 January 2027. A customer who pays for a repair and claims it back gets a second document, the
**itemised repair invoice**, on their booking under "Claiming this back?". It explains the invoice above and never changes it:
same number, same total, same GST, and it says that it isn't another bill or another tax invoice.

| Part | Where it comes from |
| --- | --- |
| Customer, car, work, prices | The saved invoice |
| Damage reported | The panels the customer chose when asking for the quote |
| Labour, paint and materials, parts | The technician who did the job, only if the customer asks for it |
| Claim number and number plate | Typed by the customer, and the document says so |
| Before and after photos | The technician's. If there are no before photos, the customer's own |
| Repaired by | The technician's business name, and their ABN if Skycar has approved it |

- **Nothing is guessed.** The app only knows one price for each job. Without the technician's split, each line shows one price.
- The technician enters their own price before GST, and it must add up to what they quoted, to the cent. Each amount printed
  includes its share of Skycar's fee and GST, and the document says so. The technician can correct it, which prints a new
  version number. What they're paid never changes.
- The technician never sees the claim number, the number plate or who the invoice is sent to.
- Only for repairs, and only while the job is paid in full. Once any of it is refunded, the document is gone.

**Emailing it.** With `FEATURE_INVOICE_SENDING=true` and emails on ([NOTIFICATIONS.md](NOTIFICATIONS.md)), the customer can type an
address and send the itemised invoice and the original from Skycar. Each email is one press by the customer, the wording is
fixed, replies go to the customer's own email, and a booking can send ten at most. Staff can't send it. Without the setting, they
download it and send it themselves.

Needs `20270217090000_care_insurer_invoices.sql`. Without it, the booking shows that the itemised invoice couldn't be loaded.

## Limits

- A job with a **partial** refund made in the Stripe dashboard gets no automatic invoice, and a partial refund afterwards gets
  no adjustment note. Skycar only makes full refunds (D-014), so handle these with the accountant.
- The PDF prints Western European letters. Other accents are dropped (Nguyễn prints as Nguyen), and other alphabets print
  as "?".
- Failures are logged as `invoice_run_failed` and `invoice_email_not_sent`.
- While emails are off, a technician only sees that a price split is wanted when they open the finished job.
- Most insurers decide before the repair whether they will pay. The itemised invoice comes after it, so it can't replace asking them first.

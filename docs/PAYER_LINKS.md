# Someone else is paying

After an accident the person who books isn't always the person who pays. The customer books as usual, then sends a private
link to the other person, who pays. Skycar holds that money like any other payment (D-052).

Off until `PAYER_LINKS` is set. `practice` works with Stripe test keys only. `on` takes real payments and needs emails on, because
the customer is told by email when it is paid or hasn't been. Run `20270218090000_care_payer_links.sql` first. It only adds.

## How it goes

1. The booking is agreed on and waits for payment. Under the Pay button the customer opens "Is someone else paying?" and types who.
2. They send the link from their own phone. Skycar never asks for the other person's phone number or email.
3. The link opens `/pay`. It shows the customer's first name, the car, the work, the technician, the time and the price, then Stripe's
   form. It never shows the customer's surname, contact details, address, photos or messages.
4. Once it is paid, the customer's open page changes within 15 seconds, a note appears on other Skycar pages
   ([REPLIES.md](REPLIES.md)), and an email goes out.
5. The customer checks the work and signs it off, and only then is the technician paid.

## Rules

| Question | Answer |
| --- | --- |
| How long does a link work? | 48 hours, and never into the last 2 hours before the appointment. A time from a cleaning price list is held for 24 hours at most. |
| What if nobody pays? | The customer is told. They can pay themselves or send a new link. A price-list time is let go, as always. |
| Can the customer change their mind? | Yes, until it is paid. The link stops working and its open checkout is closed. |
| Who signs off or cancels? | Only the customer. |
| Who gets a refund? | The card that paid. Gift voucher value goes back to the voucher. |
| Who pays for extra work on site? | The customer is asked, never the other person. |
| Who gets the invoice? | The customer. |

## How it works

- A booking has one payment. The link opens that same payment through `openCareCheckout`, so nobody can pay twice: a new checkout closes
  the earlier one, and a second payment is refused and reported to staff as before.
- `care_payer_links.session_id` is the checkout the other person opened. When that one is paid, `care_payer_follow_payment` records it.
- The token sits after `#`, so it isn't in server logs or sent to other sites. Stripe's return address holds only its own session number.
- For a price-list time, `booked_at` is moved so that the hourly release waits for the link. No existing function is replaced.
- Cancelling a booking, or letting its time go, ends the link.

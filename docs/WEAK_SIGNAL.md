# Weak signal

A customer with poor reception is never left wondering whether something went through. On a weak signal a request often
arrives while its answer gets lost, so the app finds out by itself instead of asking the customer to try again.

- **Sending a request without an account.** While the request is being sent, the phone also asks `POST /api/v1/care/guest-requests/status`
  every 8 seconds whether it has arrived. That question is tiny. It carries the random key of the request, and only a
  request that is completely saved, photos included, counts as arrived. The answer also sets the cookie that opens the request.
- **After a lost answer** `useKeepChecking` repeats the step with the same key: after 4 seconds, then with longer pauses, and
  straight away when the signal or the customer comes back. Nothing is sent or booked twice. It is used for sending, opening the
  booking, choosing a quote, agreeing on a time, booking a cleaning time, opening the payment form and checking a payment. A
  technician's price repeats the same way. Once it is sent, the list shows it as sent straight away and is fetched again until it loads.
- **After closing the page.** The phone keeps the car, the request number, when it was sent and, until the answer is known, the
  key and number of photos (`sent-requests.ts`, 30 days, never contact details or photos). My Jobs
  then shows "Your request" with where it stands, signed in or not. Its tab has a dot when the customer has to choose, pay or sign off.
  The first page and the Garage only say whether a request that was still being sent has arrived. The status comes from
  `GET /api/v1/care/journey/<id>/replies`; without an answer the request still shows. A request sent on another phone isn't there.
- **Paying.** The Stripe session stays in the address until Skycar has an answer, and there is no Pay button meanwhile. Before a
  new checkout opens, `closeCheckout` asks Stripe about the earlier one. If it was already paid, that payment is recorded
  and no second one is taken. If Stripe can't say, no new checkout opens.
- **Wording.** `SignalNote`: say what is happening, that nothing is lost or sent twice, and that it updates by itself.

`tests/ui/weak-signal.mjs` walks all of this. Emails that confirm a request are sent once `NOTIFICATIONS_EMAIL` is on.

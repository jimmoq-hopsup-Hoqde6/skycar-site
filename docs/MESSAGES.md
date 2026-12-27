# Chat between the customer and the technician

From a technician's first quote, the customer and that technician can write to each other, for cleaning and repairs. Off until
`FEATURE_CHAT=true`. Apply `20270122090000_care_messages.sql` and `20270125090000_care_messages_from_quote.sql` first.

- **Who:** the customer, the technician, and Skycar staff, who can only read (`/operations/care`). Each technician has their own
  conversation and never sees another's.
- **Before the customer chooses:** a chat for each quote, on the quote's card, while that quote can be booked. This is where they
  discuss the repair. The customer pays the price on the quote, so a new price goes there: the technician changes it below the
  chat, and the customer's open page reloads when it changes.
- **Once the customer has chosen:** the chat starts open, with the panel to agree on a day and time right above it
  ([QUICK_QUOTES.md](QUICK_QUOTES.md)). A time that is only written in the chat isn't booked.
- **After:** the chosen technician's conversation carries on, and the others end. It stays open until the 7-day guarantee is over, and while a reported problem is open. It closes when
  the booking is cancelled or refunded. The customer can still read a closed chat.
- **New messages** show on the booking, in My Jobs and in the technician's job list. An open chat checks every 8 seconds.
- **Limits:** 1,000 characters a message, 30 messages in 10 minutes for each person, 1,000 for a booking. Text only: a photo could
  show a phone number and get past the filter.

## No personal details

`src/domain/care/personal-details.mjs` stops a message with a phone number, an email or street address, a link, a social media
or messaging app, or bank details. The page says so and keeps the text, and the server refuses it, so nothing is saved.
It also catches spelled-out digits, look-alike characters, "at gmail dot com" and a number split over messages sent within
30 minutes. Lists of days, dates and times such as "29/12 30/12" or "0900-1100" get through.

No filter catches everything. Someone determined can still find a way, which is why staff can read the chat.

While the chat is on, the technician's job page leaves out the customer's phone number too. It keeps the name and address, which
they need to find the car. With the chat off, the number shows as before. `technicianContact` in `src/domain/care/messages.mjs`
decides this.

## Emails

With emails on ([NOTIFICATIONS.md](NOTIFICATIONS.md)), someone with unread messages gets one email until they have read them. It
never says what the message is. Nobody is emailed within two minutes of using the chat; the 10-minute retry route sends it if
the message is still unread. Messages older than a day are never emailed.

## API

`GET`/`POST /api/v1/care/journey/{id}/messages` and `/api/v1/technician/jobs/{id}/messages`. `POST` takes
`{"action":"send","id":"<uuid>","body":"…"}` or `{"action":"read","up_to":12}`, and answers like `GET`:
`{"enabled":true,"open":true,"unread":0,"quote_id":null,"messages":[…]}`. Before the customer chooses, their side adds
`?expert=<technician's id>`, and `quote_id` is the quote they can book now. A repeated `id` is saved once.

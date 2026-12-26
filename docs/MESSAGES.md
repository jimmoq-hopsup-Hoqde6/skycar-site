# Chat between the customer and the technician

On a confirmed booking the customer and the technician can write to each other, for cleaning and repairs. Off until
`FEATURE_CHAT=true`. Apply `20270122090000_care_messages.sql` first.

- **Who:** the customer, the technician on the booking, and Skycar staff, who can only read (`/operations/care`). A technician
  who takes over a booking doesn't see the earlier technician's messages.
- **When:** from the confirmed booking until the 7-day guarantee is over, and while a reported problem is open. It closes when
  the booking is cancelled or refunded. The customer can still read a closed chat.
- **New messages** show on the booking, in My Jobs and in the technician's job list. An open chat checks every 8 seconds.
- **Limits:** 1,000 characters a message, 30 messages in 10 minutes for each person, 1,000 for a booking. Text only: a photo could
  show a phone number and get past the filter.

## No personal details

`src/domain/care/personal-details.mjs` stops a message with a phone number, an email or street address, a link, a social media
or messaging app, or bank details. The page says so and keeps the text, and the server refuses it, so nothing is saved.
It also catches spelled-out digits, look-alike characters, "at gmail dot com" and a number split over messages sent within
30 minutes.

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
`{"enabled":true,"open":true,"unread":0,"messages":[…]}`. A repeated `id` is saved once.

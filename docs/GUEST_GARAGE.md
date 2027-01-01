# A Garage for bookings without an account

Someone can book without an account. Skycar keeps the booking ready, and it goes into their Garage once they confirm the email they
booked with (D-041).

## What the customer sees

1. After sending: "Keep it all in your Garage", with one button that emails a link (the normal sign-up email, `/api/v1/auth/sign-up`).
2. They open the link, choose a password and arrive in their Garage.
3. A booking sent from the same phone is added by itself. From any other phone they are asked "Is this yours?"
   first, and for the phone number on the booking.
4. Its car is in the Garage (or joined to the same car there), and the booking is in My Jobs and opens on every device they sign in on.
   Its invoice, the finished job in the car's history and the technician they keep go to the Garage too, also later on.

Sent while signed in, with the account's own email: it is added straight away.

## Rules

- **Only a confirmed email.** The database compares it with the email on the booking. Staff and technician logins find nothing.
- **An email alone isn't enough on another phone.** Someone whose address was mistyped could confirm it and read the booking. So the phone that
  sent it proves itself with its private cookie, and any other needs the booking's phone number.
- **Never by number plate.** Cars are sold. A plate only stops the same car being added twice to one person's own Garage.
- **Nobody is told whether an email has an account.** The reply to the button is the same either way.
- **Technicians never see the plate.** The car is stored beside the request (`care_guest_cars`), not in it. That copy is deleted once
  the booking is added, and otherwise after a year, when the next booking comes in.
- "Not mine" hides a booking. It can be undone on the same page. A booking that was added stays.
- A car chosen by hand has no make or model, so only the booking is added.

## Running it

Run `20270205090000_care_guest_garage.sql` **before** the website that uses it. It only adds. Cars are kept only while
`FEATURE_ACCOUNTS=true`. The emails count towards the limits in [ACCOUNTS.md](ACCOUNTS.md): 60 a day altogether, so raise that before
launch.

| Route | Does |
| --- | --- |
| GET `/api/v1/garage/guest-bookings` | `waiting` to be answered, and `added` |
| POST `/api/v1/garage/guest-bookings` | `{id, mine, account, phone}`; `phone` only with `mine: true` |
| POST `/api/v1/care/journey/[id]/garage` | `{account}`, from the phone that sent the booking |

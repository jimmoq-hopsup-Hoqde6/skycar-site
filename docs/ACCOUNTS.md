# Self-service accounts

Customers create their own account, anyone can reset a forgotten password, and technicians apply from
their account for Skycar staff to approve. Everything here stays hidden until `FEATURE_ACCOUNTS=true`.

## How it works

- **Sign-up** (`/auth/sign-up`) asks for an email only. The emailed link opens `/auth/confirm`, and the
  person then chooses a password. Choosing it *after* the link stops someone registering another
  person's email with a password they already know.
- **Change in the app**: a technician who knows their password changes it under Profile, without an email ([TECHNICIAN_PROFILE.md](TECHNICIAN_PROFILE.md)).
- **Reset** (`/auth/forgot-password`) uses the same link and password screens. Passwords can only be set
  within an hour of using an emailed link; being signed in is not enough. Other devices are signed out.
- Replies are the same whether or not an email has an account.
- `/auth/confirm` waits for a button press, so mail scanners that open links don't use them up.
- New accounts get only the `customer` role (existing `handle_new_user` trigger).
- **Technicians** apply at `/technician/apply`. Staff approve or decline at `/operations/technicians`.
  Approval creates the expert, swaps the `customer` role for `technician` and links the account, in one
  transaction. An account with customer bookings can't become a technician account, because a
  technician can't confirm completed work as a customer.
- **A second way to apply**, for a sole trader without a business name, has its own setting: [CONTRACTORS.md](CONTRACTORS.md).

## The emails

Skycar sends these two emails itself through Resend, like every other Skycar email. Supabase only makes the one-time
link (`auth.admin.generateLink`), so its email sender, templates, Site URL and redirect URLs are **not used**.
The wording is in `src/server/auth/account-email.mjs`.

- Signing up with an email that already has an account sends "You already have a Skycar account" with a link to
  choose a new password. The page says the same thing either way.
- Limits for any 24 hours (`ACCOUNT_EMAIL_LIMITS`): 5 emails to one address, 20 from one visitor, 60 altogether.
  Past them nothing is sent, and the log says `account_email_limit`. Raise the total with the Resend plan.
- An email that couldn't be sent is logged as `account_email_not_sent`, without the address.

## Turning it on (per environment, in this order)

1. Run migrations `20261224090000_care_technician_applications.sql` and `20270130090000_account_email_limits.sql`.
2. Verify `skycar.au` in Resend, create an API key with "Sending access" only, and save it in the hosting settings as
   `RESEND_API_KEY`. `NOTIFICATIONS_EMAIL` can stay off: it only switches the booking emails.
3. In Supabase → Authentication, leave "Confirm email" on (the default) and set the minimum password length to 10.
4. Set `FEATURE_ACCOUNTS=true` and redeploy.
5. Create an account, reset its password and submit one technician application as a check.

## Not included

- Applicants are not emailed the decision; they see it at `/technician/apply`.
- No CAPTCHA. Only the limits above apply. Add one before advertising sign-up widely.

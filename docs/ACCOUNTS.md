# Self-service accounts

Customers create their own account, anyone can reset a forgotten password, and technicians apply from
their account for Skycar staff to approve. Everything here stays hidden until `FEATURE_ACCOUNTS=true`.

## How it works

- **Sign-up** (`/auth/sign-up`) asks for an email only. The emailed link opens `/auth/confirm`, and the
  person then chooses a password. Choosing it *after* the link stops someone registering another
  person's email with a password they already know.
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

## Turning it on (per environment, in this order)

1. Run migration `20261224090000_care_technician_applications.sql`.
2. In Supabase → Authentication:
   - **Email provider:** keep "Confirm email" on. If it is off, Skycar refuses sign-ups.
   - **SMTP:** add a custom sender. Supabase's built-in one only emails the project's own team.
   - **Minimum password length:** 10.
   - **URL configuration:** Site URL = the app's address; add `<app address>/auth/confirm**` as a redirect URL.
   - **Email templates:** use the two links below. The default links only work in the browser that
     asked for them, which fails when someone signs up on a computer and reads email on a phone.
3. Set `FEATURE_ACCOUNTS=true` and redeploy.
4. Create an account, reset its password and submit one technician application as a check.

Confirm sign up:

```html
<h2>Welcome to Skycar</h2>
<p><a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}">Confirm your email and choose a password</a></p>
```

Reset password:

```html
<h2>Reset your Skycar password</h2>
<p><a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}">Choose a new password</a></p>
<p>If you didn't ask for this, you can ignore this email.</p>
```

## Not included

- Applicants are not emailed the decision; they see it at `/technician/apply`.
- No CAPTCHA. Supabase's own rate limits apply. Add one before advertising sign-up widely.

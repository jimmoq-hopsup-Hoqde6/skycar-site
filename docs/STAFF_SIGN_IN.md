# The phone code for staff

Staff see every customer and can give refunds, so a password alone should not open the staff pages. With
`FEATURE_STAFF_TWO_STEP=true`, every staff read or change also needs a six-digit code from an authenticator app, entered
once at sign-in. Customers are never asked. Technicians have
their own code, by text ([rules](TECHNICIAN_PHONES.md)). No database script is needed.

## How it works

- Supabase Auth keeps the secret and checks the codes. A session that has passed carries `aal2`; the server reads that from the
  verified session before anything staff-only (`requireStaffStep` in `src/server/auth/staff-step.ts`).
  **A new staff route must call it too.**
- `/auth/two-step` sets up a phone or asks for its code. Setting up needs an emailed link used in the last hour, so a stolen
  password can't connect the thief's phone through Skycar.
- Whoever has set up a phone is asked for its code at sign-in, whether the setting is on or off. The setting only decides
  whether staff pages *insist* on it.
- With a phone set up, a forgotten password asks for the code before the new password. Supabase requires that.
- Supabase limits how often codes can be tried.

## Turning it on (in this order, so nobody is locked out)

1. `FEATURE_ACCOUNTS=true`, because the emailed link is needed.
2. Each staff member opens `/auth/two-step` while signed in, follows the link in the email, chooses a new password and adds
   Skycar to their codes app.
3. Each signs out and in again with a code.
4. Set `FEATURE_STAFF_TWO_STEP=true` and redeploy.

Do step 2 before the setting. Until a phone is connected, someone with the password could try to connect their own by talking to
Supabase directly. Once one is connected, Supabase needs its code to add another.

Practice staff logins without a real inbox can't finish step 2, so they stop working on the staff pages when the setting is on.

## A lost phone

In Supabase → Authentication → Users, open the person and remove their MFA factor. They can then set up a new phone as in step 2.
To open the staff pages without codes in an emergency, set `FEATURE_STAFF_TWO_STEP=false` and redeploy.

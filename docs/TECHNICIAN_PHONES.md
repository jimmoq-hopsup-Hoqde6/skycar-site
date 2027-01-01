# Technicians' mobile numbers and sign-in code

One technician account per mobile number (D-062). A code by text proves the number, and the same kind of code is the second step of a
technician's sign-in. Only Australian mobile numbers count.

`TECHNICIAN_PHONE_CHECK` decides about the codes:

| Value | What happens |
| --- | --- |
| blank | No codes. A number can still have only one account. New numbers wait for staff. |
| `practice` | Nothing is texted: the page shows the code. Never in production. Numbers checked this way don't count once it is `on`. |
| `on` | Texts go out through Mobile Message. Without its keys nobody gets a code, so technicians can't sign in on a new phone. |

## One account per number

`care_technician_phones` holds each number once. Everyone who takes or frees a number waits for the same lock.

- **Applying:** with codes, the number is confirmed on the form before the application can be sent. A number in use goes to staff.
- **Changing it in Profile:** with codes, at once after the code. Without them, after staff have called it.
- **Technicians from before:** the script gives each of them their number, the first one wins when two share it. The first sign-in with a
  code confirms it. Who has no number is asked on their Profile, and staff see them under "Not confirmed yet".
- **Deleting an account** frees its number.
- **The same ABN** is only shown to staff: two people in one business share it. Deleted accounts count too.

Nobody is told that a number is taken until the code proved it's theirs. Until then only staff see it, and the application can't be approved.

**A recycled number:** phone companies give old numbers to new people. On `/operations/technicians`, under "Mobile numbers", staff see who
has the number now and can move it. The other account then has none and is asked for a new one.

## Signing in

After the password, or an emailed link, a technician enters the code texted to the number Skycar has. "Remember this phone" skips it there
for 180 days. Applicants and customers aren't asked; staff have [their own code](STAFF_SIGN_IN.md).

Supabase's sign-in exists as soon as the password is right. So `createSupabaseServerClient()` answers "nobody is signed in" until the code
is in, for every page and route. Only the sign-in pages use `createSupabaseSignInClient()`. **Never use that one anywhere else.**

**Lost the phone or number:** "I don't have this number any more" on the sign-in page sends the new number to staff. Staff must call and ask
something only the technician knows: whoever asks had the right password, but that may be stolen. Their yes signs out every old phone.

Bank details are changed at Stripe, which has its own checks.

## Limits

One code a minute, five a day for each person and each number, 300 a day in all. A code works for 10 minutes and 5 tries, and only the
newest one. Skycar stores a keyed hash of it, for a day. Overseas numbers are refused, which also stops texts to expensive numbers.

## Cost

Mobile Message, checked 1 January 2027 (https://mobilemessage.com.au/pricing, without GST): about 4 cents a text, no monthly fee. A
technician needs one text per phone every 180 days. Supabase's own phone sign-in doesn't support this company. Twilio Verify costs about
10 US cents a check.

## Turning it on

1. Run `20270226090000_care_technician_phones.sql` just before the website that uses it. It replaces one function,
   `care_technician_details_save()`.
2. Try `practice` on the test site.
3. The sender name is approved on the national register. Without that, texts show "Unverified".
4. In Vercel: `MOBILE_MESSAGE_USERNAME`, `MOBILE_MESSAGE_PASSWORD`, `SMS_SENDER`, then `TECHNICIAN_PHONE_CHECK=on`. Try it first with one
   technician account.

Everyone is asked to sign in once more when it's switched on. To let technicians in without codes in an emergency, leave
`TECHNICIAN_PHONE_CHECK` blank and redeploy.

# Business accounts for car dealers and fleets

A dealer or fleet sends its business details, Skycar staff approve them, and the business then sees all its cars on one page
with the latest job for each and a button to book the next one. Hidden until `FEATURE_BUSINESS=true`.

## How it works

- A business account is a normal customer account plus checked details: kind of business, name, ABN, contact name and phone.
  Approval changes no role. Cars stay in the [Garage](GARAGE_API.md) and jobs stay in Care.
- `/business` is the sign-up form, then the result, then the list of cars. "Book a job" opens
  `/care/request/garage?vehicle=<id>` with that car selected (the photo flow, docs/ONE_BOOKING_FLOW.md). An ID the account doesn't own is ignored.
- Staff approve or decline at `/operations/businesses`. Declining needs a reason, which the business sees and can fix.
- An open request shows staff the name of the approved business behind it. Technicians don't see it.
- Prices, payment and technicians are the same as for any customer. While waiting, a business can already add cars and book.

## Turning it on

1. Finish [accounts](ACCOUNTS.md) first, so a business can create its own login. `FEATURE_GARAGE` and `FEATURE_CARE` must be on too.
2. Run `20270103090000_business_accounts.sql`. It only adds: one table, `business_accounts`, and three functions,
   `business_submit_account`, `business_list_accounts` and `business_decide_account`. It replaces nothing.
3. Set `FEATURE_BUSINESS=true` and redeploy. Send in one business, approve it, and book a job for one of its cars.

## API

Both routes need a signed-in account and answer `403 BUSINESS_CLOSED` while the switch is off.

| Route | Who | What |
| --- | --- | --- |
| `GET /api/v1/business/account` | customer | `{ email, business }`; `business` is null before the first submission |
| `POST /api/v1/business/account` | customer | `{ kind, business_name, abn, contact_name, phone }`; `kind` is `dealer`, `fleet` or `other`. Sending again replaces details that aren't approved yet |
| `GET /api/v1/operations/business-accounts` | staff | `{ businesses }`, waiting ones first |
| `POST /api/v1/operations/business-accounts` | staff | `{ id, revision, decision: "approved", details_verified: true }` or `{ id, revision, decision: "declined", note }` |

## Not included

- Special business prices, and paying later by invoice. Both are the owner's choice.
- Several staff logins for one business, or booking several cars in one go.
- Emails to staff about a new business, or to the business about the result.
- Closing or changing an approved business from the staff page.
- More than 500 active cars in one account: the car list and the booking form stop loading above that.

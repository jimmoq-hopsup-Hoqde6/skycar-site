# "Rewards coming soon"

One card on the first page, under the Garage section, where people can leave their email to hear when rewards start.
Marcel asked for it on 31 December 2026, with the line "When we save, you save". Off unless `REWARDS_TEASER=on`.

## Rules

- What the rewards are isn't decided, so the card names no reward, amount or date. The line and the consent sentence are in
  `src/domain/rewards/teaser.mjs`.
- It only asks for an email. The email is kept with the time and the sentence the person agreed to, as proof of consent.
- An email is kept once. The page gives the same answer for a new email and one already on the list.
- At most 10 emails a day from one connection and 500 a day altogether.
- Staff see how many people are waiting on the dashboard, never who.
- It is separate from [referral rewards](REFERRALS.md).

## Switching it on

1. Run `20270207090000_early_access.sql`. It only adds.
2. Set `REWARDS_TEASER=on` and redeploy. The privacy page then mentions the list.

Switching it off hides the card and stops new sign-ups. The list stays.

## Before anyone on the list is emailed

Not built: sending. The Spam Act 2003 needs each email to say it is from Skycar and to have an unsubscribe link that works.
Emails aren't confirmed when people sign up, so an address can be mistyped or somebody else's. Taking someone off the list
is done by staff in the database when they ask.

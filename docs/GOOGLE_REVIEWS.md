# Google reviews of Skycar

Every customer is asked for a Google review of Skycar: on the screen after they rate their technician, and by one email a day
after the job. The rating of the technician stays separate and stays on Skycar.

## Google's rules

From Google's [review policy](https://support.google.com/contributionpolicy/answer/7400114) and its
[tips for businesses](https://support.google.com/business/answer/3474122), read on 1 January 2027. Google can remove reviews or
restrict the profile when they are broken.

- **Ask everyone.** Don't ask only happy customers, and don't discourage bad reviews. So the prompt is the same after one star as
  after five, and no code here may look at the stars.
- **No reward.** No points, credit, discount or gift for a review, for changing one or for removing one. A review must never count
  towards the goals or the rewards bar.
- Don't ask for certain words or a number of stars, and don't press people for a review while the technician is with them.
- Skycar's owner, staff and technicians don't review Skycar.

Happy customers come from fixing problems first: the guarantee, the problem report and the refund. Someone with an open problem is
asked once it is settled, not left out.

## On the screen

"Review Skycar on Google too?" appears as soon as a rating is published, and stays there when they come back. Opening
Google saves them the email. Skycar can't see whether they wrote a review.

## The email

- One for each person, ever, however often they book. A day after the job ended or after they rated, whichever is later.
- It also goes to people who didn't rate, who never signed the job off (three days after the work) and whose job was refunded.
- Sent between 9 am and 6 pm in Adelaide.
- Left out if they opened Google from the screen, or pressed "Don't email me about reviews" in an earlier email.
- Jobs that ended more than a week ago are never asked about, so switching it on doesn't email old customers.

The Spam Act 2003 needs a marketing email to say who it is from and to have an unsubscribe link that works without signing in.
This email has both. The link works even while the emails are switched off.

We keep a hash of the email address, not the address, to remember who was asked and who said no.

## Switching it on

1. Skycar needs its own Google Business Profile. It can't borrow the one of a technician's business.
2. Apply `20270222090000_care_google_review_reminders.sql` before deploying. It only adds.
3. Set `GOOGLE_REVIEW_URL` to the link from "Ask for reviews" in the profile, such as `https://g.page/r/…/review`. Any link that
   isn't Google's counts as blank.
4. The email also needs booking emails on ([NOTIFICATIONS.md](NOTIFICATIONS.md)).

Clear `GOOGLE_REVIEW_URL` to stop both.

# Goal lists

Customers and technicians each have a short list of goals. Every goal unlocks a badge, and the locked ones show what comes next.
Customers open theirs from My Jobs (`/garage/goals`), technicians from their job inbox (`/technician/goals`).

| Customer goal | Badge | Technician goal | Badge |
| --- | --- | --- | --- |
| Add a car to the Garage | Garage Opener | Profile photo approved | Friendly Face |
| First job finished | First Shine | Usual hours set | Open for Work |
| Rate a technician | Honest Voice | First job finished | First Finish |
| Keep a technician | Trusted Hands | First customer rating | First Review |
| A repair and a clean finished | Inside and Out | 10 jobs | Skycar Ten |
| Five jobs finished | Skycar Regular | 50 jobs | Skycar Silver |
| | | 100 jobs | Skycar Black |

## Rules

- The numbers are counted from the real bookings each time (`goals_customer`, `goals_technician`). Nothing is typed in or saved.
  So a badge can lock again, for example after a refund.
- A job counts by the same rule as "jobs done" on a technician's profile: finished, no open problem, not refunded.
  A booking made without an account counts for the customer once it is in their Garage.
- Any rating counts, whatever the stars. No goal asks for good ratings.
- Badges are private. Customers don't see a technician's badges, and technicians don't see a customer's.
- "New badge" is remembered on the device only.

## The surprise gifts for technicians

Marcel's decisions: a technician gets a first gift, sent to their home, at $5,000 turnover and a second at $15,000, measured on
the technician's own turnover without GST and the 15% fee. **The technician doesn't know what it is.** They see a bar with a locked
gift, and are told that it will be sent to their home once it is unlocked. **Turnover is not mentioned to them: it is a gift.** So their
pages, the answers those pages load and the email carry no turnover, dollar amount or target, only how full the bar is.

**It is off** until the lawyer and accountant have answered the questions below. While off, nobody sees it, no address is asked for and
no email goes out. To switch it on: run `20270211090000_technician_packs.sql`, then set `TECHNICIAN_PACK=on`.

- **Turnover** is the technician's own price for each job, with extra work, before the Skycar fee and GST. $5,000 is about $6,325 in
  customer prices, $15,000 about $18,975. Only jobs that were paid for, finished and confirmed count. A part refund takes off the same share. The 10% warranty
  reserve is not taken off.
- **The secret:** this repository is public, and so is the code of every page. So nothing in it says what the reward is: not the pages, the
  staff page, the emails, these docs or a commit message. Marcel knows.
- **The bar** is on the goals page and, in one line, on the job inbox. Once unlocked, "Collect" asks where to send it. The address
  can be changed until it is sent.
- **The message** is an email from the scheduled call, once per gift. It needs `NOTIFICATIONS_EMAIL=on`; the app shows the unlocked
  reward either way.
- **If a technician asks how it is earned:** say it follows from the work they finish with Skycar. Never that it is random or a number of jobs.
- **One after another:** $15,000 is read as the total since the start, not $15,000 more. The bar for the second gift starts empty once the
  first has been posted. What the second gift is hasn't been decided, and nothing after it: the amounts are one list in
  `technician_pack_targets()`. Each gift comes once.
- **For paying members only:** `technician_pack_members_from()` says from which gift on a technician must be past the trial and paying for
  the membership (D-044). It is empty now, so both gifts are for everyone. Others don't see such a gift. Once they start paying, turnover
  from before counts. An unlocked one stays theirs if they stop. It needs `20270210090000` to be in first.
- **Earlier jobs and refunds:** jobs finished before it was switched on count too. Once the email is due or an address is given, a later
  refund doesn't take the gift back.
- **Staff:** "Gifts to post" on `/operations/technicians` lists who has earned one and where it goes. "Mark as sent" is refused
  if the address changed in the meantime. Nothing orders or posts the pack: staff do that by hand.
- **The address** is seen by that technician and staff only, is used for the parcel only and is deleted when the pack is marked as sent.

Questions before switching it on:

- Lawyer: must technicians be told what the reward is, its value, or that it follows from their turnover? Does a gift tied to turnover affect technicians being independent contractors? Which conditions must be shown with it
  (one each, how turnover is counted, while stocks last, how it can end)?
- Accountant: is the pack income for the technician, does fringe benefits tax or GST apply, and how is its cost recorded?

## The surprise reward for customers

Marcel's decisions: customers get the same kind of bar. It grows with every dollar they spend and unlocks at $2,000 in total. From about
$1,500 it says "You're close to unlocking a reward". **The amount and what it is are never mentioned to customers.** It should feel premium.

**It is off** until the reward exists and the questions below are answered. To switch it on: run `20270211100000_customer_rewards.sql`,
then set `CUSTOMER_REWARD=on`. The technicians' gifts have their own switch.

**The bar lives in the Garage, and setting up the Garage opens it** (Marcel's decision). Without a Garage customers see an invitation instead,
and neither the page nor its data says how far the bar is.

**A dot every 250 points** (Marcel's decision), eight in all, so customers can count: one friend is one dot. The bar says how many dots are left,
never 2,000 or an amount of money. A newly reached dot lights up once on each device. The technicians' bar has no dots.

**A second surprise for five friends** (Marcel's decision): once five friends a customer referred have each finished a first job, they get a
gift, on top of the points and separate from the bar. They see five places to tick off, not what it is. It belongs to the same switch.

**Points shown with the payment** (Marcel's wish): next to the Pay button the booking says how many points the job gives, and again once it is
paid and once it is finished. It is a point for each whole dollar paid by card, as on the bar, and always says that they only count once the job
is finished. Without a Garage it says that setting one up collects them. Nothing is shown while `CUSTOMER_REWARD` is off, for a gift voucher
that covers it all, after a refund, or once the reward has been collected. When someone else pays, the points still go to whoever booked.

**Bonus points** (Marcel's decision): 50 for an extra car in the Garage and 250 for a referred friend. A dollar spent is one point, so the
reward takes 2,000 points. Customers see what each bonus gives and how many dots are left. Nothing depends on chance.

These are defaults Marcel can change:

- **Extra car:** the first car sets up the Garage, the next two give 50 points each. Each needs a number plate, and a plate counts once,
  also when the car is removed and added again. The numbers are in `customer_bonus()`.
- **Referred friend:** the friend's first job counts at any price, also a small cleaning (Marcel's decision). They must be new to Skycar, enter the
  customer's code before they pay, and confirm the finished work. The points go again if that job is refunded. Nobody gets money off for a
  referral any more (Marcel's decision, `REFERRALS.md`): that is `20270212090000`, a separate change. Until it is released, codes are refused
  under $200, the old discounts still apply and inviting is switched by `REFERRALS`. After it, inviting is on and off with `CUSTOMER_REWARD`.
- **Five friends:** counted exactly as for the points, so a refunded job takes a tick away. Once per customer for now. Once an address is given
  it stays theirs. The number is in `customer_reward_friends()`.
- **Spent** is what the customer paid by card, GST included, for finished and confirmed jobs, with extra work, less what was refunded.
  Credit and vouchers don't count. Bookings made without an account count once they are in the customer's Garage. Earlier jobs count too.
- **The reward on the bar comes once per customer.** Once an address is given, a later refund doesn't take it back. Before that, it does.
- **Set up** means at least one car that isn't archived. What was spent before that counts. Once an address is given, the bar stays open without a car.
- **In the app only:** in the Garage, with one line on My Jobs and the goals page that leads there. No email or text goes out, because that could count as advertising (Spam Act).
- **Address and staff:** as for technicians, under "Customer rewards to post" on `/operations/technicians`. Customers appear there only once
  they have given an address. The address is deleted when the reward is marked as sent.
- **If a customer asks how it is earned:** say it follows from the finished jobs they paid for and the bonus points. Never that it is random.
- **The same secret rule:** nothing in this repository says what the reward is.

Questions before switching it on:

- Lawyer: may a reward tied to spending be shown without saying the amount or what it is? Which conditions must be shown with it? Are the
  bonus points for an extra car and a referred friend fine as they are (no chance involved), and what must be said about them? And the gift for five friends,
  without saying what it is?
- Accountant: how are both rewards and their postage recorded, and can GST on them be claimed?

## The look

Both bars share one black and silver panel (`reward.tsx`). The first time an unlocked reward is opened on a device, the lock lifts off
and light passes over the metal once, in under two seconds. With reduced motion there is no movement.

## Other rewards worth money

None are decided, so none are shown. The goals, badges and numbers are in `src/domain/goals/goals.mjs`; a reward would be one more
field there. Money off a booking must use the existing credit (`CREDITS.md`), never a second system. Before paying anything out:

1. Decide the reward and its amount, and tell people only then.
2. Count only jobs the customer has confirmed, and save that a reward was given, so it is given once and a later refund is handled.
3. Ask the lawyer and accountant about contractor status, GST and tax.

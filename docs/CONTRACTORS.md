# Premium Skycar contractors (D-033)

A second way to apply at `/technician/apply`, for a sole trader with their own ABN and no business name. Hidden until
`FEATURE_CONTRACTORS=true`; it also needs `FEATURE_ACCOUNTS=true`.

## How it works

- The applicant first chooses "I have a business" or "Become a premium Skycar contractor". The second hides the business name.
- Customers see their first name and last initial ("Sam E."). It is saved as `business_name`, so quotes, profiles, reviews and
  emails need no change. `applicant_kind` on `care_technician_applications` says which way they applied.
- After booking and paying, the customer's [ID card](TECHNICIAN_PHOTOS.md) shows their full name and no business name.
- Everything else is the same: photo, ABN, public liability insurance, staff approval, job sending, prices, payouts.
- Staff see the full name and confirm that the ABN is active in the person's own name.
- It is not the paid technician membership, which is the same for everyone ([MEMBERSHIP.md](MEMBERSHIP.md)). Don't show "premium" to customers: they
  could take it for a quality rating or for that membership.
- Turning the setting off closes new contractor applications. People already approved keep working.

## Turning it on

1. A lawyer has answered the questions below, and the page's wording and the technician contract match the answers.
2. Run `20270129090000_care_contractor_applications.sql`.
3. Set `FEATURE_CONTRACTORS=true` and redeploy.

## Questions for the lawyer

Someone who gets all their work through Skycar can look like an employee, whatever the contract calls them.

1. Judged on how the work really happens ([Fair Work's test](https://fairwork.gov.au/find-help-for/independent-contractors/whole-of-relationship-test)),
   are they contractors? What in the app should change to keep it that way: the 2-year warranty, the 10% reserve, customer payments
   held by Skycar, required photos, the ID card?
2. Can they send someone else to do a job? The app has no way to do that today, and Fair Work's test asks about it.
3. Is Skycar a digital labour platform, and could they be
   ["employee-like" workers](https://www.fairwork.gov.au/find-help-for/regulated-workers/employee-like-workers) with minimum standards
   and protection from unfair removal?
4. Is "premium Skycar contractor" safe as a name? Could it suggest a job, a quality rating or guaranteed work?
5. ASIC says a sole trader without a registered business name must use
   [their first name and surname and nothing else](https://asic.gov.au/for-business/registering-a-business-name/). Is "Sam E." fine on
   quotes if the full name shows after booking?
6. Do they need a different contract from technicians with a business, and must they accept it in the app before approval?
7. Which insurance must they hold besides public liability, and does South Australian work injury cover apply to them?
8. For every technician, with a business or without: the owner's rule is that payments for Skycar jobs outside Skycar aren't
   accepted, that an undeclared one gets the account paused or blocked, and that Skycar handles no warranty for that work (D-058).
   - May the contract say so, and is it a fair term? What notice, proof and chance to answer must come before a pause or a block?
   - What happens to booked jobs and money Skycar already holds for a blocked technician?
   - What does Skycar still owe the customer, who may not have known the rule? They keep their Australian Consumer Law rights, so
     must customers be told too, and may the technician be made to cover the cost?
   - Does it make technicians look more like employees? It is limited to jobs that came through Skycar for that reason.
9. For every technician too: the rule against inappropriate behaviour, and pausing or removing an account for it (D-064,
   [TECHNICIAN_RULES.md](TECHNICIAN_RULES.md)).
   - Is the rule clear and complete, and may Skycar pause an account straight away while it looks into a report?
   - What must the technician be told, how long do they get to answer, and can they ask for a second look before they are removed?
   - What does Skycar have to do for the customer, and when must it go to the police or another authority?
   - How long may Skycar keep a report, and who may see it?
   - Is ticking a box enough, with the version, date and exact words saved, or must each technician sign the contract? May Skycar
     stop sending jobs to existing technicians who don't agree?

## Questions for the accountant

1. Does Skycar owe them super? The ATO says an ABN doesn't rule it out when a contract is
   [mainly for the person's own labour](https://www.ato.gov.au/businesses-and-organisations/super-for-employers/work-out-if-you-have-to-pay-super/super-for-independent-contractors).
2. Do their payouts count for [South Australian payroll tax](https://revenuesa.sa.gov.au/payrolltax/contractors)?
3. Which records or yearly reports about contractor payments does Skycar need?

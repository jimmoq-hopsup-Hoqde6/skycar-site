# Technician photos and the Skycar ID card

Every technician needs a clear photo of themselves, checked by Skycar staff, before Skycar sends them jobs. Customers don't
see it while they compare quotes, so nobody is judged by their looks. After booking and paying, they see it on the technician's
Skycar ID card.

## The photo

- **Applying:** the photo is part of the application form. It can't be sent or approved without one.
- **Already a technician:** "Your photo" on the job inbox. A new photo waits for staff; the approved one stays in use until then.
- **Staff** check both at `/operations/technicians`. They ask to see photo ID (in person or on a video call), compare it with the
  photo and tick the box. **No copy or detail of the ID is saved.** Declining needs a reason, which the technician sees.
- Without an approved photo a technician gets no new jobs, cleaning bookings or staff invitations. Jobs they have carry on.
- Technicians who existed before the database script are let off (`care_experts.photo_required = false`). Set it to `true` for one
  to apply the rule to them. Everyone added later needs a photo.
- Photos are cut square and redrawn on the phone, which drops hidden details such as location. The files are private, and a
  replaced or declined one is deleted. At most 10 uploads a day.

## The ID card

Shown on the booking once it is confirmed **and paid**, until it is cancelled or refunded. The database decides this
(`care_booked_technician_card`), so the photo isn't in the page's data any earlier.

| On the card | From |
| --- | --- |
| Photo, name, business name, ABN, insurance company | the approved application |
| Skycar registration | the start of the technician's Skycar id; it never changes |
| Insurance "Current until" | the date staff approved; "Not current" after it |
| Rating and finished jobs | as on their profile |

**"Verified technician"** and "Verified Skycar ID card" show only with an approved application, an approved photo and current
insurance. They go by themselves when the insurance runs out. A technician added by staff without an application has a plain "Skycar ID
card" without an ABN. Phone number, address, policy number and the certificate are never shown.

## Running it

Applied by `20270127090000_care_technician_photos.sql`; run it before deploying. There is no setting. It renames the old
`care_expert_can_be_asked` to `care_expert_fits_job` and puts the photo check in front. To add another rule about who is sent a
job, replace `care_expert_fits_job`. The membership rule ([MEMBERSHIP.md](MEMBERSHIP.md)) sits next to the photo check.

## Not included

- Emails about a photo being approved or declined.
- The amount of insurance cover. The application doesn't ask for it.

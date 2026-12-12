# Connected staging checkpoint — 3 December 2026

Application source: `6ef33e42197f24f438e4fcdfbb0fc3dff489c4a8`.
Vercel deployment: `dpl_7zUrCfLN4CL2Mm47aQk4a4SiYF5e` (READY).
Application origin: `https://project-53rlj.vercel.app`.

## Final result — connected happy path passed

On 3 December 2026, the real protected hosted staging UI completed customer vehicle/request creation, private damage photo, operations expert/technician link and invitation, technician availability/proposal, customer quote selection, operations appointment confirmation, technician work start, private completion photo, technician completion, customer completion review and Garage history viewing. No mocked HTTP responses were used for this hosted journey. Authentication was performed through normal sign-in with owner-entered credentials; application role, ownership, appointment-time and evidence gates remained enforced.

Final database state: `completed`, customer review `confirmed`, exactly one each of booking request, booking confirmation, work start, work completion and customer completion confirmation, and exactly one vehicle-history record for the journey. Two quote-issued events are expected due to expiry/reissue. Customer completion photo loaded at 800×500; `Completed work confirmed` persisted after navigation/reload. Garage displayed one Care service completed item alongside the separate Added to Garage item.

This is one synthetic hosted staging happy-path acceptance, not exhaustive regression coverage, physical-phone acceptance, payment integration, public-production readiness or nine-agent activation. Payments, payouts and external notifications remain disconnected. No real dispatch or physical repair occurred. Historical checkpoints below describe intermediate states and are superseded by this final result where noted.

## Verified hosted evidence

- Corrected the isolated staging project's main Vercel target: staging environment, exact HTTPS origin, Garage/Care enabled, Benefits/Sell disabled, and the existing staging Supabase public configuration. Preview server-secret isolation was preserved.
- Owner saved the server credential as a non-revealable Secret on this staging project's main target. Its value was not read, logged or committed.
- Redeployed the already-reviewed source. Live health reports HTTP 200 and `environment: staging`, replacing the prior demo runtime.
- A browser submitted one explicitly synthetic, non-billable guest repair request for Adelaide 5000 through the real coverage and request endpoints, without mocked responses. The browser displayed Request received and then the persisted request's under-review tracking page.
- A narrowly scoped database check confirmed exactly one matching synthetic request.
- An independent HTTP request without that browser's guest cookie received 404 NOT_FOUND, private/no-store and Vary: Cookie, rather than the request contents.
- Storage bucket private-media is private. The migration inventory contains 27 entries. Names/count alone do not certify definition equality or hosted end-to-end acceptance.

## Still unverified

Customer account/Garage booking, damage-photo upload, operations quote/appointment confirmation, assigned technician start/completion and photos, customer completion review, and exactly-once Garage history remain unverified on this deployment. This checkpoint is not full journey acceptance, physical-phone acceptance, a production release, or nine-agent activation.

## Concrete remaining setup

Staging role counts show customer accounts only; there are no expert records or technician account links. No accounts using the checked reserved synthetic domains are present. Do not repurpose unidentified accounts or grant them roles.

Provision dedicated disposable customer, operations and technician identities through supported Supabase Auth administration, with credentials handled only through secure entry. Bind the synthetic technician through the reviewed operations command, configure test availability, then exercise the real UI/API sequence and negative account/role cases. Record fixture provenance and cleanup scope before creating identities, links or records; preserve private credentials and avoid real dispatch, contact or payment.

No existing account roles, database permissions or authentication credentials were changed in this checkpoint. No production data was inspected or modified. The synthetic request remains available in its original browser for evidence.

## Subsequent authenticated journey evidence

The following supersedes the earlier setup and unverified status where explicitly stated. It does not constitute completed journey acceptance.

- Owner created dedicated customer and technician Auth fixtures through Supabase administration. Customer ID `fcffa8d7-3b44-435c-9e96-b8b0ab44a8cd` retains only customer role; technician ID `32c64c37-aa4e-497b-b3ef-f8c35b1916a4` has only technician role. Passwords were entered by the owner, never read or stored in this repository.
- With explicit recipient-specific owner approval, replacement operations fixture `85231aad-871a-452a-b890-b00ec99f78e9` received staging admin role and its default customer role was removed. Superseded fixture `c8086ee3-1223-425b-8a56-50ffd7338181` lost admin role. No database-role grants or production access changes were made.
- Real customer browser session created vehicle `3eea5678-c0fd-4d6d-9cd6-6c5a9514a699` and Garage-linked repair request `0f31511b-ed61-48ec-a95c-ff26b50aff92`, with explicitly fictional service/contact data. A generated synthetic vehicle PNG was uploaded through the real file chooser, persisted, and rendered privately in customer, operations and invited technician views.
- Operations UI created synthetic expert `5be93fd1-d615-436a-b343-0e29c858959a`, bound the dedicated technician and invited that technician to this request. The synthetic insurance date is a fixture, not a verification of actual insurance.
- Technician signed in, saw only the invited fixture in its inbox, opened its private photo, and saved Thursday 09:00–17:00 Adelaide weekly availability (revision 2). A dated exception attempted through automated form filling did not persist; it is not counted as verified dated-exception behavior.
- Technician UI issued a synthetic AUD 1 proposal. It expired during manual sign-in troubleshooting; customer UI correctly displayed no selectable current quotes. Operations UI then reissued a proposal for 3 December 2026 16:15–16:45 Australia/Adelaide, expiring 16:14.
- Customer UI selected the renewed proposal with a fictional street address. Status became `booking_requested`, with an explicit confirmation-required message and no payment.
- Operations UI confirmed availability and appointment at approximately 15:55 Adelaide. The UI displayed `Your appointment is confirmed` and the correct 16:15–16:45 window. Work start, completion upload, customer completion review, and exactly-once Garage history remain unverified.
- A direct SQL attempt to call the operations command as the connector database role returned `FORBIDDEN` because the reviewed function requires the application service role. No quote was created by that attempt, no role impersonation was attempted, and renewal/confirmation used the authenticated application UI.
- The sign-in return validator rejects `/operations/care` as a `next` destination. Plain sign-in followed by normal navigation succeeds. No validator bypass was introduced.

Fixture cleanup scope: only the identities, vehicle, request, expert/link, uploaded media and commands recorded above and the earlier synthetic guest request. Preserve acceptance evidence before cleanup. No real customer dispatch, physical repair, notification, charge or payout was performed. The full journey remains in progress.

### Confirmed technician access before appointment

At approximately 16:03 Adelaide, the dedicated technician session displayed the selected confirmed appointment, private request photo, and the synthetic customer contact/street address. Work-start control was withheld with the message to refresh at the appointment time (16:15 Adelaide). Operations UI denied this technician with an authorised-operations-account-required message. Opening the unrelated synthetic guest request as a technician returned Job unavailable without request contents. Returning to the assigned request restored authorised access.

A scoped database read independently confirmed `scheduled`, exactly one `booking_confirmed` event, zero `work_started` events and zero vehicle-history entries for this journey. A separate original synthetic completion PNG is prepared for upload, but has not been uploaded. Leave the technician signed in for the next step; do not claim work started/completed or customer acceptance before observing those outcomes.

### Technician completion verified after appointment start

After 16:15 Adelaide, refresh exposed the start checkbox and Start work button. The dedicated technician submitted Start work, and the hosted UI reported work started and in-progress status. Complete work remained disabled until evidence was saved. The technician uploaded the separate original synthetic completion PNG using the real file chooser and saved it privately. The UI rendered Completion photo 1 and enabled the completion confirmation. Submitting Complete work produced `Your service is complete` and the recorded-completion message.

A subsequent scoped database read confirmed `completed`, exactly one each of `booking_requested`, `booking_confirmed`, `work_started` and `work_completed`, plus exactly one Garage vehicle-history entry for this journey. Two quote-issued events are expected because the initial test quote expired and was reissued. Customer completion-photo viewing/confirmation and Garage UI history remain to be checked; do not claim final customer acceptance yet.

The operations sign-in return-link defect encountered during this test is addressed separately in PR #138 (`01670eada1bf3c7817ed3f2ace6d671dc3cc8f21`). Its 30 focused auth tests and all five CI workflow families passed. Review was requested from Moogly88; it is unmerged and not deployed. The hosted journey above still runs application source `6ef33e4`.

### Customer completion and final persistence

The owner signed into the dedicated customer account for final verification. The real customer journey displayed service complete, the private completed-work image successfully loaded at 800×500, and completion review controls. The test confirmation was submitted and the UI displayed Completed work confirmed with an explicit no-payment-action message. Navigating away and back retained that confirmation. Customer Garage history showed one Care service completed entry at 16:16:12 Adelaide, separate from Added to Garage.

The final scoped database read confirmed `state=completed`, `completion_review_state=confirmed`, exactly one each of `booking_requested`, `booking_confirmed`, `work_started`, `work_completed` and `completion_confirmed`, and exactly one linked vehicle-history entry. The open customer completion page is retained for review. Fixture cleanup has not been performed, to preserve reviewable evidence.

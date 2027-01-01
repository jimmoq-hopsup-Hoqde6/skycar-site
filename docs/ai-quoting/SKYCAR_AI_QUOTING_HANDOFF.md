# Skycar AI quoting assistant — development handoff

Owner: Marcel · 17 December 2026 · Delivery issue [#172](https://github.com/jimmoq-hopsup-Hoqde6/skycar-site/issues/172)

## Start here

Download and open [the interactive damage estimator](skycar-repair-analysis.html) in a browser. It runs locally. See [the original quote and booking screen designs](booking-design.html) for the customer journey. The prototype demonstrates interactions with sample analysis and prices. The trained pricing pilot runs separately and has not been deployed.

## What the assistant must learn

Price the work required by the individual damage. A scratched bumper corner can be an A$420 job in Marcel’s example. The required prep, paint coverage, deformation, extra panels and colour blending can change the scope and price. A neighbouring panel can require blending even when it has no damage itself. Preserve the reason for including it. A whole-job total is a label for that scope; it does not establish a per-panel tariff or the surcharge for a particular operation.

Start with an existing vision model to propose the damaged parts and visible damage. Let the technician correct the proposed scope. Use the confirmed scope, comparable historical jobs and Skycar’s pricing rules to estimate the work. Show operations the estimate alongside the photos. Compare against technician quotes internally before showing customers an estimated range. The technician confirms the final quote. Use the existing customer pricing and checkout rules for the booking total.

## Interaction the team should preserve

1. Customers rotate or zoom the vehicle, choose the side from the driver’s perspective, then select the damaged area. They can use the diagram or the part selector.
2. A door and its mirror, handle or applicable flare can be selected together. Each selected part highlights blue. Tapping a selected part again deselects just that part. Related add-ons stay grouped with the door or quarter panel they belong to. One photo can show the parent panel and its add-ons.
3. Accept camera or existing photos, allow another mark on the same panel and allow the customer to review their selections. Ask for a better angle or technician review if the scope is uncertain.
4. Keep additional detected damage optional. Show what was noticed and ask the customer whether to include it before it affects the estimate. Show the scope of each offered repair option and its likely finish.
5. The booking card shows the customer's damage photo, the work included, the upfront total and what happens if the scope changes. The design flow is **Choose a time → Review booking → Confirm booking**. A technician or customer must be able to distinguish the preliminary estimate from the confirmed booking price. Times and prices in the mockups are illustrative.

## Evidence and private data

The historical review covered 3,554 matching Gmail messages in 1,264 conversations. It extracted 488 sent estimates across 476 conversations. Some conversations contain more than one version. Customer enquiries, suggested drafts and follow-up messages do not establish a quoted price. A sent quote does not establish a final charge or payment.

391 estimate rows link to an enquiry listing numbered photos. Some links were time-limited. The photo contents and availability have not been verified across the archive. Two matched estimate conversations have a customer reply confirming the repair. The final amounts paid remain unverified.

Privately held project files in Marcel’s **Skycar — AI Development HQ** folder:

- **Skycar-Repair-Quote-History.html** contains the estimate review, source links and a structured JSON export with pseudonymous case and estimate IDs.
- **Skycar-Scope-Pricing-Pilot.json** contains the fitted weights, feature encoding, tax groups, evaluation and inference instructions.

Authorised team members can obtain access to these files from Marcel. Keep customer correspondence, source links, photos and individual job records in access-controlled storage. Keep project decisions, field definitions and aggregate results in GitHub. Import the private export by stable ID so repeating an import does not create another example.

## Offline pilot already completed

Target: the historical **sent estimate in AUD as written**. Inputs: counts of repair-scope lines, panels, operations and panel-operation pairs. Fit ridge regression on the log amount (alpha 4), separately for estimates labelled plus GST and those whose total line leaves tax unspecified. Do not infer the tax treatment of an unspecified amount. Exponentiate the prediction for an amount in AUD.

| Measure | Result |
| --- | ---: |
| Earlier estimates used to fit the model | 368 |
| Later estimates held out, dated 1 October–14 December 2026 | 95 |
| Held-out predictions within A$100 of the sent quote | 48 of 95 |
| Median absolute error | A$98.32 |
| Mean absolute error | A$175.38 |
| Median absolute error from predicting the training-group median | A$200.00 |

24 estimates flagged for revision review were excluded. One additional estimate lacked sufficient examples in its tax group. Each Gmail conversation was confined to one split. The same real-world job could still appear in separate threads. Of 95 held-out cases, only three explicitly said plus GST. The benchmark evaluates pricing from a human-written scope. It does not measure visual recognition, prediction intervals, final invoices or customer readiness.

## Next development milestone

- Trace the largest pricing misses back to their source. Check missing repair steps, revisions, panels, blending and tax wording before adjusting the model.
- For every job with usable evidence, link the customer’s original description, verified photos, vehicle and side, selected parts/add-ons, damage details, repair method, technician reasoning, offered quote and revisions. Record work actually performed, changed scope, final invoice and payment only when evidence supports them. Include older, phone and future jobs when records become available. Preserve unknown fields.
- Build a private, technician-reviewed photo set. Record photo roles such as overview, close-up, before or after. Keep quoted-price training separate from actual-charge evaluation. Avoid exposing source credentials, signed URLs or customer identifiers to the client.
- Split by real job before any fitting or tuning. Keep all photos, alternatives and revisions together. Reserve fresh jobs for the next final evaluation once the existing holdout has been used for error analysis.
- Test photo-to-scope agreement and price error separately. Also test whether a proposed price range contains the technician’s quote, how wide that range is, and how often the system asks for review. Agree on release criteria with Marcel using representative jobs before enabling any customer-facing estimate.
- Acceptance for the prototype integration: independent part toggles, an optional additional repair that only affects the price after acceptance, a visible internal estimate with traceable scope, and technician confirmation before a final quote.

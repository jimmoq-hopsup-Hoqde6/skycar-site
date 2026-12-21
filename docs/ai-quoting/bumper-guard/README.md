# Skycar bumper and guard example

Open [index.html](index.html) locally in a browser after checking out this folder. Run `node check.cjs` from the folder to verify all nine option and technician combinations. An optional existing output directory writes three sample PDFs, for example `node check.cjs /tmp`.

This is a runnable reference for the customer quote flow in #205 and the pricing work in #172. It uses the same case pricing, quote UI, booking calculations and PDF generator as the December 2026 Skycar investor demo. The public host is smaller and uses separate browser storage. It contains no customer uploads, model weights, credentials or live payment calls.

## Decision to preserve

One front-right impact can involve two adjacent panels with different repair needs. The front bumper has significant scuffing. The guard has a small scratch along the lower edge at the panel join. Offer the bumper repair first. An extra panel requires a deliberate customer choice. Leave the customer's total unchanged until they opt in.

| Customer choice | Bumper repair and paint | Guard | Combined discount | Booking total |
| --- | ---: | ---: | ---: | ---: |
| Bumper only, guard left as is | A$450 | — | — | **A$450** |
| Bumper plus brush touch | A$450 | A$50 | — | **A$500** |
| Bumper plus guard repaint | A$450 | A$350 | −A$50 | **A$750** |

The guard repaint includes preparation, masking and paint without additional body repair. Separate bookings would be A$800. The A$50 discount applies once when both panels are painted together. The A$250 comparison is A$750 less A$500. It explains the change in scope and must never be deducted again. Keep these amounts scoped to this example. Other demo estimates remain independent.

**Historical exception.** The technician noticed the extra scratch after work began and touched it up as a courtesy. The original A$450 job included a waived guard touch-up. The A$450 bumper-only quote above excludes the guard. Store an explicit waiver for historical data so the quoting service never learns that the usual brush-touch price is zero. Neither the future A$500 combination nor the hypothetical A$750 repaint is a second paid job.

## Photo sequence

All four views belong to one case. Captions work without image files. For authorised local testing, put private WebP copies beside index.html under the names below. Keep them out of public version control.

| Local file | Stage | What the customer should see |
| --- | --- | --- |
| repair-damage.webp | Original damage | Bumper scuffs and the small neighbouring guard mark |
| repair-guard-before.webp | Bumper repaired, guard untreated | Scratch on the guard edge above the join |
| repair-finish-wide.webp | After brush touch | Reduced visibility at normal viewing distance |
| repair-finish-detail.webp | After brush touch | The edge can still show a mark up close |

The close-up pair explains the brush touch. The wide view gives context. These photos do not depict a whole guard repaint. Keep real examples separate from the customer's own uploaded evidence. Use only initial damage views for an initial image estimate. Keep intermediate and final photos for quality review and approved customer education. Do not count the four photos as four repairs or infer pricing from the repair outcome.

## Implementation and acceptance tests

- [repair-pricing.js](repair-pricing.js) calculates amounts in integer AUD cents and rejects unknown choices. [repair-case.js](repair-case.js) renders the options, examples and total, then creates a fixed-price ticket. The adapter converts cents to whole dollars only at the existing demo boundary.
- Select each option and switch back. Check the summary, three simulated offers, chosen technician, timing, confirmation, My Garage and PDF all preserve the agreed scope and total. Test all three scheduling modes. The customer should see the discount separately from the price comparison.
- In production, use the server as the authority for pricing. Keep quote revision, panel, operation, subtotal, discount reason, waiver and amount due. Recalculate after scope changes and require customer acceptance before additional work. Reconcile against the existing customer fee and tax rules before charging.
- The demo simulates offers, confirmation, holds and completion. Keep production payment release subject to both confirmations and no open issue. The demo issue dialog has no persistent dispute record. Never use it as payment enforcement. Route uncertain damage to a technician before showing a firm price.
- The next integration belongs in the reviewed Skycar quote flow. Keep this fixture independent of live pricing, machine learning and payment credentials. Verify on physical iOS and Android devices before rollout.

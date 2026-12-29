# AI quoting service contract

Issues: #205 (customer quote screen), #203 (AI estimate for customers and technicians), #204 (learning from real jobs). Parent: #172.

The AI quoting service is a **separate service**. It is not part of the Skycar app and does not need
access to the app's code, database or customers. The app talks to it in exactly one place:

```
Customer's phone ──► Skycar app  POST /api/v1/quoting/estimates ──► AI quoting service  POST {QUOTING_SERVICE_URL}/v1/estimates
                    (checks input, keeps the key secret)            (prices the selected damage)
```

The browser never calls the service directly. The app holds the service address and key on the server
(`QUOTING_SERVICE_URL`, `QUOTING_SERVICE_KEY`), checks the customer's input before sending it, and checks
the service's answer before a customer sees it. Anyone can improve the pricing model behind the service
without changing the app, as long as this contract stays the same.

## Request: app → service

`POST {QUOTING_SERVICE_URL}/v1/estimates`, `Content-Type: application/json`,
`Authorization: Bearer {QUOTING_SERVICE_KEY}` (when a key is set).

```json
{
  "areas": [
    { "panel": "left-front-door", "parts": ["left-front-door", "left-mirror"], "damage": "scratch", "photos": 2 },
    { "panel": "rear-whole", "parts": ["rear-whole"], "damage": "unsure", "photos": 1 }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `panel` | Parent panel key from `src/domain/quoting/panels.ts` (left/right are from the driver's seat). |
| `parts` | Parts selected under that panel, e.g. a door with its mirror cap or handle. Always includes at least one. |
| `damage` | `scratch`, `dent` or `unsure`. |
| `photos` | How many photos the customer took of this area (1–3). |
| `seen` | Optional. The marks the photo check was sure of on this panel: up to 15 of `{ "kind", "size", "paint" }`, with the values listed under "Photo check". The service prices the area from them. Left out when there are none. |

1–12 areas. The same panel can appear twice when the customer marks two separate marks on it.

**Not sent with an estimate:** photos, customer name, phone, email, address, number plate or vehicle.

## Response: service → app

`200 OK`:

```json
{
  "status": "estimated",
  "currency": "AUD",
  "low_cents": 90000,
  "high_cents": 125000,
  "pricing_version": "ridge-2026-12-a",
  "estimate_id": "est_7Q2…",
  "lines": [
    { "panel": "left-front-door", "label": "Left front door · Door + Mirror cap", "low_cents": 60000, "high_cents": 75000, "note": null },
    { "panel": "rear-whole", "label": "Rear bumper · full width", "low_cents": 30000, "high_cents": 50000, "note": "Extra panel on the same job" }
  ]
}
```

| Field | Rules |
| --- | --- |
| `status` | `estimated`, or `needs_review` when any part can't be priced confidently. |
| `low_cents` / `high_cents` | Whole cents, low ≤ high, as the **technician's price before GST**. Both `null` only when `needs_review` and nothing is priced. |
| `lines[]` | One or more lines per area. `panel` must be one the app sent. A line priced `null` shows as "Technician to price". |
| `pricing_version` | Required. Saved with every job so results can be compared across model versions (#204). |
| `estimate_id` | Optional. The service's own reference, saved with the job. |

Any other status code, a timeout (10 s) or an answer that breaks these rules is treated as "no estimate":
the app tells the customer a technician will price the job, and the customer can still send it out.

## Prices: the service quotes like a technician, customers see the all-in price

The service returns every figure as a technician would quote it: **before GST and without Skycar's fee**.
Its training data (past quotes) is in that form, and keeping it that way means a change to Skycar's fee
never means retraining the model.

Before a customer sees anything, the app adds Skycar's 15% service fee and then GST on the whole, with
the same maths as the booking card (`careJobPrice` in `src/domain/care/pricing.mjs`, decision D-011). The
app's own answer marks this with `"basis": "customer_total"`, and the screen says "All fees and GST
included". Example: a door the service prices at A$600–700 shows the customer A$759–886.

## Always preliminary

The app labels every figure as a **preliminary estimate**. Technicians confirm it or send their own price
with a reason, and a technician always confirms the final price.

## Photo check: ringing the damage

Off unless the app has `QUOTING_PHOTO_SCAN=on`. When it is on, each photo a customer adds on the quote screen is checked
straight away and the damage is ringed on it. The customer can carry on. The estimate waits up to 20 seconds for checks still running.

**The customer chooses the panel first.** They tap it on the car, then photograph it. The whole-panel photo goes as
`panel=auto&chosen=…`: the service is asked for `auto` and says in `detected_panel` which panel it sees, or null when unsure.
The chosen panel is the one used. Only when the photo clearly shows another panel does the screen ask the customer, and no price
is shown until they answer (`photoDisagrees` in `src/domain/quoting/panels.ts`). The close-up is always checked as the chosen panel.

**One clear photo of a panel is enough.** The app asks for a second only when the first can't be used, and says which view helps:
a step back when the service sees damage but answers `detected_panel: null`, a close-up when the damage is missing, too far away or
only "might be" there, or the same photo again when it is blurry, dark or shows something else (`photoRequest` in
`src/domain/quoting/photo-scan.ts`). The customer can always carry on with what they have, and a failed check never asks. All
photos of a panel stay with one repair, so extra photos never add a line to the price.

**The customer can say they aren't sure of the panel**, on the car or when the photo looks like another panel. The repair is then
stored as `not-sure` ("Panel to be confirmed"). Its photos are checked with `panel=auto` only; when the service recognises the panel
the customer is asked, and a yes makes it a normal repair with a price. Otherwise no estimate is requested for any repair on that
job, because a price for only the other panels would be too low: a technician prices it all from the photos. `not-sure` is never
sent to the service.

**No guessed price on an unclear panel.** When the checks worked but no photo shows the chosen panel (`detected_panel: null`, or
refused as the wrong subject) and the customer carries on, the area goes with `"unclear": true` (`panelUnclear` in the same file).
The app then leaves that panel out of the request to the service and answers "A technician will price it"; the other panels are priced
as usual. A check that failed or timed out says nothing about the panel and changes nothing.

**The damage in the photo sets the estimate.** The check comes back with a second sealed value (`damage`) that holds the panel and
the sure marks' kind, size and paint. The browser sends it back as `checks` with that area, for the estimate and again with the
request, so the technician's range matches the customer's. Only the app's server can open it, and it then passes the marks on as
`seen`. A value that was changed or belongs to another panel is ignored, and the area is priced from what the customer selected.

```
Customer's phone ──► Skycar app  POST /api/v1/quoting/photo-scans?panel=…  ──► service  POST {QUOTING_SERVICE_URL}/v1/photos/scan
 (shrinks the photo,       (one JPEG, up to 1 MB)                                  { "panel": "left-guard", "image": "<base64 JPEG>" }
  drops hidden details)
```

```json
{
  "status": "found",
  "retake_reason": null,
  "marks": [{
    "ring": { "cx": 0.42, "cy": 0.55, "rx": 0.12, "ry": 0.08 },
    "kind": "scratch", "size": "5_to_15cm", "paint": "surface_only", "place": "flat", "sure": true,
    "similar": { "jobs": 4, "low_cents": 38000, "high_cents": 50000 }
  }],
  "scan_version": "scan-2026-12-a", "library_version": "…", "scan_id": "scan_…"
}
```

| Field | Rules |
| --- | --- |
| `status` | `found` (1–5 marks), `none_found`, or `retake` with a `retake_reason`: `too_blurry`, `too_dark`, `too_far` or `wrong_subject`. |
| `ring` | An oval, as shares of the upright photo: `cx` and `rx` of its width, `cy` and `ry` of its height. |
| `sure` | `false` draws a dashed ring and says "might be". |
| `similar` | Past jobs with similar damage. Prices are the technician's price before GST. The app shows customers only how many jobs there are, and technicians the price range too. |

**The photo is passed on, not stored.** Neither the app nor the service saves or logs it, so there is no storage link to
protect. The service sends it to Anthropic, which may keep it for up to 30 days. The customer is told this before adding a
photo, and the privacy page says so while the check is on. No name, contact details or location go with it.

**Limits.** One visitor can check 20 photos in 10 minutes and 60 in 24 hours, and all visitors together 500 in 24 hours
(about US$6.50). The 24-hour counts are shared by all servers through `photo_check_take` in the database, under a scrambled
network address that is deleted after a day. Change the numbers in `src/server/quoting/photo-check-limit.ts`. If the count
can't be kept, the photo isn't checked. At a limit the customer carries on as usual and a technician looks at the photo.
The demo has no database, so only the 10-minute limits apply there.

A failure, a timeout (50 s) or an answer that breaks these rules shows a short note and changes nothing else.

**Technicians see the rings too.** When the customer sends the request, the rings go with it and are kept in
`care_request_photo_checks`. The customer's browser carries the check until then as a sealed value (`seal`), encrypted with a
key made from `QUOTING_SERVICE_KEY`. It holds the photo's fingerprint, so it can only be attached to that exact photo, and it
saves paying for a second check. If the customer swaps a photo, its ring is dropped. Technicians see each mark's kind, size
and depth, and a note that the AI can be wrong.

## After the customer sends the job (#203)

- The request form sends the selected damage again, never the price. After the request is saved, the server asks for the
  estimate again and keeps it in `care_request_estimates`, at the technician's price before GST. A failure here is logged
  and does not affect the request.
- Invited technicians see the estimate with its lines, and their price field starts at the middle of the range.
- A price inside the range is saved as `confirmed`. Outside it, the technician must give a reason, saved as `changed`
  (`care_quote_estimate_decisions`). The customer sees the technician's own words
  on that quote.
- A price more than 25% over the top of the range needs a fuller reason (30 characters or more), and the customer sees
  "Well above the AI estimate" on it. No price is refused for being high (D-021).
- When some parts have no price, the technician sees the partial figures as a guide only: nothing is filled in and no
  reason is needed.

## Learning from real jobs (#204)

The service reads what happened to each job from the app, so its prices can be checked against real ones:

`GET {app}/api/v1/quoting/lessons`, `Authorization: Bearer {QUOTING_SERVICE_KEY}` (the same key; it must be at least 24 characters)

```json
{
  "data": {
    "lessons": [{
      "lesson_id": "5d41402abc4b2a76b9719d911017c592",
      "month": "2026-12",
      "areas": [{ "panel": "left-guard", "parts": ["left-guard"], "damage": "dent", "photos": 2 }],
      "estimate": { "source": "service", "status": "estimated", "pricing_version": "quotes-2026-12-a", "low_cents": 54500, "high_cents": 63600 },
      "quotes": [
        { "price_cents": 58000, "answer": "confirmed", "reason": null, "picked": false, "replaced": false },
        { "price_cents": 90000, "answer": "changed", "reason": "more_damage", "picked": true, "replaced": false }
      ],
      "onsite": { "price_cents": 95000, "reason": "more_panels" },
      "outcome": "completed", "customer_confirmed": true, "customer_paid_cents": 113850
    }],
    "next": null
  },
  "meta": { "requestId": "..." }
}
```

- Up to 200 jobs a page. When `next` is set, ask again with `?after={next}`. Order says nothing about when a job came in, and
  a job's record changes as it moves along, so read every page each time.
- `price_cents` is the technician's price before GST, like the estimate. `customer_paid_cents` includes GST and Skycar's fee,
  less refunds; it is `null` until the customer has paid.
- `replaced` means the same technician later sent a newer price. `estimate` is `null` when none was available.
- `reason` is one of `more_damage`, `less_damage`, `more_panels`, `different_repair`, `paint_or_parts`, `other`
  (`PRICE_REASONS` in `src/domain/quoting/job-estimate.mjs`), or `null` for a confirmed price or an older record.
- `onsite` is what the technician says the job was worth after seeing the car, if different. It is for learning only: the
  customer still pays, and the technician is still paid, the booked price.
- `outcome` is `open`, `booked`, `completed`, `cancelled` or `refunded`.

**Never included:** customer, vehicle, suburb or postcode, photos, technician names, anything typed by a person, exact times, or
an id that opens the job. The technician's own words stay in Skycar. `care_quoting_lessons` in the database names every field
it returns; add a field there only if it can't identify anyone.

## Without the service

Until `QUOTING_SERVICE_URL` is set:

- **Demo and staging:** the app shows a labelled *test preview* range from Marcel's typical 2026 quotes
  (`previewEstimate` in `src/domain/quoting/estimate.ts`). Marcel's quotes include GST, so the preview
  divides them by 1.1 to get the technician price first. A door quoted at A$600–700 shows the customer A$690–805. Parts without a typical figure are left for a
  technician to price.
- **Production:** no estimate is shown. Nothing is invented.

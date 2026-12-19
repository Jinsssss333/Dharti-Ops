# Shared contracts | Freeze at kickoff

[Architecture](01-architecture.md) · [Schema and locks](02-database.md) · [Screen walkthrough](03-workflows.md)

**Current branch** — Read [staff access and upgrades](staff-access.md) first. Business routes require authentication. Updated validation rules and role restrictions in that guide take precedence over the original examples below.

Use these routes and examples to work in parallel. Paths below are relative to `/api`. Client helpers add that prefix. All examples are synthetic. JSON uses snake_case. Use integer IDs, integer paise, decimal strings for quantities, ISO timestamps with offsets and explicit enums from the schema. A successful read returns 200, creation 201, and a replay 200 with the original object. Lists return `{items: [...]}`. Detail and mutation responses return the object directly.

## Error and retry rules

```json
{
  "code": "SLOT_CONFLICT",
  "message": "TR-02 was reserved while you were reviewing.",
  "fields": {},
  "next_start_at": "2026-06-19T09:15:00+05:30"
}
```

400 invalid format, 404 missing record, 409 state or duplicate conflict, 413 oversized upload, 422 invalid business input. Omit the suggestion if none fits. Keep the form visible. A payment or diesel retry uses the same client-generated key. Generate it once per form submission, keep it during ambiguous failures and reject changed data under the same key. For state transitions lock and re-read. A repeated identical finish returns the saved result. Reject changed readings on a closed segment. Disable a submit button while waiting.

## M1 · Shell and intake

| Method and path | Request | Result |
|---|---|---|
| GET /health | — | {ok,db,now,mode} with 503 if database unavailable |
| GET /villages | — | id, name, zone, factor, district, latitude, longitude per row |
| POST /villages | name, zone, factor?, district?, latitude?, longitude? | saved village with id. Factor is acres per bigha as a decimal string. |
| PUT /villages/:id/location | district?, latitude?, longitude? | Replace location. Supply both coordinates or omit both to clear the pin. |
| GET /requests | ?state=OPEN or ?id=... | matching requests with a bookings array containing saved ticket IDs, service, status, price and time window |
| POST /requests | source, phone, transcript?, group_name?, batch_key? | id, state |
| GET /farmers | ?q=... | farmer rows with village and fields |
| POST /farmers | name, phone, village_id | farmer with id |
| POST /fields | farmer_id, village_id, label, input_qty, input_unit, crop | field with acres and applied_factor |
| POST /requests/:id/bookings | rows array below | items with id, ticket, status, rate_p |
| GET /outbox | ?booking_id=... optional | booking_id, kind, body, created_at per preview |

```json
{"rows":[{"farmer_id":11,"field_id":41,"service":"DRILL","window_start_at":"2026-06-19T08:00:00+05:30","window_end_at":"2026-06-22T18:00:00+05:30","agreed_rate_p":85000}]}
```

Use one row for a normal request and up to 20 for a GROUP. Only GROUP may override standard rate. Link the original request exactly once. Dispatch reads the queue created by actual requests.

## M2 · Scheduling

| Method and path | Request | Result |
|---|---|---|
| GET /dispatch | ?day=YYYY-MM-DD | queue, reservations, free_counts, operators, unavailable_reasons |
| POST /dispatch/preview | booking_ids, minutes, earliest_at, override_reason?, override_actor? | proposals, waiting, preview_token |
| POST /dispatch/confirm | same input plus preview_token and proposals | confirmed assignment IDs and remaining count |
| POST /dispatch/rain | assignment_ids, window_start_at, window_end_at, preview_token? | preview without token, release and requeue with token |
| POST /bookings/:id/cancel | reason | new state or conflict |
| GET /recovery | ?repair_id=... | repairs, paused jobs, affected bookings, alternatives |

Free counts include individual resources that can reach at least one zone and fit one minute of work before closing and the next commitment. Preview checks the requested crew, zone, duration and booking window.

Bulk rain moves require future reservations. For a blocked start (`CREW_BUSY`) or missed slot, preview and confirm just that assignment with a new window. The server rechecks the block or expiry, preserves prior work and queue priority, and records one delay notice. A repeat confirmation returns 409.

Example proposal from the preview. A user can accept the proposal or ask for a new time. On commit re-run the planner against current data, compare the exact proposed IDs and slots, and reject a changed plan with 409. Never trust the client's crew list.

```json
{"booking_id":104,"power_id":2,"implement_id":9,"operator_id":3,"start_at":"2026-06-19T08:00:00+05:30","end_at":"2026-06-19T09:00:00+05:30","travel_min":15,"allocation_reason":"FIFO #1 · TR-02 + SD-01 · OP-03 · 15 min travel"}
```

Use the same preview/confirm pair with a PAUSED booking ID to replace a broken crew. A wave reserves one concurrent slot. No crew appears twice. A queued request outside the wave stays queued. Support a one-ticket preview for a normal desk assignment.

**Routing contract** — At /desk/dispatch, use GET /dispatch for the operator directory and reservation calendar. Show a direct link to /operator?operator_id=...&day=... to inspect an assignment. The operator picker also uses this directory. Completed work links to /desk/billing/:id. GET /invoices/:id powers both the receipt and print view. The owner drill-down opens /owner/dues?village_id=... .

## M3 · Field and store

| Method and path | Request | Result |
|---|---|---|
| GET /jobs | ?operator_id=...&day=... | assignment IDs, field, farmer, service, meter, remaining acres, status |
| POST /assignments/:id/start | meter_start | segment_id and started_at |
| POST /media | multipart field photo, JPEG or PNG ≤5 MiB | photo_id |
| GET /media/:id | — | stored image by lookup only |
| POST /segments/:id/diesel | liters, cost_p, entry_key | id and powered asset |
| POST /segments/:id/finish | example below | booking_id, status, invoice_id or null |
| POST /segments/:id/accept | note, variance_confirmed? for unchanged disputed work | decision, booking_id, status, invoice_id or null |
| POST /segments/:id/breakdown | finish fields plus issue, part_id? | repair_id, affected_count, remaining_acres, booking_id |
| GET /store | — | tools, rentals, low_stock, service_due, open_repairs, disputed_segments |
| POST /rentals | tool_id, farmer_id, due_at, out_condition, deposit_p | id and issued_at |
| POST /rentals/:id/return | in_condition, damage_p, damaged | refund_p, late_days, invoice_id, condition |
| POST /repairs/:id/resolve | cost_p, next_service? | repair state and asset condition |

```json
{"meter_end":"124.0000","stuck_min":60,"acres":"3.0000","photo_id":21,"decision":"ACCEPTED","variance_confirmed":true,"note":"Farmer confirmed on screen"}
```

Retry finish with the original inputs even after later acceptance. The response reflects the current booking and invoice. Accepting an interrupted segment can return `decision: ACCEPTED` with `status: PAUSED` and a null invoice.

Include `variance_confirmed: true` on final acceptance if cumulative acres differ from the booking estimate. Use the shared server clock for start, finish, issue and return. Treat the start meter as the last known machine reading. A no-work breakdown may report zero acres and no photo. Require evidence and acknowledgement for productive segments. An interrupted segment never issues a final invoice on its own.

## M4 · Money and reports

| Method and path | Request | Result |
|---|---|---|
| GET /invoices | ?farmer_id=... or ?booking_id=... | invoice rows with status and balance |
| GET /invoices/:id | — | header, lines, meter details, payments, total_p, paid_p, due_p |
| POST /invoices/:id/payments | amount_p, method, reference?, payment_key | payment_id, paid_p, due_p, status |
| PATCH /invoices/:id/due | due_on | new due date without a payment |
| GET /reports/owner | ?from=YYYY-MM-DD&to=YYYY-MM-DD | billed_p, collected_p, outstanding_p, by_machine, by_village |
| GET /reports/dues | ?village_id=...&as_of=YYYY-MM-DD | farmer balances, due dates and aging |

```json
{"amount_p":100000,"method":"CASH","payment_key":"desk-01-wet-01-attempt-1"}
```

## Cross-module functions

M1 exports `Tx = PoolClient` and `withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>` in server/src/lib/db.ts. All functions below are async and take that same connection. Only the outermost caller commits. Use type-only imports between features. The job functions receive `deps: FieldDependencies` from `field-api.ts` for the clock, transaction helper, locks and upload directory.

| Owner / file under server/src/modules | Function and effect |
|---|---|
| M1 intake/service.ts | `writeNotice(tx, bookingId, kind, eventKey): Promise<void>` renders from saved state and ignores duplicate event keys. |
| M2 dispatch/locks.ts | `lockCalendar(tx): Promise<void>` takes the schedule gate. `lockCrew(tx, bookingId, assetIds, operatorIds): Promise<void>` locks rows in canonical order. |
| M2 dispatch/service.ts | `interruptCrew(tx, assignmentId, repairId): Promise<number[]>` marks current assignment interrupted and booking paused, releases future slots for broken asset, and writes notices. Returns affected future booking IDs. |
| M3 operations/service.ts | `startJob(tx, assignmentId, meterStart, deps)` returns `{replay, segment_id, started_at}`. |
| M3 operations/service.ts | `finishJob(tx, segmentId, input, deps)` returns `{booking_id, status, invoice_id}` and issues an invoice when eligible. |
| M3 operations/service.ts | `acceptDispute(tx, segmentId, ack, confirmed, deps)` returns `{booking_id, status, invoice_id, decision}`. |
| M4 finance/service.ts | `issueBooking(tx, bookingId, now?): Promise<number>` and `issueRental(tx, rentalId): Promise<number>` calculate and return a unique invoice ID from saved data. No network calls. |

**Coordination** — M3 obtains the gate before reading assignments for any change. In a breakdown lock all affected booking rows in order before locking the asset. Store the repair and call M2 in the same transaction. M2 must avoid importing M3 code. M3 closes assignments on ordinary finish, sets COMPLETED before calling M4 once all productive segments are accepted, and inserts the unique reaper offer on harvest completion. If older disputed work remains, hold the booking in DISPUTED on final finish. Review of a paused partial segment clears only that decision. Resume still requires a new assignment. M4 has no dependency on the other routers.

## Store and finance additions · migration 005

Paths use the same `/api` prefix. Money is integer paise. Apply `npm run db:migrate` before restarting the API.

| Method and path | Request fields | Behaviour |
|---|---|---|
| POST /assets | code, kind, home_zone, meter, next_service? | Register inventory. Meter is required for tractors and combines. |
| POST /operators | code, name, home_zone, wage_hour_p, available? | Register the operator for dispatch. |
| POST /parts | code, name, asset_kind, on_hand, reorder_at | Create a stock item. |
| PATCH /parts/:id | expected_on_hand, on_hand, reorder_at? | Reject a stale count with 409. |
| POST /repairs | asset_id, issue, part_id? | Block a free asset for maintenance. An assigned machine uses the breakdown route. |
| POST /emis | asset_id, due_on, amount_p | Register a tractor instalment. |
| POST /emis/:id/pay | Empty | Record the first payment time. |
| POST /claims | asset_id, basis_p, percent? | Register one claim per combine. Default percentage is 40. |
| PATCH /claims/:id | stage | Advance APPLIED → INSPECTION → SANCTIONED → DISBURSED. |

The owner report uses inclusive India dates. It returns period revenue and collections, outstanding invoices at period end, current claim stages and instalments due within the period. Machine contribution deducts fuel and repairs. Estimated pay uses elapsed time on closed segments at the hourly rate captured on start. Older segments use the operator's current rate. Utilization uses 12 hours per calendar day for tractors and combines.

Tool checkout requires a 100000 paise deposit. Return invoices charge 30000 paise per started 24 hours of scheduled hire and separately per started late day. Damage reduces the deposit refund. A damaged return creates a repair and quarantines the tool. Resolving a repair with a linked part consumes one unit once.

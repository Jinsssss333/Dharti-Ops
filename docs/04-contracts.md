# Shared contracts | Freeze at kickoff

[Architecture](01-architecture.md) · [Schema and locks](02-database.md) · [Screen walkthrough](03-workflows.md)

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
| GET /villages | — | id, name, zone, factor per row |
| GET /requests | ?state=OPEN | pending inbox rows |
| POST /requests | source, phone, transcript?, group_name?, batch_key? | id, state |
| GET /farmers | ?q=... | farmer rows with village and fields |
| POST /farmers | name, phone, village_id | farmer with id |
| POST /fields | farmer_id, village_id, label, input_qty, input_unit, crop | field with acres and applied_factor |
| POST /requests/:id/bookings | rows array below | items with id, ticket, status, rate_p |
| GET /outbox | ?booking_id=... optional | kind, body, created_at per preview |

```json
{"rows":[{"farmer_id":11,"field_id":41,"service":"DRILL","window_start_at":"2026-06-19T08:00:00+05:30","window_end_at":"2026-06-22T18:00:00+05:30","agreed_rate_p":85000}]}
```

Use one row for a normal request and up to 20 for a GROUP. Only GROUP may override standard rate. Link the original request exactly once. M1 also exports a demo-only scenario creator used by M2. No hardcoded browser-side business data.

## M2 · Scheduling

| Method and path | Request | Result |
|---|---|---|
| POST /demo/rain-rush | {day} with DEMO_MODE enabled | created_count, tickets. Repeat returns the same set. |
| GET /dispatch | ?day=YYYY-MM-DD | queue, reservations, free_counts, operators, unavailable_reasons |
| POST /dispatch/preview | booking_ids, minutes, earliest_at, override_reason?, override_actor? | proposals, waiting, preview_token |
| POST /dispatch/confirm | same input plus preview_token and proposals | confirmed assignment IDs and remaining count |
| POST /dispatch/rain | assignment_ids, window_start_at, window_end_at, preview_token? | preview without token, release and requeue with token |
| POST /bookings/:id/cancel | reason | new state or conflict |
| GET /recovery | ?repair_id=... | repairs, paused jobs, affected bookings, alternatives |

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
| POST /segments/:id/accept | acknowledgement note for unchanged disputed work | decision and invoice_id if now eligible |
| POST /segments/:id/breakdown | finish fields plus issue, part_id? | repair_id, affected_count, remaining_acres, booking_id |
| GET /store | — | tools, rentals, low_stock, service_due, open_repairs, disputed_segments |
| POST /rentals | tool_id, farmer_id, due_at, out_condition, deposit_p | id and issued_at |
| POST /rentals/:id/return | in_condition, damage_p, damaged | refund_p, late_days, invoice_id, condition |
| POST /repairs/:id/resolve | cost_p, next_service? | repair state and asset condition |

```json
{"meter_end":"124.0000","stuck_min":60,"acres":"3.0000","photo_id":21,"decision":"ACCEPTED","variance_confirmed":true,"note":"Farmer confirmed on screen"}
```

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

M1 exports `Tx = PoolClient` and `withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>` in server/src/lib/db.ts. All functions below are async and take that same connection. Only the outermost caller commits. Use type-only imports between features. M1 supplies shared interfaces for the first tests.

| Owner / file under server/src/modules | Function and effect |
|---|---|
| M1 intake/service.ts | `writeNotice(tx, bookingId, kind, eventKey): Promise<void>` renders from saved state and ignores duplicate event keys. `seedRush(tx, day): Promise<number[]>` upserts demo requests and returns the 20 booking IDs. |
| M2 dispatch/locks.ts | `lockCalendar(tx): Promise<void>` takes the schedule gate. `lockCrew(tx, bookingId, assetIds, operatorIds): Promise<void>` locks rows in canonical order. |
| M2 dispatch/service.ts | `interruptCrew(tx, assignmentId, repairId): Promise<number[]>` marks current assignment interrupted and booking paused, releases future slots for broken asset, and writes notices. Returns affected future booking IDs. |
| M3 operations/service.ts | `startJob(tx, assignmentId, meterStart): Promise<number>` returns segment ID. `finishJob(tx, segmentId, input): Promise<{booking_id:number,status:string,invoice_id:number|null}>` records work and calls M4 if eligible. |
| M4 finance/service.ts | `issueBooking(tx, bookingId): Promise<number>` and `issueRental(tx, rentalId): Promise<number>` calculate and return a unique invoice ID from saved data. No network calls. |

**Coordination** — M3 obtains the gate before reading assignments for any change. In a breakdown lock all affected booking rows in order before locking the asset. Store the repair and call M2 in the same transaction. M2 must avoid importing M3 code. M3 closes assignments on ordinary finish, sets COMPLETED before calling M4 once all productive segments are accepted, and inserts the unique reaper offer on harvest completion. If older disputed work remains, hold the booking in DISPUTED on final finish. Review of a paused partial segment clears only that decision. Resume still requires a new assignment. M4 has no dependency on the other routers.

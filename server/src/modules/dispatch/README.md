# Dispatch handoff

Run the root migrations and use the same PostgreSQL database as intake and field operations. The application starts with empty business tables. The current API reads fleet records from PostgreSQL. Enter the actual inventory and operator directory before reserving a ticket.

| Table | Required setup |
| --- | --- |
| assets | Unique code, kind, home_zone and actual meter for each powered machine. Check condition before dispatch. |
| operators | Unique code, name, wage_hour_p and home_zone. Set available to false for absent operators. |
| travel | One row for each directed pair of zones, including same-zone trips. Set minutes to 15, 30 or 45. Unconfigured pairs use 45 minutes. |

Use SAN, DEP, MHO, HAT or RAU for zones. Calendar writers acquire the transaction advisory lock 42001 before updating availability. A rotavator or drill needs a tractor, matching implement and operator. A harvest needs a combine and operator.

## Reserve and start

1. Read `GET /api/dispatch?day=YYYY-MM-DD` for the requested date in India. Queue order is original request time, then booking ID. Free counts include individual resources that can reach at least one zone, work for one minute and still reach the next commitment before it starts. Preview a ticket to check the full crew, destination and duration.
2. Send `booking_ids`, `minutes` and an offset timestamp `earliest_at` to `POST /api/dispatch/preview`. The local date of that timestamp selects the shift. Use a new date to try another day. Include both `override_actor` and `override_reason` to skip an eligible ticket.
3. Review `waiting`. Send the original input plus exactly `proposals` and `preview_token` to `POST /api/dispatch/confirm`. A 409 requires a fresh preview. Each wave uses distinct crews starting together.
4. Give field operations the returned `assignments[].assignment_id`. Use the saved meter and wait for the slot before calling `POST /api/assignments/{id}/start`.

## Release and recover

Send future `assignment_ids`, `window_start_at` and `window_end_at` to `POST /api/dispatch/rain`. Review the assignments and repeat the request with its `preview_token` to release them together. Preview replacement crews separately. For a cancellation before work starts, send a reason to `POST /api/bookings/{id}/cancel`.

After Start returns `CREW_BUSY`, use the same delay endpoint with just the blocked assignment ID and a new window. A missed slot can also be released after its end. Confirmation checks that the slot is still blocked or expired and has no segment. The ticket keeps its queue priority and any earlier work. Refresh the board after a 409, including a retry of an already committed release. Each released assignment gets one delay notice.

For a breakdown, operations must acquire the calendar gate and lock the active and affected booking rows in ascending order before locking resources and assignments. Save the segment, mark the asset BROKEN and insert an OPEN repair referencing that assignment. Call `interruptCrew(tx, assignmentId, repairId)` from `dispatch/service.ts` on the same connection before committing. It returns the released booking IDs. The original assignment and booking must still be ACTIVE at entry.

Read `GET /api/recovery?repair_id=...` to inspect affected tickets and remaining acres. Alternatives use the interrupted slot duration as an estimate. Preview the paused booking with a revised duration before confirming.

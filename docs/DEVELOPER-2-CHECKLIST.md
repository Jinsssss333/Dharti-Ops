# Developer 2 · Dispatch checklist

Updated after the operations and finance merge into `dev` at `cf46273`. The [backend kickoff](BACKEND-KICKOFF.md) defines current scope. The [database rules](02-database.md), [workflows](03-workflows.md) and [API contracts](04-contracts.md) define scheduling behavior. React, demo seeds and the generated Rain Rush queue are deferred or retired.

## Implemented

- [x] Migration 002 provides assets, operators, travel, assignments, calendar indexes and a unique live assignment per booking.
- [x] Expose calendar and crew locks. Serialize reservations and recheck the plan before committing.
- [x] Read actual queued and paused bookings, operator availability and the selected day's calendar through `GET /api/dispatch`.
- [x] Preview FIFO waves with distinct crews, service matching, shift limits, travel, window checks and paired override actor and reason.
- [x] Confirm the exact preview atomically, save notices and return assignment IDs. Two competing desks produce one reservation and one HTTP 409.
- [x] Preview and confirm future rain delays, reject stale selections, preserve queue priority and restore partially worked bookings to PAUSED.
- [x] Cancel unstarted bookings and reject cancellations with recorded work.
- [x] Export `interruptCrew` and expose `GET /api/recovery`. The integration test calls the helper directly, retains two completed acres out of five and reserves another combine.
- [x] Verify the HTTP handoff in an isolated database from missed call to assignment, start, finish and payment retry. Four engine hours and one excluded hour produce ₹3,000 billed and ₹2,000 due after one ₹1,000 payment.
- [x] Release one blocked or expired, unstarted reservation through the delay preview and confirmation. Active work stays protected. A replacement returns to PAUSED, and retries produce one delay notice.
- [x] Count a resource as free only when travel and a one-minute job fit before closing and the next commitment.
- [x] Verify five simultaneous drills, travel across dates, following commitments and the saved override actor and reason.
- [x] Verify the breakdown endpoint calls `interruptCrew` in the same transaction. The HTTP tests cover rollback and replacement.

## Shared handoff

- [ ] Verify the team database's actual fleet, availability and directed travel times. Reserve an authorized intake ticket and pass the assignment ID to field operations. Follow the [dispatch guide](../server/src/modules/dispatch/README.md).

## Verification record

The [boundary tests](../tests/integration/dispatch-boundaries.test.ts) and [dispatch integration tests](../tests/integration/dispatch.test.ts) run in isolated PostgreSQL schemas. See the [backend checklist](REMAINING-WORK.md) for the full verification result.

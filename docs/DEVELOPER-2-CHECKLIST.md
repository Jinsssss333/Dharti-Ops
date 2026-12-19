# Developer 2 · Dispatch checklist

Includes dispatch fixes through 7f2c58c based on `dev` at `cf46273`. The [backend kickoff](BACKEND-KICKOFF.md) defines current scope. The [database rules](02-database.md), [workflows](03-workflows.md) and [API contracts](04-contracts.md) define scheduling behavior. React, demo seeds and the generated Rain Rush queue are deferred or retired.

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

## Dispatch regression checks

- [x] Requeue one blocked or missed start through the delay preview and confirmation. Keep ticket priority and prior work, protect ACTIVE jobs and reject stale retries without duplicate notices.
- [x] Exclude resources that cannot reach any zone and work for one minute before closing or travelling to the next commitment.
- [x] Verify overnight travel, directional travel to following reservations, exact arrival boundaries and override actor and reason persistence.
- [x] Confirm five distinct tractor, drill and operator crews for 20 eligible intake tickets. Fifteen tickets remain queued.
- [x] All 37 tests passed with isolated PostgreSQL databases. See the [boundary tests](../tests/integration/dispatch-boundaries.test.ts).

## Joint checks and live handoff

- [x] Tested a temporary combination with Developer 3's operations branch at 32cf440. All 37 tests passed, including the split harvest, one linked offer, damaged tool settlement and a rollback check. Forcing the second delay notice to fail rolled back both releases, all notices, the repair, segment and meter changes. Retrying after removing the fault succeeded.
- [x] Operations merged into dev at cf46273. The integrated build and all 37 tests passed with the rollback check included permanently.
- [ ] Shared environment sign-off requires configured team database access and an authorized booking. Confirm the fleet and travel data with Developer 1, reserve the agreed window and give Developer 3 the assignment ID. No live records were changed. See the [dispatch guide](../server/src/modules/dispatch/README.md).

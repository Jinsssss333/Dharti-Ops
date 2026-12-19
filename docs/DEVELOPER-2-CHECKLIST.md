# Developer 2 · Dispatch checklist

Reviewed against `dev` at `c1b6591`. The [backend kickoff](BACKEND-KICKOFF.md) defines current scope. The [database rules](02-database.md), [workflows](03-workflows.md) and [API contracts](04-contracts.md) define scheduling behavior. React, demo seeds and the generated Rain Rush queue are deferred or retired.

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

## Open dispatch work

- [ ] **Allow rescheduling after a blocked start.** When operations returns `CREW_BUSY` at or after the planned start, the assignment remains RESERVED. The [rain handler](../server/src/modules/dispatch/recovery.ts) rejects it as no longer future. Cancellation loses the original ticket. Add a safe release and requeue path with a delay notice. Test that ACTIVE work cannot be moved and a repeated release cannot duplicate notices.
- [ ] **Clarify free counts near shift end.** With a reservation ending at 17:50 and 15 minutes of travel, the [board](../server/src/modules/dispatch/planner.ts) counts a free crew even though the planner rejects a one-minute job before 18:00. Exclude resources that cannot reach any zone before close, or clearly distinguish idle counts from feasible crews. Add a regression test.
- [ ] **Cover remaining scheduling boundaries.** Test DRILL matching, travel across dates, following commitments and persistence of override actor and reason. Existing tests cover rotavator and harvest, concurrent confirmation, overrun and actual finish time.

## Shared handoff

- [ ] **Developer 3** — Connect `POST /api/segments/:id/breakdown` to `interruptCrew` using the same transaction. Verify rollback and replacement through HTTP together.
- [ ] **Developer 2 with intake and field operations** — Verify actual assets, operators and travel pairs in the team database. Unconfigured pairs default to 45 minutes. Reserve a real intake ticket and pass the assignment ID to Developer 3. The isolated test does not establish a live handoff. See the [dispatch guide](../server/src/modules/dispatch/README.md).

## Verification record

- [x] `npm run build` passed. `npm test` passed all 25 tests, including seven [dispatch integration tests](../tests/integration/dispatch.test.ts), using temporary PostgreSQL 16 databases.
- [x] The reviewed dev branch matched origin/dev. Git reported no unmerged paths, tracked conflict markers or whitespace errors in the dispatch changes.
- [x] Separate checks reproduced the late-release rejection with a stubbed reservation and the free-count discrepancy with an in-memory calendar. These checks are outside the 25-test suite.

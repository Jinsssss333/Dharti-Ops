# Dharti Ops backend integration checklist

**19 December 2026 · Reviewed code at `bc74c39` on `feature/operations-finance`**

**Decision** — The Git merge is clean. Resolve the blocked reservation workflow and the dispute retry problem before signing off on backend behaviour. Team assignments below follow the [three-developer kickoff](BACKEND-KICKOFF.md). React is deferred. The live application uses the system clock and starts with empty business tables.

[Architecture](01-architecture.md) · [Database](02-database.md) · [Workflows](03-workflows.md) · [API contracts](04-contracts.md)

## Branch comparison

| Snapshot | Registered methods and paths | Database | Result |
|---|---:|---|---|
| Remote `dev` and `main` at `c1b6591` | 28 of 34 in that revision | 001–004 | Contains intake, dispatch, core field work and billing |
| Local `feature/operations-finance` at `bc74c39` | 43 of 43 in this revision | 001–005 | Contains all of dev, the six missing routes and nine additional routes |

The six original routes present only on the feature branch are listed below. The other nine cover asset and operator registration, parts, preventive repair, EMIs and claims. Route counts measure registration. The tests and open items below cover behaviour.

| Method and path under /api | Implementation |
|---|---|
| POST /segments/:id/breakdown | [Breakdown](../server/src/modules/operations/breakdown.ts) |
| GET /store | [Store](../server/src/modules/operations/store.ts) |
| POST /rentals | [Store](../server/src/modules/operations/store.ts) |
| POST /rentals/:id/return | [Store](../server/src/modules/operations/store.ts) |
| POST /repairs/:id/resolve | [Store](../server/src/modules/operations/store.ts) |
| GET /reports/owner | [Owner reports](../server/src/modules/finance/reports.ts) |

## Open work in priority order

### High · Teammate 2 · Recover an overrun without losing the ticket

- [ ] Reserve two jobs using the same crew. Let job A overrun into B's slot. At B's start time the start API correctly returns 409 `CREW_BUSY`. The delay API then rejects B because only future reservations can be delayed. This was reproduced in the audit.
- [ ] Give the desk a way to release and requeue a blocked, unstarted reservation at or after its scheduled start. Keep its original ticket, priority and any prior work. Preserve PAUSED for replacements. Emit one delay notice and leave the active job untouched. Test both an active overrun and a late arrival after travel. [Start checks](../server/src/modules/operations/service.ts) · [Release rules](../server/src/modules/dispatch/recovery.ts)

### High · Teammate 3 · Keep a disputed finish safe to retry

- [ ] Submit 3 acres on an estimated 7.5-acre job as DISPUTED, omitting variance confirmation. Accept later with `variance_confirmed: true`. Retry the exact original finish. The audit received 409 `ALREADY_CLOSED` because acceptance changed the field used for replay comparison.
- [ ] Keep the original finish inputs separate from later acceptance. An identical retry should succeed with the saved result and a changed reading should return 409. Check one invoice, one meter update and one payment balance. [Finish and acceptance](../server/src/modules/operations/service.ts)
- [ ] Align the accept response with the [contract](04-contracts.md). The route promises `decision` and returns `booking_id`, `status` and `invoice_id`. Include the segment decision so clients can distinguish accepted partial work from booking completion.

### Medium · Team integration and documentation

- [ ] **Teammate 2** — Document how to maintain operator availability and zone travel times after setup. The API creates operators. Changes to availability and the 25 directed travel pairs currently require database operations. Unconfigured trips default to 45 minutes. Verify the team's intended 15/30/45 values before relying on suggested times. [Dispatch handoff](../server/src/modules/dispatch/README.md)
- [ ] **Teammates 1 and 3** — Align the [internal function contracts](04-contracts.md) with the implementation. The job functions take injected dependencies and start returns an object with replay status, segment ID and time. The current HTTP integration already passes.
- [ ] **Teammate 1** — Reconcile the older architecture instructions for demo mode and seeding with the current [startup instructions](../README.md). Retire obsolete commands from the setup path. Update the README's empty-table test description to acknowledge the isolated dispatch fixtures.
- [ ] **Teammate 3** — Add permanent regression coverage for the two high-priority cases with Teammate 2. Keep all test records in disposable schemas.

## Verified on the feature branch

### Repository, build and database

- [x] Fetched origin. The feature contained every fetched dev commit. The merge returned “Already up to date”. Merge previews in both directions gave the same feature tree. No unmerged index entries, conflict markers or whitespace errors appeared.
- [x] Git object integrity check passed. All 55 tracked files at the reviewed revision matched a clean archive byte for byte. No empty files, case collisions or deleted dev paths.
- [x] Clean npm install from the lockfile and TypeScript build passed on Node 24. The review compared the mounted Express modules against all 43 documented route pairs.
- [x] Applied all five migrations to an empty PostgreSQL database. A second run was a no-op. Applied the dev migrations separately and upgraded with 005. The resulting schema dumps matched.
- [x] All 29 committed tests passed in two suites on isolated PostgreSQL. [Intake tests](../tests/integration/intake.test.ts) · [Dispatch and operations tests](../tests/integration/dispatch.test.ts)

### Workflows

- [x] **Teammate 1** — Missed call, saved field, queued booking and English outbox. Additional isolated checks confirmed 12 bigha at 0.625 became 7.5 acres. Invalid group row 17 rejected the batch. Correcting it produced 20 unique tickets and 20 notices.
- [x] **Teammate 2** — Competing confirmations produce one reservation and one conflict. FIFO, travel, stale rain previews, cancellation and recovery passed. An additional 20-ticket check with eight tractors, eight available operators and five drills produced five simultaneous reservations and 15 waiting.
- [x] **Teammate 3** — Meter 120 to 124 with 60 excluded minutes produced four engine hours and ₹3,000 billed. A ₹1,000 payment and its replay left ₹2,000 due. Additional checks verified photo upload and retrieval, diesel retry protection and a disputed group-rate job that billed ₹2,550 after acceptance.
- [x] **Teammates 2 and 3** — An interrupted harvest of 2 acres plus 3 replacement acres produced one ₹10,000 invoice with both machines represented and one reaper offer. Repair replay consumed the part once.
- [x] **Teammates 1 and 3** — A cracked tool returned three days late produced ₹900 in late charges, ₹750 deposit refund and ₹1,200 total hire charges. Quarantine, maintenance, payment concurrency, owner totals, payroll estimates, EMI payments and claim progression passed.

The additional checks were temporary audit probes. They ran outside the working tree against an isolated test database. The two reproduced gaps remain open even though the committed suite passes.

## Before sharing the integrated version

- [ ] Review the feature branch and merge it into the team's chosen target. Fetching dev into the feature leaves the feature-only work local.
- [ ] On the target installation run `npm ci`, `npm run db:migrate`, `npm run build` and `npm start`. Verify `GET /api/health` and confirm migration 005 is recorded. Run `npm test` with a separate test database.
- [ ] In the UI phase, wire the desk, operator, store and owner views and verify print and mobile flows. Reaper scheduling beyond the existing offer still needs agreed pricing and crew rules.

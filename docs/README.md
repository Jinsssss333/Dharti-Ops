# Dharti Ops backend integration checklist

The [remaining work checklist](REMAINING-WORK.md) tracks the current handoff. The operations and finance branch merged into `dev` in PR #2. The backend now includes all 43 routes and uses the system clock. Apply migrations through 006 before starting the API.

[Setup](../README.md) · [Dispatch guide](../server/src/modules/dispatch/README.md) · [Team responsibilities](BACKEND-KICKOFF.md) · [Architecture](01-architecture.md) · [Database](02-database.md) · [Workflows](03-workflows.md) · [API contracts](04-contracts.md)

## Historical branch comparison

| Snapshot | Registered methods and paths | Database | Result |
|---|---:|---|---|
| Remote `dev` and `main` at `c1b6591` | 28 of 34 in that revision | 001–004 | Contains intake, dispatch, core field work and billing |
| Local `feature/operations-finance` at `bc74c39` | 43 of 43 in this revision | 001–005 | Contains all of dev, the six missing routes and nine additional routes |

The feature added these six original routes. The other nine cover asset and operator registration, parts, preventive repair, EMIs and claims. Route counts measure registration. The tests and open items below cover behaviour.

| Method and path under /api | Implementation |
|---|---|
| POST /segments/:id/breakdown | [Breakdown](../server/src/modules/operations/breakdown.ts) |
| GET /store | [Store](../server/src/modules/operations/store.ts) |
| POST /rentals | [Store](../server/src/modules/operations/store.ts) |
| POST /rentals/:id/return | [Store](../server/src/modules/operations/store.ts) |
| POST /repairs/:id/resolve | [Store](../server/src/modules/operations/store.ts) |
| GET /reports/owner | [Owner reports](../server/src/modules/finance/reports.ts) |

## Current verification

The [boundary tests](../tests/integration/dispatch-boundaries.test.ts) cover blocked starts, travel, closing time, dispatch overrides, drill capacity, group validation, disputed work, upgrades and rollback. The [end-to-end checks](../tests/integration/dispatch.test.ts) cover the field and finance handoff, including village balances, split harvests and damaged rentals.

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

The earlier audit used temporary probes alongside the committed tests. The current test suite includes the blocked-start and dispute-retry cases.

## Later UI phase

Wire the desk, operator, store and owner views and verify print and mobile flows. Reaper scheduling beyond the existing offer still needs agreed pricing and crew rules.

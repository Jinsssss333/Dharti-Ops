# Dharti Ops · Remaining backend work

The operations and finance changes merged into `dev` at `cf46273` in PR #2. Dispatch availability merged at `80a439d`. The checks below cover this backend branch with migrations 001–006. See the [setup guide](../README.md) and [API contracts](04-contracts.md).

## Integrated and verified locally

- [x] Confirm the six routes below are registered and exercised through HTTP. Migration 005 supplies the store and finance additions.

| Area | Routes under /api |
|---|---|
| Field breakdown | POST /segments/:id/breakdown |
| Store and maintenance | GET /store · POST /repairs/:id/resolve |
| Tool rentals | POST /rentals · POST /rentals/:id/return |
| Finance | GET /reports/owner |

- [x] Run `npm ci` and `npm run build` on Node.js 24. Apply migrations through 005 on empty PostgreSQL 16, upgrade to 006, then repeat `npm run db:migrate` with no pending changes. Start the compiled API and verify HTTP 200 from `GET /api/health`.
- [x] Run `npm test` with separate application and test databases. All 41 tests passed in three suites. Tests create disposable schemas and exercise fresh migrations.

## Workflow checks

- [x] **Intake** — Find separate farmers by a shared phone number. Reject an invalid group row without saving partial tickets or notices, then accept the corrected request.
- [x] **Dispatch** — Two competing desks get one reservation and one 409. Five drills serve five simultaneous crews from twenty requests. Verify travel across dates, following commitments, override details and the 18:00 cutoff.
- [x] **Blocked starts** — Requeue a blocked or missed reservation without losing the ticket, priority or prior work. Protect active jobs and prevent duplicate delay notices.
- [x] **Disputes** — Finish 3 of 7.5 acres as disputed, confirm the difference at acceptance, then retry the original finish. Changed readings return 409. Retries preserve the meter, one invoice and its balance. An accepted partial segment can still have a paused booking.
- [x] **Breakdowns** — A forced failure on the second delay notice rolls back the repair, meter, work, assignments and notices together. Two combines harvesting 2 and 3 acres produce one ₹10,000 invoice and one linked reaper offer.
- [x] **Collections** — Four engine hours less one excluded hour cost ₹3,000. Retrying a ₹1,000 payment leaves ₹2,000 due in both the invoice and village report.
- [x] **Rentals** — A cracked tool returned three days late with ₹250 damage produces a ₹750 deposit refund and ₹900 late fees separately.
- [x] **Guides** — Document live startup, job function signatures, operator availability and travel updates.

## Shared environment sign-off

- [ ] Verify actual equipment, operator availability and all 25 directed travel times with the team. Missing pairs default to 45 minutes. See the [dispatch guide](../server/src/modules/dispatch/README.md).
- [ ] Apply migrations through 006 in the shared installation, verify health and run an authorized booking with the team. Record its ticket and assignment ID for the handoff.

React and localization remain deferred under the [backend kickoff](BACKEND-KICKOFF.md).

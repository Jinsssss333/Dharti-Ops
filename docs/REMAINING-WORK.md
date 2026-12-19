# Dharti Ops · Remaining backend work

Reviewed 19 December 2026 against `dev` at `1cd418b`. Use the [backend kickoff](BACKEND-KICKOFF.md) for scope and the [API contracts](04-contracts.md) for request and response fields.

**Start with integration.** At review time, `dev` had 28 of its 34 planned endpoints. Developer 3 already has the six missing routes and nine additional setup and finance routes in local commit `bc74c39` on `feature/operations-finance`. That branch still needs publishing. Coordinate with Developer 3 before starting overlapping work.

## 1. Bring the completed work into dev

- [ ] **Developer 3** — Publish the operations and finance feature branch and open a pull request targeting `dev`. Include migration 005 and its tests. Verify these six routes after merging.

| Area | Routes under /api |
|---|---|
| Field breakdown | POST /segments/:id/breakdown |
| Store and maintenance | GET /store · POST /repairs/:id/resolve |
| Tool rentals | POST /rentals · POST /rentals/:id/return |
| Finance | GET /reports/owner |

- [ ] **Developer 1** — Run `npm ci`, `npm run db:migrate` and `npm run build`. Run migrations a second time and confirm there are no pending changes. Start the server and check `GET /api/health` returns 200.
- [ ] **Developers 2 and 3** — Verify the breakdown endpoint calls `interruptCrew` in the same transaction. A failure should roll back the repair, meter update, reservation changes and notices together.

## 2. Fix the remaining behaviour

| Owner | Priority | Problem and acceptance check |
|---|---|---|
| Developer 2 | High | **Blocked start.** If an earlier job overruns, Start returns 409 CREW_BUSY and the rain endpoint rejects the elapsed slot. Allow safe requeue of an unstarted reservation. Preserve ticket, priority and prior work, protect ACTIVE jobs and send one delay notice on retries. |
| Developer 3 | High | **Dispute retry.** Submit 3 acres against a 7.5-acre estimate as DISPUTED. Accept later with variance confirmation. Retrying the original finish currently returns 409. Preserve original inputs so an identical retry succeeds, changed readings fail and only one invoice exists. |
| Developer 3 | Medium | **Acceptance response.** Return the segment decision from POST /segments/:id/accept alongside booking status and invoice ID. An accepted partial segment can still belong to a paused booking. |
| Developer 2 | Medium | **Availability near closing.** At 17:50 a crew needing 15 minutes of travel cannot start work by 18:00. Align free counts with reachable slots or label idle counts clearly. Add tests for drill matching, cross-day travel and override history. |
| Developer 1 | Medium | **Documentation.** Align startup instructions with the live clock and empty database. Reconcile the internal job function signatures with the implementation. Record how the team updates operator availability and zone travel times. |

See the [dispatch checklist](DEVELOPER-2-CHECKLIST.md) and [dispatch setup guide](../server/src/modules/dispatch/README.md) for details.

## 3. Sign off together

- [ ] **Developer 1** — Confirm real fleet, operator and travel records are configured. Missing travel pairs default to 45 minutes. Verify a shared phone can identify separate farmers and invalid group rows leave no partial tickets.
- [ ] **Developer 2** — Confirm competing requests for one crew produce one reservation and one 409. Verify five drills can serve five simultaneous crews from twenty eligible requests.
- [ ] **Developer 3** — Check four meter hours minus one excluded hour produces ₹3,000. Retry a ₹1,000 payment and verify ₹2,000 remains due. Reconcile the village total.
- [ ] **Developers 2 and 3** — Check a harvest split across two machines at 2 + 3 acres produces one ₹10,000 bill and one linked reaper offer. Verify a cracked tool returned three days late with ₹250 damage shows ₹750 refund and ₹900 late fees separately.
- [ ] **All** — Run `npm test` with a separate test database. Verify the shared environment with an authorized booking before marking the handoff complete.

The development baseline passed 25 tests. The local feature passed 29. Rerun after merging and adding regression tests. Keep test records in isolated schemas. React and localization are deferred.

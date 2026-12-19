# Dharti Ops · Backend kickoff for three developers

Open this file first. It supersedes the four-person ownership and UI tasks in the reference documents. Use Node.js, TypeScript, Express and PostgreSQL with pg. Validate the first journey through HTTP requests or Supertest.

| Developer | Owns | First handoff |
|---|---|---|
| 1 · Foundation and intake | Express setup, database pool and migration runner, shared clock and error format, intake API, booking creation and English message outbox. Owns migration 001. | Health endpoint, registered farmer and field, one real queued booking ID. |
| 2 · Dispatch | Fleet and operator availability, transactional crew reservation, conflict response, travel and recovery. Owns migration 002. | Reserve developer 1's ticket and pass the assignment ID to developer 3. |
| 3 · Field work and finance | Start and finish jobs, meter and downtime validation, invoice creation, partial payments and dues. Owns migrations 003 and 004. | Accept an assignment and return the resulting invoice ID. Record payment and fetch the balance. |

Developer 1 registers the routes and owns shared files. Developer 2 exposes calendar locks and assignment lifecycle helpers. Developer 3 closes an assignment and issues its invoice in the same transaction using the shared connection. Keep the original API paths and database names for fields and tables.

## First integration

1. Run the migrations on a dedicated local database, then start the API. Register the fleet and operators and configure travel times.
2. Create a missed-call request, link a saved field and create a queued rotavator booking.
3. Reserve a tractor, rotavator and operator. Confirm a competing request for the same slot returns 409.
4. Start at meter 120 and finish at 124 with 60 minutes of excluded engine-running downtime. Verify four engine hours and a ₹3,000 invoice for three billable hours.
5. Collect ₹1,000 cash. Fetch the invoice again and verify ₹2,000 outstanding. Retry the payment with the same key and verify the balance stays the same.

Use real records and the system clock. Start empty and register villages, farmers and fields as information becomes available. The example figures above describe the billing calculation. The prototype fixtures and generated Rain Rush queue in the reference documents are retired. Dispatch should use actual queued bookings.

The API includes rain and recovery, diesel and photo evidence, tool returns and owner reports. Apply migrations through 006 before integration. React work is deferred for this phase. See [remaining work](REMAINING-WORK.md) for shared-environment checks.

## Reference files

- [Architecture](01-architecture.md) covers the stack, server directories and runtime.
- [Database](02-database.md) covers the tables, migrations and reservation lock order.
- [API contracts](04-contracts.md) covers routes, payloads and cross-module calls.
- [Workflows](03-workflows.md) covers business rules and expected totals.

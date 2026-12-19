# Dharti Ops backend

Teammate 1 owns the API setup, PostgreSQL connection, migration runner, shared clock and errors, farmer and field records, incoming requests, bookings and English message previews.

## Start in Ubuntu WSL

Use Node.js 24 and PostgreSQL. On a new installation, create an empty application database and a separate test database. Run these commands from the repository root.

```sh
nvm use
pg_isready
createdb dharti_ops
createdb dharti_test
cp .env.example .env
npm ci
npm run db:migrate
npm run build
npm start
```

The example environment connects through the PostgreSQL socket as your WSL user. If you use a separate login, set `DATABASE_URL` and `TEST_DATABASE_URL` in the ignored `.env` file. For an existing installation, keep your credentials and point the application at an empty database or a database containing your own records. Remove the old `DEMO_MODE` and `DEMO_START` settings. Changing databases preserves the old records separately.

Use `GET /api/health` at `http://127.0.0.1:5000` to check the running server and PostgreSQL. If it returns HTTP 503 with `db: true`, the server can reach PostgreSQL but a required table or view is missing. Check the configured database and run `npm run db:migrate`. Migrations run in filename order and record successful applications. They create tables without populating business records.

The API uses the system clock and returns timestamps with UTC offsets.

## Entering the first booking

| Action | API | Required information |
|---|---|---|
| Record a call | `POST /api/requests` | `source` and `phone`. A missed call can stay open until the farmer is identified. |
| Register a village | `POST /api/villages` | `name` and `zone` from SAN, DEP, MHO, HAT or RAU. Include the local acres-per-bigha `factor` as a decimal string only if known. |
| Find or add a farmer | `GET /api/farmers?q=...` or `POST /api/farmers` | Search by name or phone. Verify the village for shared numbers. Creation takes `name`, `phone` and `village_id`. |
| Register a field | `POST /api/fields` | `farmer_id`, `village_id`, `label`, `crop`, decimal string `input_qty` and `input_unit` of ACRE or BIGHA. Use acres if the village has no factor. |
| Submit the agreement | `POST /api/requests/{id}/bookings` | Send a `rows` array with `farmer_id`, `field_id`, `service`, `window_start_at` and `window_end_at` using ISO timestamps with offsets. |
| Read the receipt | `GET /api/outbox?booking_id=...` | Use the booking ID from the response. The outbox holds text previews only. |

A normal request creates one booking. A GROUP request can include up to 20 rows with optional `agreed_rate_p` in integer paise. The rate defaults are ₹1,000 per hour for ROTAVATOR, ₹900 per acre for DRILL and ₹2,000 per acre for HARVEST. REAPER creates an offer pending consent and terms.

Give Teammate 2 the **booking ID**, ticket and requested time window from the same database. A queued ticket acknowledges the request. Dispatch confirms a slot when it reserves all required resources. Each teammate's local PostgreSQL database has its own IDs.

If the booking response is lost, use `GET /api/requests?id={request_id}` and inspect the request's `bookings` array to recover the saved tickets. Use `GET /api/requests?state=LINKED` to list linked requests. For a group submission, check the `fields` object of a validation error for all affected row numbers. The first row has index zero.

## Field operations and finance

The integration branch includes the dispatch schema in migration 002 and the shared calendar locks. Teammate 2 should reuse these when adding the scheduling endpoints. Until dispatch supplies a confirmed assignment, an intake booking stays queued.

Use the assignment ID with `POST /api/assignments/{id}/start`. Upload field evidence to `POST /api/media` using the multipart field `photo`. Files go to `UPLOAD_DIR` or the local uploads folder. Submit measurements to `POST /api/segments/{id}/finish`. Accepted work returns an invoice ID. Read it at `GET /api/invoices/{id}` and record receipts at `POST /api/invoices/{id}/payments`. Reuse the same payment key on retries. See [API contracts](docs/04-contracts.md) for payloads.

## Run the integration checks

Run `npm test` with both databases reachable. The runner compares their identities before writing and refuses to run if they match. Vitest creates a temporary schema per test file in the test database, runs the actual migrations, then removes that schema. The test user needs permission to create schemas. Checks use an ephemeral local HTTP port and empty business tables.

The planning documents in `docs/` describe the original prototype scenarios. This branch runs with user-entered data. The seed command, simulated clock and Rain Rush data generator have been retired.

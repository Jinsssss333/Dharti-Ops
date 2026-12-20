# Dharti Ops

Dharti Ops helps farm machinery rental teams coordinate work across villages. Staff take a farmer’s request, reserve equipment and an operator, record work in the field, and track the invoice until it is paid.

The app uses a static HTML, CSS and JavaScript frontend, a Node.js 24 and Express API written in TypeScript, and PostgreSQL. One server serves the website and API.

## Using the app

After starting the server, open [Dharti Ops](http://127.0.0.1:5000/). Visitors see the public [About page](http://127.0.0.1:5000/about). **Staff sign in** opens the [login page](http://127.0.0.1:5000/login). Signed-in staff go directly to their dashboard. Farmers contact the desk to book equipment.

| Workspace | What staff can do |
| --- | --- |
| Desk & Booking | Log calls, find farmers and fields, queue tickets and review recent requests. |
| Dispatch Board | Check availability, match crews, confirm time slots and reschedule work after rain. |
| Field Operator | Start assigned jobs, record meter readings and diesel, attach photos and capture farmer approval or disputes. |
| Store & Mechanic | Register equipment, issue tools, inspect returns, manage parts and record repairs. |
| Billing & Owner | Record cash and UPI payments, track Mandi Khata balances and review machine earnings. |
| Team & access | Create staff accounts, link field operators to logins and review access requests. |

The owner, desk manager, field operator and store mechanic roles determine which workspaces and actions are available. See [staff access](docs/staff-access.md) and the [API contracts](docs/04-contracts.md).

The [problem statement checklist](docs/PROBLEM-STATEMENT-CHECKLIST.md) maps the five-page rental brief to working screens, tested scenarios, configuration and open items.

## First installation in Ubuntu WSL

Use Node.js 24 and PostgreSQL. The example configuration uses the local WSL socket. For TCP, set `DATABASE_URL` and `TEST_DATABASE_URL` after copying the environment file and before migrating. On a new installation, create an empty application database and a separate test database. Run these commands from the repository root.

```sh
nvm use
pg_isready
createdb dharti_ops
createdb dharti_test
cp -n .env.example .env
# Check the database settings in .env before continuing.
npm ci
npm run db:migrate
npm run build
npm start
```

## Running an existing checkout

Keep your existing `.env` and databases. Run `npm ci` if the lockfile changed. Remove any legacy `DEMO_MODE` and `DEMO_START` settings. From the repository root, start the development server with automatic restarts.

```sh
nvm use
pg_isready
npm run db:migrate
npm run dev
```

Use `GET /api/health` at `http://127.0.0.1:5000` to check the running server and PostgreSQL. If it returns HTTP 503 with `db: true`, the server can reach PostgreSQL but a required table, view or column is missing. Check the configured database and run `npm run db:migrate`. Migrations run in filename order and record successful applications. They create tables without populating business records.

The API uses the system clock and returns timestamps with UTC offsets. The booking and dispatch screens use India Standard Time (IST).

## First sign-in

Open [local sign-in](http://127.0.0.1:5000/login) from the host computer. Create the first owner with a real email or phone and a password of at least ten characters. No default staff accounts are installed. Owners can register equipment in Store and operators in Dispatch, then create linked logins in Team. The first-owner route closes after setup. Complete setup before exposing the server through a proxy.

The browser handles the session cookie and the `X-Dharti: 1` write header. See [staff access and upgrades](docs/staff-access.md) before using an API client.

## Entering the first booking

1. In **Desk & Booking**, search for the farmer by name or phone. Verify the village if several farmers share a number. Add missing records under **Village & farmer setup**.
2. Start a manual ticket or convert an open call. Selecting a farmer with one saved field automatically uses that field. If several fields are saved, choose the correct one. If none are saved, use **Add field**.
3. Choose the service and requested time window, check the acreage and rate, then select **Queue ticket**.
4. Open **Dispatch Board** to review and confirm the proposed machine, operator and slot. A queued ticket is still awaiting a reservation.

### Booking API reference

| Action | API | Required information |
|---|---|---|
| Record a call | `POST /api/requests` | `source` and `phone`. A missed call can stay open until the farmer is identified. |
| Register a village | `POST /api/villages` | `name` and `zone` from SAN, DEP, MHO, HAT or RAU. Include the local acres-per-bigha `factor` as a decimal string only if known. |
| Find or add a farmer | `GET /api/farmers?q=...` or `POST /api/farmers` | Search by name or phone. Verify the village for shared numbers. Creation takes `name`, `phone` and `village_id`. |
| Register a field | `POST /api/fields` | `farmer_id`, `village_id`, `label`, `crop`, decimal string `input_qty` and `input_unit` of ACRE or BIGHA. Use acres if the village has no factor. |
| Submit the agreement | `POST /api/requests/{id}/bookings` | Send a `rows` array with `farmer_id`, `field_id`, `service`, `window_start_at` and `window_end_at` using ISO timestamps with offsets. |
| Read the receipt | `GET /api/outbox?booking_id=...` | Use the booking ID from the response. The outbox holds text previews only. |

A normal request creates one booking. A GROUP request can include up to 20 rows with optional `agreed_rate_p` in integer paise. The rate defaults are ₹1,000 per hour for ROTAVATOR, ₹900 per acre for DRILL and ₹2,000 per acre for HARVEST. REAPER creates an offer pending consent and terms.

Keep the **booking ID**, ticket and requested time window for dispatch. A queued ticket acknowledges the request. Dispatch confirms a slot when it reserves all required resources. Each teammate's local PostgreSQL database has its own IDs.

If the booking response is lost, use `GET /api/requests?id={request_id}` and inspect the request's `bookings` array to recover the saved tickets. Use `GET /api/requests?state=LINKED` to list linked requests. For a group submission, check the `fields` object of a validation error for all affected row numbers. The first row has index zero.

## Dispatch and recovery

Register the fleet and operators with `POST /api/assets` and `POST /api/operators`. Configure travel times and review availability using the [dispatch guide](server/src/modules/dispatch/README.md).

**Optional scenario setup for a disposable database only.** The fleet command writes numbered equipment and operator records to the configured application database. Skip this step when working with real records.

For the fleet specified in the brief, run `npm run db:fleet -- SAN` after migration, replacing SAN with the home zone. Use `npm run db:fleet -- SAN --rain-rush` **on first import** for the two-operators-away scenario. The command fills missing quantities up to 8 tractors, 5 drills, 2 combines, 2 straw reapers and 10 operators. It preserves existing rows, including availability. Repeating it does not change an existing schedule or toggle a previously imported roster.

New operators have numbered names and zero wages. Before starting work, update names, wages and availability under Dispatch → View equipment and operators. These records do not create logins. Imported equipment starts at meter zero without service targets. Verify the actual opening readings before use. Register rotavators, pumps and sprayers separately in Store. The brief gives no quantity for them.

1. Check the queue with `GET /api/dispatch?day=YYYY-MM-DD` for the India date.
2. Send `booking_ids`, `minutes` and `earliest_at` to `POST /api/dispatch/preview`.
3. Send the same input with the returned `proposals` and `preview_token` to `POST /api/dispatch/confirm`. Preview again after a 409. Keep the returned assignment IDs for field work.

Use `POST /api/dispatch/rain` to reschedule future reservations or a single blocked or missed start. After a breakdown, inspect `GET /api/recovery` for affected tickets and remaining work.

## Field operations and finance

Use the assignment ID with `POST /api/assignments/{id}/start`. Upload field evidence to `POST /api/media` using the multipart field `photo`. Files go to `UPLOAD_DIR` or the local uploads folder. Record diesel at `POST /api/segments/{id}/diesel`. Report a breakdown at `POST /api/segments/{id}/breakdown` or submit final measurements to `POST /api/segments/{id}/finish`. Resolve a dispute with `POST /api/segments/{id}/accept`. The response shows the segment decision and booking status separately. A completed booking returns an invoice ID. Read it at `GET /api/invoices/{id}` and record receipts at `POST /api/invoices/{id}/payments`. Reuse the same payment key on retries. See [API contracts](docs/04-contracts.md) for payloads.

## Run the integration checks

Run `npm test` with both databases reachable. The runner compares their identities before writing and refuses to run if they match. Vitest creates a temporary schema per test file in the test database, runs the actual migrations, then removes that schema. The test user needs permission to create schemas. Checks use an ephemeral local HTTP port. Intake checks start with empty tables. Dispatch and field tests create temporary records in isolated schemas.

The planning documents in `docs/` describe the original prototype scenarios. This branch runs with user-entered data. The seed command, simulated clock and Rain Rush data generator have been retired.

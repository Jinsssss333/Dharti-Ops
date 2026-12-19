# Dharti Ops backend

Dharti Ops tracks farm machinery work from a phone request to payment. Teammate 1 owns the Express application and shared PostgreSQL code, intake migration, booking creation, and English message previews.

## Start in Ubuntu WSL

Use Node.js 24 and a running PostgreSQL server. The example environment connects over the local PostgreSQL socket as your WSL user. Set `DATABASE_URL` if you use a separate PostgreSQL login.

```sh
nvm use
pg_isready
createdb dharti_demo
cp .env.example .env
npm ci
npm run db:migrate
npm run db:seed
npm run build
npm start
```

Create the database and copy the environment file on first setup. The API defaults to `127.0.0.1:5000`. Check `GET /api/health` for `ok: true` and `db: true`. Migrations run in filename order and the runner records completed files. Demo seeding can be rerun without resetting bookings.

## Booking handoff

1. Search for a seeded farmer with `GET /api/farmers?q=0000000001` and take the farmer ID and saved field ID from the response.
2. Send `POST /api/requests` with `{"source":"MISSED","phone":"0000000001"}`. Save the request ID.
3. Send `POST /api/requests/{request_id}/bookings` with one row containing the saved `farmer_id`, `field_id`, `service: "ROTAVATOR"` and ISO timestamps for `window_start_at` and `window_end_at`. For the demo clock, a sample window is 08:00–18:00 IST on 19 June 2026.
4. Check the `201` response for the booking ID, ticket, `QUEUED` status and rate of `100000` paise per hour. Read the English preview via `GET /api/outbox?booking_id={booking_id}`.
5. Give Teammate 2 the **booking ID**, ticket and window. On the same database, dispatch can reserve a tractor, rotavator and operator for that booking. The dispatch assignment ID is the next handoff to field operations.

A queue ticket acknowledges the request. Dispatch confirms the time once it has reserved all three resources.

## Run the integration tests

Create a dedicated test database once. The example environment sets `TEST_DATABASE_URL=postgresql:///dharti_test?host=/var/run/postgresql`. Add this setting to an existing `.env` or supply your own test connection URL.

```sh
createdb dharti_test
npm test
```

Both databases must be reachable. The test runner checks their identities before writing and refuses to run if they match. Vitest creates a temporary schema per test file in the test database, runs the real migrations and seeds, and removes that schema afterward. The test user needs permission to create schemas. The API runs on an ephemeral local port with a fixed demo clock.

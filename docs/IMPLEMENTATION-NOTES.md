# Dharti Ops implementation notes

These notes cover the responsive frontend, village maps, and exports. For backend workflow checks and shared environment sign-off, see [Remaining backend work](REMAINING-WORK.md).

## What changed

- The Express server serves the Dharti Ops web app and its API from the same address. The five workspaces cover bookings, dispatch, field jobs, store and repairs, and billing. They use PostgreSQL records and show loading, empty and error states.
- The refined laptop and phone designs are preserved under [screens](../screens/). The [runnable frontend](../client/) adapts them to the available screen width.
- Desk & Booking guides staff through adding a village, a farmer and a field before the first booking. Users can open a Google Maps preview by village name and district, or save exact coordinates for a village. Map previews need internet access and do not change dispatch travel times.
- CSV downloads cover villages, bookings, invoices and outstanding balances. Billing also offers downloadable PDF receipts and owner reports. The PDFs are image-based, so their text cannot be selected or read by a screen reader. The corresponding on-screen data and CSV exports provide text.
- Migration 007 adds optional village district and coordinate fields. Apply `npm run db:migrate` before starting the updated app. The [API contracts](04-contracts.md) describe how to save or clear a location.

## Run and verify locally

Run `npm run dev` from the repository root with PostgreSQL running. Open the address printed by the server. This Mac uses port 5167 because macOS Control Center occupies port 5000. See the [setup guide](../README.md) for database configuration.

Browser checks covered the five workspaces, the 360px phone layout, a booking through dispatch and billing, tool checkout and return, village map preview, and direct report PDF download. The TypeScript build and all 42 integration tests passed. The integration tests used a separate PostgreSQL test database.

## Still to do

- Verify the shared installation with the team's villages, fleet, operators and directed travel times. Apply migration 007 there and run an authorized booking through dispatch, field work and payment.
- Add frontend controls for bulk group bookings and advanced fleet management. Confirm camera uploads and receipt printing on a physical phone.
- Provide searchable, screen-reader-friendly text in the exported PDFs. Conduct an accessibility and first-use review with intended users.
- Chatbot integration is deferred to a later phase.

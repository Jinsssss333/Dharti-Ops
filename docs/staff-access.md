# Dharti Ops staff access and workflow

## Run locally

Run `npm ci`, `npm run db:migrate`, `npm run build` and `npm start` in the WSL checkout with Node 24 and PostgreSQL. Open [login](http://127.0.0.1:5000/login). Migrations 008–011 add staff access, audit records, Khata fields and access requests without creating accounts or business records.

Use the host computer for initial owner setup. The server checks the connection's loopback address. Set up the owner before adding a reverse proxy because a local proxy can also connect through loopback. Keep the default loopback binding for local use. If deploying behind HTTPS, set `COOKIE_SECURE=true`. Sessions expire after 12 hours. Restarting the Node process rotates its signing key and requires staff to sign in again.

## Permissions

| Role | Allowed work |
| --- | --- |
| Owner | All workspaces, staff accounts, audit history, exports, queue overrides, payroll, instalments and subsidy claims |
| Desk manager | Calls, farmer and field registration, queue, dispatch, rain delay, dispute acceptance, payments and credit |
| Field operator | Own assignments and their rental contacts, start and finish readings, fuel, photos, farmer sign-off and breakdowns |
| Store mechanic | Equipment availability, loans, returns, parts and repairs |

Register operators in Dispatch before linking them in Team. Each field login needs a unique operator. Use the account button in the header to change a password or sign out. Changes to another user's permissions or password revoke that user's sessions immediately. An owner cannot edit their own privileges.

In **Team & access → Staff directory**, the owner can select **Edit access** and choose another account by name, role and login. The editor previews what the selected role allows. It also supports linking an unused operator, enabling or disabling the account, and resetting a password. Access follows the four roles above. Disabling a field account preserves its operator link.

## Inbox and access requests

1. Staff open the bell in the top bar, choose **Request access** and describe the task they need to complete. One request per account can await review at a time. Current permissions remain in effect.
2. Owners open the bell and select a pending request. This opens that person's **Edit access** dialog in Team & access. Check the person's name and login, the request and the role preview.
3. Choose a different role and **Approve role change**, or **Decline request** to leave the account unchanged. Each account has one role. Approval replaces the previous permissions and revokes the staff member's sessions. Grant Owner only if the person needs full administrative access.
4. Staff see the result in their own inbox, after signing back in if approved. Requests and decisions also appear in owner audit history.

The bell checks for updates every 30 seconds while the page is visible and the inbox is closed. Opening the inbox refreshes it. Pending reviews stay above the latest 20 events. The browser remembers the last viewed time per account. Notifications include open missed calls and disputes for Desk and Owner, open repairs for Store and Owner, and assignments for the linked operator.

## API access

All paths below are relative to `/api`. Use the same host for login and requests. Keep the HTTP-only session cookie in a cookie jar. Send `X-Dharti: 1` with each write except the provider webhook. Use JSON unless uploading photos or forwarding provider form data. A 401 requires sign-in. A 403 means the request lacks permission or the required header.

- `GET /auth/status` returns setup and loopback status. Use `POST /auth/setup` once with name, login and password. The login is an email or phone. Passwords must be at least 10 characters and at most 72 UTF-8 bytes.
- `POST /auth/login` takes login and password. Use `GET /auth/me`, `PATCH /auth/password` with current and password, and `POST /auth/logout`.
- Owners use `GET /users`, `POST /users` and `PATCH /users/:id`. Supply role and operator_id when linking an operator. Deactivate a user with active set to false.
- `GET /inbox` returns scoped activity and access requests. Staff send `POST /access-requests` with a description of up to 500 characters. Only the session determines the requester. Owners can pass `request_id` with an approved role change to `PATCH /users/:id` or send `POST /access-requests/:id/decline` with `user_id`. A stale or mismatched decision returns 409.
- `GET /audit` returns the latest 50 changes. Pass the last ID as the before query parameter for the next page. Triggers capture changes inside the business transaction. Snapshots omit password hashes, signatures and raw breakdown payloads. The log rejects updates, deletion and truncation. Database administrators still control the schema.

## Operations

- **Calls** — Log real calls in Desk. The manual call route `POST /inbox/simulate-call` records a staff-supplied request. Shared phone numbers show separate matches. Verify the farmer before creating a ticket. The browser may process dictation online. Ask for consent or type notes.
- **Provider integration** — `POST /inbox/webhook` is disabled without a private `CALL_WEBHOOK_SECRET` of at least 32 characters. Use a trusted adapter to verify provider signatures and forward one terminal event per call with an Authorization Bearer token. Send CallSid, From and CallStatus as JSON or form data. The adapter can also send call_id, phone and status. Duplicate deliveries reuse the saved request. Refresh Desk to see incoming requests. No provider subscription or outgoing messaging is connected.
- **Dispatch** — `POST /dispatch/auto-match` uses the preview contract. It prefers the earliest valid start and breaks ties by travel time. Confirm with the normal preview token. Only owners can override FIFO with at least ten characters of explanation. The server supplies the signed-in actor. `POST /dispatch/rain-shift` takes day, village_id and assignment_ids. The full future reservation set must still match. It rolls back the group if any job cannot be rebooked for the next day.
- **Field evidence** — Operators request `GET /jobs?day=YYYY-MM-DD`. Finish and breakdown accept an optional PNG signature data URL. A meter increase over 18 hours requires supervisor_note. The note records an explanation and does not authenticate a second supervisor. Disputes hold invoicing until a desk manager or owner accepts with a note.
- **Billing** — Cash and UPI record payments. UPI requires a unique 12-digit reference. Configure UPI_ID and optionally UPI_NAME to display a locally generated payment QR. Staff must still verify the transfer. `POST /invoices/:id/khata` takes due_on. `POST /invoices/:id/reminder` logs a reminder already given. Neither operation collects money. Payroll uses accepted meter hours less excluded minutes, valued at the wage captured at start and recognized on acceptance.
- **Store** — Print serial tags from `GET /tools/:id/qr`. Use a keyboard-style scanner or enter a serial in Store. Service alerts use registered meter targets. Low stock uses each part's reorder level.
- **Desk tools** — Ctrl+K searches permitted features only. Search for farmers and plots within the booking ticket. Add actions come first and retain the ticket while the new record is saved. The zone summary uses `GET /map` for travel estimates, fleet states and village balances. Missing travel pairs use 45 minutes.
- **Rental map** — Owners see allocations in Desk. Field operators see their assignments for the selected date under My Jobs. `GET /rental-map` groups active work and unexpired reservations by farmer and field village. Owners also see tools on loan by the borrower's village. Pins are positioned by dispatch zone on an offline schematic. Select one to recheck access with `?zone=SAN` or another zone, view equipment and call a farmer. Google Maps opens saved village coordinates or a name search. The map does not track GPS. With no allocations, the owner sees a labeled, dismissible sample. Sample contacts cannot be called and create no database records.
- **Help** — `POST /copilot/parse-booking` and `POST /copilot/query` accept text. Drafts match saved farmer, village and field records, recognize today or tomorrow and morning or afternoon, and preview one hour. Reports cover overdue tools, village dues and owner diesel costs. No model key is needed and no booking is saved until staff submit it.

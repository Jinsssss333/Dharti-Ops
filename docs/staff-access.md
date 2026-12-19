# Dharti Ops staff access and workflow

## Run locally

Run `npm ci`, `npm run db:migrate`, `npm run build` and `npm start` in the WSL checkout with Node 24 and PostgreSQL. Open [login](http://127.0.0.1:5000/login). Migrations 008–011 add staff access, audit records and Khata fields without creating accounts or business records.

Use the host computer for initial owner setup. The server checks the connection's loopback address. Set up the owner before adding a reverse proxy because a local proxy can also connect through loopback. Keep the default loopback binding for local use. If deploying behind HTTPS, set `COOKIE_SECURE=true`. Sessions expire after 12 hours. Restarting the Node process rotates its signing key and requires staff to sign in again.

## Permissions

| Role | Allowed work |
| --- | --- |
| Owner | All workspaces, staff accounts, audit history, exports, queue overrides, payroll, instalments and subsidy claims |
| Admin | Desk and store operations, plus individual access decisions explicitly delegated by an owner |
| Desk manager | Calls, farmer and field registration, queue, dispatch, rain delay, dispute acceptance, payments and credit |
| Field operator | Own assignments, start and finish readings, fuel, photos, farmer sign-off and breakdowns |
| Store mechanic | Equipment availability, loans, returns, parts and repairs |

Register operators in Dispatch before linking them in Team. Each field login needs a unique operator. Use the account button in the header to change a password or sign out. Changing a staff account, including its role or password, revokes its sessions. Changing role defaults or individual permissions takes effect on the next API request. The open app checks for updates every 30 seconds and when it becomes visible.

### Managing access

1. Run `npm run db:migrate` before starting the updated server. Migration 011 preserves staff and seeds the roles above. No admin is created. Only owners can assign Admin or Owner, change accounts, edit role templates, or override queue priority.
2. In **Team → Roles & permissions**, create a named role or edit an existing template. Editing affects everyone using that role. Owner access is fixed. Under **Admin delegation**, select which permissions admins may grant or restrict for ordinary employees. Delegation starts empty and applies to all admins. Removing delegation prevents future edits and leaves existing grants in place.
3. In **Team → Employees**, select a person. Allow and Deny replace the role default for that permission. Inherit removes the override. Reset restores the editable defaults after saving. Duration applies to changes only. Each new override replaces the previous one. Expiry restores the current role default. Individual overrides persist across role changes, so review them when reassigning staff.
4. Staff use **My access → Requests** to request one permission with a reason and duration. An owner or delegated admin opens **Requests** to approve, change the duration, or reject with a note. Requests and decisions appear in the app. A temporary grant starts at approval. Use **Temporary access** to review current expiries and **Activity history** for the audit trail.

Workspace views and actions are separate. For a collector, grant both `invoices.view` and `payments.collect`. For payroll, grant `reports.view` and `payroll.view`. For field completion, use a linked Field Operator with job viewing, photo upload and finish permissions. View all jobs grants read access across operators. Field writes remain scoped to the linked operator except for owners. Only delegate full audit history to trusted reviewers because it contains business and staff snapshots. CSV and report downloads are generated in the browser. The export permission controls those buttons, and cannot prevent copying data a user can already read.

## API access

All paths below are relative to `/api`. Use the same host for login and requests. Keep the HTTP-only session cookie in a cookie jar. Send `X-Dharti: 1` with each write except the provider webhook. Use JSON unless uploading photos or forwarding provider form data. A 401 requires sign-in. A 403 means the request lacks permission or the required header.

- `GET /auth/status` returns setup and loopback status. Use `POST /auth/setup` once with name, login and password. The login is an email or phone. Passwords must be at least 10 characters and at most 72 UTF-8 bytes.
- `POST /auth/login` takes login and password. Use `GET /auth/me`, `PATCH /auth/password` with current and password, and `POST /auth/logout`.
- Owners use `GET /users`, `POST /users` and `PATCH /users/:id`. Supply role and operator_id when linking an operator. Deactivate a user with active set to false.
- `GET /access` returns the permission catalog, visible requests, current overrides and management templates. Owners save templates with `PUT /access/roles` and replace admin delegation with `PUT /access/delegation`. Managers apply a batch of overrides with `PUT /access/users/:id`. Use `POST /access/requests` and `POST /access/requests/:id/review` for requests and decisions. A null duration means permanent.
- `GET /audit` returns the latest 50 changes. Pass the last ID as the before query parameter for the next page. Triggers capture changes inside the business transaction. Snapshots omit password hashes, signatures and raw breakdown payloads. The log rejects updates, deletion and truncation. Database administrators still control the schema.

## Operations

- **Calls** — Log real calls in Desk. The manual call route `POST /inbox/simulate-call` records a staff-supplied request. Shared phone numbers show separate matches. Verify the farmer before creating a ticket. The browser may process dictation online. Ask for consent or type notes.
- **Provider integration** — `POST /inbox/webhook` is disabled without a private `CALL_WEBHOOK_SECRET` of at least 32 characters. Use a trusted adapter to verify provider signatures and forward one terminal event per call with an Authorization Bearer token. Send CallSid, From and CallStatus as JSON or form data. The adapter can also send call_id, phone and status. Duplicate deliveries reuse the saved request. Refresh Desk to see incoming requests. No provider subscription or outgoing messaging is connected.
- **Dispatch** — `POST /dispatch/auto-match` uses the preview contract. It prefers the earliest valid start and breaks ties by travel time. Confirm with the normal preview token. Only owners can override FIFO with at least ten characters of explanation. The server supplies the signed-in actor. `POST /dispatch/rain-shift` takes day, village_id and assignment_ids. The full future reservation set must still match. It rolls back the group if any job cannot be rebooked for the next day.
- **Field evidence** — Operators request `GET /jobs?day=YYYY-MM-DD`. Finish and breakdown accept an optional PNG signature data URL. A meter increase over 18 hours requires supervisor_note. The note records an explanation and does not authenticate a second supervisor. Disputes hold invoicing until a desk manager or owner accepts with a note.
- **Billing** — Cash and UPI record payments. UPI requires a unique 12-digit reference. Configure UPI_ID and optionally UPI_NAME to display a locally generated payment QR. Staff must still verify the transfer. `POST /invoices/:id/khata` takes due_on. `POST /invoices/:id/reminder` logs a reminder already given. Neither operation collects money. Payroll uses accepted meter hours less excluded minutes, valued at the wage captured at start and recognized on acceptance.
- **Store** — Print serial tags from `GET /tools/:id/qr`. Use a keyboard-style scanner or enter a serial in Store. Service alerts use registered meter targets. Low stock uses each part's reorder level.
- **Desk tools** — Ctrl+K searches authorized directories. `GET /map` groups saved villages by zone and estimates travel from the last job zone or home base. Missing travel pairs use 45 minutes. This diagram has no GPS feed. `POST /copilot/parse-booking` and `POST /copilot/query` accept a text field. Drafts match saved farmer, village and field records, recognize today or tomorrow and morning or afternoon, and preview one hour. Reports cover overdue tools, village dues and owner diesel costs. No model key is needed and no booking is saved until staff submit it.

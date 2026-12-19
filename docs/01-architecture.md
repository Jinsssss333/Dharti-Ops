# Dharti Ops | Architecture for the 20-hour prototype

[Start here](README.md) · [Data model](02-database.md) · [Workflows](03-workflows.md) · [API](04-contracts.md)

**Goal** — Start with a missed call. End with one paid or partially paid invoice and an owner who can explain where the balance came from. Prove that the same system can handle a five-day rush and a machine failure.

**Current scope** — Three developers share one Express API and PostgreSQL database. The application uses the system clock and starts with empty business tables. See the [backend kickoff](BACKEND-KICKOFF.md) for ownership. The diagram, client tree and UI choices below describe the proposed interface for a later phase.

## 1 · Deployment

```mermaid
flowchart TB
  subgraph Clients["React application · four role views"]
    A["Desk · requests and dispatch"]
    B["Operator · mobile job card"]
    C["Store · tools and repairs"]
    D["Owner · finances"]
  end
  A & B & C & D --> E["Express · port 5000"]
  E --> F["Built Vite files and SPA fallback"]
  E --> G["/api · Zod validation and error handling"]
  E --> H["/api/media/:id · controlled file lookup"]
  H --> I[("Local uploads directory")]
  G --> J["M1 · Intake and outbox"]
  G --> K["M2 · Dispatch and recovery"]
  G --> L["M3 · Field work and store"]
  G --> M["M4 · Invoices and reports"]
  J & K & L & M --> N[("Local PostgreSQL")]
  L --> I
```

Use one Express process and one connection pool. Shared functions can use the same transaction across modules. A single deployment keeps phone testing simple. A separate Vite dev server is useful for fast edits, with a proxy for `/api`. The proposed deployment would serve the built client from Express. Independent services would add deployment steps and complicate completion plus billing. A frontend/backend team split would put all four demos behind the same API handoff. Each member instead owns a feature across UI, API, SQL and tests.

## 2 · Technology choices

| Layer | Adopt | Implementation boundary |
|---|---|---|
| Workspace | Node.js 24, npm workspaces, TypeScript, one lockfile | Pin working dependency versions at kickoff. Only M1 changes shared dependencies. |
| Web | React, Vite, React Router | One shell. Lazy-load the four feature bundles. Keep the operator route usable at 360 px. |
| Components | Tailwind CSS, shadcn/ui, Lucide React | Bundle fonts and icons. Reuse button, alert, input, table, dialog, badge and page header. Use native tables for reports. |
| Forms and data | React Hook Form, Zod, TanStack Query | Share request schemas. Validate again in Express. Refetch on mutations and poll visible dispatch and job screens every 5 s. |
| API | Express, REST JSON, Multer for photos | Multipart upload goes to a dedicated endpoint. Use explicit /api 404 handling before the SPA fallback. |
| Persistence | PostgreSQL, pg, ordered SQL migrations | Parameterized queries. One checked-out connection per transaction. Use SQL numeric arithmetic for quantities and integer paise for money. |
| Reports | SQL views or grouped queries, Recharts if time | Tables and printable receipts first. Every metric has a drill-down to source records. |
| Checks | Vitest, Supertest, Playwright | Unit tests for rules, integration tests against a separate Postgres test DB, browser tests across two sessions. |

## 3 · Proposed repository tree

Ownership in parentheses applies to all descendants unless overridden. Keep the current documentation alongside the future application.

```text
Dharti-Ops/
├── README.md                         (M1 setup, demo and recovery)
├── package.json / package-lock.json   (M1 workspace scripts)
├── .env.example / .gitignore          (M1)
├── docs/                              (this planning pack)
├── shared/
│   ├── package.json / tsconfig.json
│   └── src/
│       ├── common.ts                  (M1 IDs, units, errors, statuses)
│       ├── intake.ts                  (M1 request/reply schemas)
│       ├── dispatch.ts                (M2)
│       ├── operations.ts              (M3)
│       └── finance.ts                 (M4)
├── client/
│   ├── package.json / vite.config.ts / index.html / tsconfig.json
│   └── src/
│       ├── main.tsx / router.tsx / styles.css         (M1)
│       ├── components/{Shell,RolePicker,PageHeader}.tsx
│       ├── components/ui/             (M1 shared primitives)
│       ├── lib/{api,query,format}.ts   (M1)
│       └── features/
│           ├── intake/                (M1 inbox, farmers, requests, messages)
│           ├── dispatch/              (M2 queue, crews, rain, recovery)
│           ├── operations/            (M3 operator, maintenance, tool desk)
│           └── finance/               (M4 receipt, collections, owner)
├── server/
│   ├── package.json / tsconfig.json
│   └── src/
│       ├── index.ts / app.ts          (M1 listen, compose routers, serve dist)
│       ├── lib/{db,errors,validate,clock}.ts (M1 transaction and HTTP helpers)
│       └── modules/
│           ├── intake/                (M1)
│           ├── dispatch/              (M2)
│           ├── operations/            (M3)
│           └── finance/               (M4)
├── database/
│   ├── migrate.ts / runner.ts            (M1 runners)
│   └── migrations/
│       ├── 001_intake.sql             (M1)
│       ├── 002_dispatch.sql           (M2)
│       ├── 003_operations.sql         (M3)
│       ├── 004_finance.sql            (M4)
│       ├── 005_store_finance.sql
│       └── 006_finish_variance.sql
├── uploads/                           (ignored, outside public files)
└── tests/
    ├── integration/{intake,dispatch,operations,finance}.test.ts
    └── e2e/{journey,rush,field,receipt}.spec.ts
```

In each client feature create an `index.ts` exporting named screens, an `api.ts` and screen files. In each server module expose `routes.ts` with a named `router`, `service.ts` for rules and `repo.ts` for SQL. Export cross-module functions from the files in [the contract](04-contracts.md). Avoid importing another module's router or calling localhost from Express.

## 4 · Runtime and ownership

1. M1 registers all routes once, initially using test fixtures or a visible “Unavailable” page for missing screens. Each member owns their feature exports. Remove test response adapters from the demo build.
2. Each action validates its request, loads authoritative data, locks relevant rows, writes results and outbox rows in one transaction, then returns the saved state. On error roll back and release the connection in a finally block.
3. M1 provides a generic message writer. M2 owns changes to crew assignments. M3 owns measurements. M4 calculates invoice lines from persisted inputs. A failed invoice must roll back the final approval, allowing a retry with the same work record.
4. Use query keys starting with `intake`, `dispatch`, `operations`, `finance`. After changes, invalidate affected prefixes. Refetch on focus elsewhere. Never optimistically label a booking confirmed or a payment collected.
5. A role selector controls navigation only. Use synthetic names, phone numbers and photos on a private hotspot. Do not expose the demo to the internet. A real deployment needs identity, permissions, secured transport, retention rules and a reviewed tax policy.

## 5 · Run the backend locally

Follow the [root setup instructions](../README.md) for Node.js 24, PostgreSQL and `.env`. Create separate application and test databases. Run `npm ci` and `npm run db:migrate` from the repository root. The migration ledger tracks applied filenames. Migrations create the schema and leave business tables empty on a fresh install.

Use `npm run dev` for watch mode or `npm run build` followed by `npm start` for the compiled server. Check `GET /api/health` on `http://127.0.0.1:5000`. Register villages, farmers, fields, assets and operators before dispatch. See the [dispatch guide](../server/src/modules/dispatch/README.md) for travel setup.

Run `npm test` with both databases reachable. The runner checks their identities and creates temporary schemas for fixtures in the test database.

## 6 · Clock and commercial defaults

`now(): Date` in `server/src/lib/clock.ts` reads the system clock. Pass that clock to time-sensitive SQL for request priority, overdue checks and reports. Dispatch shifts and owner report dates use Asia/Kolkata. Tests can control the clock within their own process.

| Service | Powered asset | Implement | Operator | Default rate in paise |
|---|---|---|---|---:|
| ROTAVATOR | TRACTOR | ROTAVATOR | 1 | 100000 per hour, diesel included |
| DRILL | TRACTOR | DRILL | 1 | 90000 per accepted acre |
| HARVEST | COMBINE | none | 1 | 200000 per accepted acre |
| SPRAYER or PUMP rental | Serial-number tool | none | none | 30000 per started day plus 100000 deposit |
| REAPER | Unconfirmed | Unconfirmed | Unconfirmed | Offer only. Price and crew must be agreed before enabling booking. |

A group agreement replaces the standard rate once. New invoices are due on issue day unless staff set a later date. Ordinary Finish declares the accepted area final, even if smaller than the estimate. Require a visible variance acknowledgement for a smaller or larger total. Breakdown always saves partial progress and leaves work open. Zero-work interruptions record usage and repair only, with no charge line. Require a positive billable quantity on ordinary Finish. Allow a desk review for a zero-balance exception instead of fabricating work.

## 7 · Scope limits

Keep ordinary forms working after a network failure by retaining unsent values. A local numeric draft keyed to the assignment is optional. Never claim offline photo sync. Use text previews for messages, manual UPI entries and sample voice transcripts. English only supersedes the original Hindi confirmation goal for this prototype. Real messaging, multilingual content, OAuth, maps, PWA sync, live payment gateways and microservices are outside the sprint.

# Dharti Ops · Problem statement checklist

Reviewed on 20 December 2026 against all five pages of `Agri_Equipment_Rental_Management_System.pdf`, on the local `test2` branch.

**The core rental flow works.** Staff can take a call, reuse a field, reserve a crew, record work, resolve a dispute and collect a payment. The largest gaps are group intake on screen, confirming the reaper follow-up and delivering messages to people outside the app.

Checked items have a working path for the stated action. Unchecked items say what still needs work or configuration. The examples below are acceptance checks, not records to load into a working database.

## 1. Fleet and tariffs · pages 1–2

| Resource | PDF count | Local setup | Charging rule |
| --- | ---: | --- | --- |
| Tractors | 8 | TR-01 through TR-08 | With rotavator, operator and diesel, ₹1,000 per billable hour |
| Rotavators | Unspecified | 0 registered | A separate ready rotavator is required for this combination |
| Seed drills | 5 | SD-01 through SD-05 | ₹900 per acre with a tractor and operator |
| Combine harvesters | 2 | CH-01 and CH-02 | ₹2,000 per acre with an operator |
| Straw reapers | 2 | SR-01 and SR-02 | Follow-up offers only. The brief gives no rate |
| Operators | 10 | OP-01 through OP-10, with OP-09 and OP-10 away | Enter actual wages before starting jobs |
| Sprayers and pumps | Unspecified | 0 registered | ₹300 per day plus a refundable ₹1,000 deposit |

- [x] The roster uses database records. Shift counts change with time, reservations, travel, repairs and availability. A reaper never fills a drill or combine slot.
- [x] The local database had one village zone, SAN. The initial fleet uses that zone. The import created no farmers, villages, calls, bookings, payments or staff logins.
- [ ] **Local setup** Register actual rotavators, pumps and sprayers in Store before promising those services. The PDF describes demand from 40 farmers, without specifying how many sprayers exist.
- [ ] **Local setup** Verify home zones, opening meters, service targets and operator details. Imported meters and wages start at zero, with no service target. Set wages and availability in Dispatch → View equipment and operators. Availability applies across dates until changed. Verify machine readings before use because start requires the stored meter.
- [ ] **Local setup** Configure travel times for each direction. The local table has no entries, so every trip uses the 45-minute fallback. See the [dispatch guide](../server/src/modules/dispatch/README.md).

The 1,200 farmers, 40 villages, soybean and wheat seasons describe the business. The PDF supplies no customer list or plot register. This review did not load-test that population.

## 2. Calls before the monsoon · page 3

- [x] Log calls, missed calls and transcribed voice requests. Open requests stay in the inbox. The provider webhook checks a shared secret and deduplicates repeated events.
- [x] Use Village & farmer setup to look up a name, phone, village or survey number before adding anyone. Choose a saved farmer and field, including where family members share a number.
- [x] Save survey label, village, crop and acreage. For 12 bigha, multiply by the local acres-per-bigha factor and retain the applied conversion. The factor is configured per village. Unknown factors require acres.
- [x] Capture the service and future time window in IST. Queueing produces a ticket. Confirmation follows an actual reservation.
- [ ] **Partial** Staff can type a voice transcript or use supported browser dictation. Automatic WhatsApp audio ingestion and a deployed telephone connection were not verified.
- [ ] **API only** A GROUP request accepts up to 20 families with individual agreed rates and validates the entire batch together. Desk still excludes open groups and submits one booking at a time. Add a group form with row errors and one review step.
- [ ] **Deferred** The local outbox prepares English received, confirmed and delayed messages. The PDF asks for Hindi confirmation on the farmer’s phone. English is the current prototype choice. Actual phone delivery and Hindi templates remain open.

Evidence includes [intake](../server/src/modules/intake/service.ts), [Desk](../client/app.js) and [intake tests](../tests/integration/intake.test.ts).

## 3. The 100 mm rain and five-day sowing rush · page 3

- [x] Match compatible equipment and an available operator. The 20-ticket test reserves five separate drill crews and leaves 15 waiting. Two operators away still leave eight available, with five drills as the limiting resource.
- [x] Show shift availability, assignments, queues and reasons for unavailable resources. Preview checks travel, shift bounds, requested times, crew and duration. Missing route times use the fallback above.
- [x] Serve eligible tickets in request order. An owner can override priority with an accountable reason. Staff see the ordered queue and allocation reason.
- [x] Recheck reservations during confirmation. Concurrency tests show only one desk can commit a competing claim on the same crew. Overruns and travel into the next reservation are covered.
- [x] Preview individual rain delays or shift a village’s future reservations by a day. Stale selections are rejected. The server supports planning several bookings together.
- [ ] **Partial** The board shows a single shift and individual booking previews. A multi-day timeline of every machine and operator, and multi-ticket planning in the browser, remain open. The 100 mm event is scenario context. Staff decide when to open the sowing window.

Evidence includes the [planner](../server/src/modules/dispatch/planner.ts), [confirmation transaction](../server/src/modules/dispatch/service.ts) and [boundary tests](../tests/integration/dispatch-boundaries.test.ts).

## 4. Wet soil and field work · page 4

- [x] An operator can open assigned jobs on a phone, record opening and closing meters, completed acres, excluded minutes and a field photo.
- [x] Capture on-screen acceptance or dispute, a note and an optional signature. Confirm acreage differences. Disputed work stays on hold until reviewed under Billing → Related details → Billing on hold.
- [x] Separate engine use from chargeable work. A meter moving from 120 to 124 with 60 excluded minutes records four engine hours and bills three hours at ₹1,000, giving ₹3,000.
- [x] Record repeated diesel fills with litres and cost against the job and machine. Retry protection prevents a repeated submission from duplicating the fill.

Evidence includes [field work](../server/src/modules/operations/service.ts), [billing](../server/src/modules/finance/service.ts) and [workflow tests](../tests/integration/dispatch.test.ts).

## 5. Whitefly and small tools · page 4

- [x] Search by serial, identify the borrower, record condition at checkout and set the due time. Staff can see the borrower and overdue days, including an unreturned pump.
- [x] Inspect condition on return. Charge late days separately and deduct damage from the deposit. Three late days produce ₹900 in late fees. A ₹250 damage deduction leaves ₹750 to return from the deposit.
- [x] Keep damaged equipment out of circulation until repaired. Prevent a second loan of a checked-out tool.

The PDF requires tracking custody, condition, late fees and refunds. A waiting list for unmet demand is an optional improvement. See [store operations](../server/src/modules/operations/store.ts).

## 6. Wheat harvest and breakdowns · page 5

- [x] Flag service due by engine hours, including overdue hours. Schedule service, block the machine and require a new service target when closing due service.
- [x] Track spare parts, stock and reorder thresholds. A missing belt can be flagged once the part is registered. Stock planning and purchasing remain manual.
- [x] Interrupt a harvest, open a repair, release affected reservations, retain completed acreage and plan replacement work. The 2-acre and 3-acre segments produce one ₹10,000 invoice at ₹2,000 per acre.
- [ ] **Partial** The mechanic sees an open repair on refresh and affected farmers get outbox entries. There is no immediate push alert or verified farmer delivery.
- [ ] **Partial** Completing a harvest creates one linked reaper offer. The follow-up still needs consent, agreed pricing, scheduling, work completion and billing. A stored offer does not reserve a reaper.

Evidence includes [recovery](../server/src/modules/dispatch/recovery.ts), [harvest completion](../server/src/modules/operations/service.ts) and [store operations](../server/src/modules/operations/store.ts).

## 7. Owner closeout · page 5

- [x] Produce one itemised receipt per completed booking or rental with equipment, recorded units, rate, line totals, payments and outstanding balance. The prototype applies ₹0 GST per the brief. Receipt printing and PDF download are available.
- [x] Record cash or manually verified UPI, including partial payments. A ₹1,000 payment on the ₹3,000 field bill leaves ₹2,000 due. No payment gateway is connected.
- [ ] **Partial** Desk and Owner record receipts. Cash collected in the field needs a staff handoff. Field operators cannot enter payments directly.
- [x] Defer unpaid balances to Mandi Khata with a due date. Review outstanding amounts by village, farmer and invoice as of the report end date.
- [ ] **Partial** Staff can log a reminder they already gave. Recurring delivery until payment and automatic stopping after settlement remain open.
- [x] Calculate operator pay from accepted billable hours and the wage stored at job start. Excluded minutes also reduce payroll under the current policy.
- [ ] **Partial** There is no record of the actual wage payout. Confirm the downtime pay policy with the owner before using estimates for payroll.
- [x] Record tractor EMI amounts and due dates, mark instalments paid, and track the 40% harvester subsidy through application, inspection, sanction and disbursement.
- [x] Choose a date range for today, a week or a season. Review billed, collected and outstanding totals. The owner can share the report PDF and download invoice and balance CSV files.
- [x] Machine performance and the owner PDF show amounts billed less recorded diesel and repairs. Tractor and combine utilization uses elapsed work against 12 hours per day.
- [ ] **Partial** Implement usage and tool utilization lack a percentage. Bundled field revenue is attributed to the powered machine. The displayed difference excludes wages and financing, so it cannot establish full profit.

Evidence includes [finance reports](../server/src/modules/finance/reports.ts), [payment routes](../server/src/modules/finance/routes.ts) and [PDF output](../client/report.js).

## 8. Verification and handoff

- [x] Build, browser JavaScript syntax checks and 56 automated tests passed on 20 December 2026. Tests used isolated PostgreSQL schemas.
- [x] Verified staff requests, owner review through the inbox, rejection, role changes, session revocation and competing decisions. See [staff access](staff-access.md) for the role and notification scope.
- [x] Checked adding a village, farmer and plot from a booking, including the first ticket in an empty directory. The ticket retained service and times. The staff editor was checked for role changes, operator links, disabling and reactivation.
- [x] Checked the owner and assigned operator rental map, including rejection of contacts for other crews. The schematic groups allocations by zone. It does not report live GPS. Sample pins are local to the owner's browser and cannot make calls.
- [x] Local Playwright checks covered widths from 320 to 1,276 pixels, setup lookup, chat presets, typed questions, booking draft review, readable audit entries and keyboard search. The feature search made no API requests while typing across all four roles.
- [x] Billing starts with Payments only. Desk can open Khata and held work. Owner also has balances, machine performance, payroll, instalments and subsidy. Switching the selector preserved entered payment details. Receipt and owner report downloads produced A4 PDFs.
- [x] Local health returned a working database. During the checked shift, Dispatch calculated eight free tractors, five drills, two combines, eight operators and zero rotavators. Counts vary by time and bookings.
- [ ] Before operational use, complete fleet setup, run one real workflow with a staff member, confirm notification delivery and reconcile the first payment against the receipt.

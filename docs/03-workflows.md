# Workflows | From the first call to the last payment

[Start here](README.md) · [Schema](02-database.md) · [REST contracts](04-contracts.md)

## Who uses what

| Role | Start page | Primary decision | Evidence of success |
|---|---|---|---|
| Desk | /desk | Who needs a callback and which crew can go? | Ticket → confirmed slot → visible job |
| Operator | /operator | What work did I perform and did the farmer agree? | Recorded usage, evidence and decision |
| Store & Mechanic | /store | Which tools are out and which machines are safe? | Return settlement or open repair |
| Owner | /owner | What did we earn, collect and leave outstanding? | A metric opens the related invoices |

The farmer needs no login. Staff take requests by phone, read the summary aloud, offer on-screen confirmation or dispute, and provide a printable receipt. The demo role picker changes the workspace. Operator selection is required in the mobile workspace.

## Booking state map

```mermaid
stateDiagram-v2
  [*] --> QUEUED: ready request
  [*] --> OFFERED: reaper follow-up
  OFFERED --> QUEUED: consent and terms recorded
  OFFERED --> CANCELLED: declined
  QUEUED --> CONFIRMED: reserve crew
  CONFIRMED --> QUEUED: rain or machine failure
  CONFIRMED --> PAUSED: replacement released
  CONFIRMED --> ACTIVE: operator starts
  ACTIVE --> PAUSED: breakdown
  PAUSED --> CONFIRMED: replacement reserved
  ACTIVE --> DISPUTED: farmer disagrees
  DISPUTED --> COMPLETED: review and accept
  ACTIVE --> COMPLETED: accept and issue invoice
  QUEUED --> CANCELLED
  CONFIRMED --> CANCELLED
  COMPLETED --> [*]
```

Keep assignment state separate. Rain releases a RESERVED assignment. A breakdown interrupts an ACTIVE assignment and preserves its segment. Finishing a disputed job frees the crew but holds invoicing. At Start, lock and verify no other ACTIVE assignment uses any selected resource. If the preceding job overruns or actual travel no longer fits, block Start, return 409 and prompt the desk to release and reschedule the reservation with a delay notice. Never start both jobs. If rain or another failure releases a replacement reservation with prior work, return that booking to PAUSED. A PAUSED job retains its ticket and completed acres. Cancel only jobs with no recorded work. A reaper offer stays OFFERED in the core demo until consent and terms are supplied. Its later transitions are optional.

## 1 · Intake and group booking · M1

1. **Inbox** → save source, contact and optional sample transcript. A missed call with no known farmer remains OPEN and survives refresh.
2. **Find farmer** → search name or phone and verify village. Show separate results for a shared phone. Reuse a field, or add a label, village, area and crop. Require a local conversion factor for bigha. If unavailable, request direct acres.
3. **New request** → choose service, requested date range and agreed rate. Display the estimated area and unit. Hourly jobs use time for final billing. The saved field remains unchanged if actual work differs.
4. **Group** → select 20 existing farmer/field pairs, set an agreed rate, preview row errors and submit once. Reject a bad batch as a unit, highlight the row and retain entries. A group rate of ₹850/acre is a demo example. Each member receives a unique ticket and separate account.
5. **Save** → in one transaction insert booking(s), mark the request LINKED and create RECEIVED previews. Link to the dispatch board by ticket. English example — “Request Q-104 received. Your time is still pending.”

## 2 · Rain Rush and dispatch · M2 with M1

**Desk → Dispatch → Load Rain Rush** inserts 20 synthetic DRILL tickets once. Two operators are unavailable. Display 8 tractors, 8 operators, 5 drills, **5 simultaneous crews**. The 100 mm label is a scenario trigger only.

- Sort by original request timestamp then ID. Eligible means the crew fits the requested window, shift, condition and travel rules. Show a reason when an earlier request cannot fit. Require an operator-entered reason with actor to deliberately bypass an eligible ticket.
- For the preset use 60-minute slots. In normal use let the desk enter estimated minutes. Price is independent of estimated duration. Ties prefer earliest feasible start then asset and operator codes.
- Preview a single wave of five distinct crews at the same time. Show “FIFO #1 · TR-02 + SD-01 · OP-03 · 15 min travel”. Confirm the wave in one transaction. Expect five confirmed and 15 queued before scheduling a second wave.
- Select affected future reservations, preview a new window and confirm rain delay. Release the old slots, preserve ticket priority and requeue them. Show replacement suggestions separately. Never move ACTIVE work. English previews — “Q-104 confirmed for 08:00 on 19 June” and “Q-104 delayed by rain. We will confirm a new time.”
- If another desk got there first, return a conflict, refresh availability and show a suggested slot or wait reason. Do not claim the preview was saved.

## 3 · Mobile work and billing · M3 → M4

```mermaid
sequenceDiagram
  actor O as Operator
  participant A as Operations
  participant F as Finance
  participant P as PostgreSQL
  O->>A: Start reserved assignment
  A->>P: Lock, validate and insert open segment
  O->>A: Attach field photo and diesel entries
  O->>A: Finish with readings, area and decision
  A->>P: Record usage and close assignment
  alt Farmer accepts all work
    A->>F: issueBooking(tx, bookingId)
    F->>P: Save one invoice and segment lines
    A->>P: Commit completion and invoice
    A-->>O: Receipt link
  else Farmer disputes measurement
    A->>P: Commit usage, hold billing
    A-->>O: Review required
  end
```

**My jobs → Start → Record work → Farmer review → Confirm or dispute.** Start at the last asset meter. Allow multiple diesel fills. Include a labeled file picker. Show a review screen with large totals before asking the farmer. A dispute requires a note and leaves the job in the review list. Staff may record acceptance of unchanged readings after discussion. Correcting readings is a manual follow-up outside the demo.

- WET-01 uses 120 → 124 engine hours and 60 minutes of approved meter-running downtime. Show 4 hours for service and 3 hours charged at ₹1,000/hour = ₹3,000. A stopped engine gets no additional deduction.
- DRILL uses accepted acres × agreed rate. A 7.5-acre field with 3 accepted acres at ₹900 produces ₹2,700. Show both areas.
- Keep unsent inputs on timeout. Re-read current job state before retry. Numeric drafts are optional. Photos must be reselected if the page closes before upload.

## 4 · Tool checkout and return · M3 → M4

**Store → Search serial → Issue → Open rentals → Inspect → Settle.** Capture actual ₹1,000 deposit, condition and due time. A second checkout of the same serial fails. Highlight overdue tools by farmer, elapsed time and phone.

Use started 24-hour periods, minimum one scheduled day. Round additional elapsed time above the due timestamp up to whole late days. One day of planned hire + three days late = ₹300 hire + ₹900 late fee. With ₹250 approved damage, return ₹750 of the deposit. Display rental due ₹1,200 before payments and refund ₹750 as two independent amounts. Record damage separately from rental revenue. Quarantine the cracked tool and open a repair until cleared. A clean return restores availability.

## 5 · Breakdown and partial harvest · M2 + M3 + M4

1. **Operator → Report breakdown** on HAR-01. Record 2 completed acres of 5, end meter, fault, partial evidence and farmer acknowledgement. If disputed, retain the repair and block final billing pending review.
2. Commit the segment and meter once. Mark CH-01 BROKEN, interrupt assignment, pause the job, and open a repair. Show “80 h overdue at start” for the fixture and “Belt stock 0”. Recompute the current overdue value from the updated meter.
3. **Desk → Recovery** lists the paused job and three later CH-01 reservations. Release affected future slots, requeue their tickets and write one delay notice each. Never promise all three an immediate replacement.
4. Reserve CH-02 for remaining 3 acres if free. Otherwise display the next slot or wait reason. Start a new assignment on the same booking. Each segment uses its own machine's meter.
5. Final acceptance produces two lines of ₹4,000 and ₹6,000 on one ₹10,000 invoice. Create exactly one linked OFFERED reaper record. Require new consent, rate and availability before any future dispatch.

## 6 · Collections and owner view · M4

**Desk → Billing → Invoice → Record payment → Print.** Show ticket, farmer, units, amounts, exclusions, tax, payments and balance. For the prototype use ₹0 tax on scenario rentals. A promise to pay after harvest changes the due date. Only collected cash and manually verified UPI create receipts.

**Owner → Today / week / season → Village → Farmer → Statement.** A ₹3,000 invoice less ₹1,000 cash and ₹500 UPI leaves ₹1,500. Group aging by due date. Show billed work by issue date, collections by payment date and open balances as of the report end. Attribute segment revenue to the powered asset once. Label the result after diesel and repairs as “Revenue less diesel and repairs”. Disclose omitted wages, financing and depreciation. For the hackathon, a week starts Monday and a season uses a selected date range.

## Three-minute rehearsal

| Clock | Driver | Action and proof |
|---|---|---|
| 0:00–0:25 | M1 | Recover a missed call, reuse saved acres, show ticket and English receipt of request. |
| 0:25–1:00 | M2 | Switch to rush date. Preview 20 requests, five crews, 15 waiting. Show why the first slot won. |
| 1:00–1:40 | M3 | Open the separate prepared WET-01 job, enter 124 and 60, attach a photo and confirm. |
| 1:40–2:15 | M4 | Open that receipt, collect ₹1,000 and drill into the ₹2,000 village balance change. |
| 2:15–2:50 | M2 + M3 | Open prepared HAR-01, report the belt failure and show affected farmers and replacement. |
| 2:50–3:00 | M1 | Close on the impact. Keep tools and the completed split invoice ready for questions. |

Call out each change of fixture. Rehearse a separate continuous booking-to-cash test so the team can demonstrate integration without jumping between scenarios.

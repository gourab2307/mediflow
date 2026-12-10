# Centralized hospital Overview — Step 6F

GET `/api/analytics/overview` is a compact cross-domain report using existing
Patient, Appointment, Clinical, Financial and Inventory calculations. It makes no
internal HTTP requests, imports no routers as services and creates no collections.
It returns real aggregate data; only the documented example below uses dummy fixtures.

## Access and reporting range

Existing `protect` and `authorize('admin')` middleware require an active authenticated
administrator. Missing/invalid authentication is 401; unauthorized/inactive accounts
are 403. All responses use `Cache-Control: private, no-store`. Unknown database
errors return a generic 500 without a stack trace; invalid monetary source data
and count/money overflow retain the safe Financial error policy. A resource-budget
failure returns 503 with a safe retry/shorter-range message, never partial success.

Only `from`, `to`, `interval` are accepted once as strings. Supply both dates or
neither. Dates are strict real YYYY-MM-DD UTC calendar dates. Default range is the
latest 30 UTC dates including today. Daily (default) allows 92 buckets and monthly
allows 24. Weekly explicitly returns 400 with daily/monthly guidance. Inclusive
calendar dates become [start, next-day midnight). Natural and clipped effective
boundaries are preserved for partial first/last buckets. The response advertises
supported intervals and metric-specific date bases from the existing catalog.
All current calculations use one request reference timestamp. No new metric
formulas or conflicting metric identifiers are introduced.

Example: `/api/analytics/overview?from=2026-01-01&to=2026-01-31&interval=monthly`.

## Response contract

The existing envelope contains success, generatedAt, range, currentSnapshot,
periodMetrics, trends, breakdowns and dataQuality. Current snapshots are independent
of selected reporting dates:

- patients: total/active/archived Patient profiles, including no-login profiles.
  Exactly true is archived; other legacy values remain active under existing rules.
- doctors/departments: current directory totals, explicit true/false flags and
  unknownStatus for missing/malformed flags. Doctor profiles are not replaced by
  User counts. Linked-account diagnostics stay separate in dataQuality.
- financial: INR current Issued billed value, all successful collections, current
  outstanding, Paid/Partially Paid/Unpaid/Void counts and authoritative collection rate.
- inventory: current acquisition-cost valuation and its null/incomplete/overflow
  diagnostics, active item, low/out-of-stock and expired/expiring/quarantined batch
  counts. The existing default expiry horizon is returned. Physical includes
  archived/legacy stock according to the existing classifier.

Selected period metrics are nested by domain:

- patients.registrations uses Patient.createdAt.
- appointments.booked uses Appointment.createdAt. Scheduled/current Completed/
  Cancelled outcomes and distinct scheduled/completed patient references use
  appointmentDate. Unknown statuses stay in scheduled total. Rates use Completed
  or Cancelled divided by all scheduled, preserving numerator/denominator metadata,
  half-up rounding, null for empty denominators and genuine zero percentages.
- financial uses Invoice.issuedAt for currently Issued value and invoice counts;
  Payment.paymentDate for Successful collections and payment counts. Counts include
  the explicitly named Issued, all-status and currently Void invoice populations.
  Payments on older/Void invoices remain collected history. Current outstanding
  is never calculated by subtracting unrelated period billed/collected values.
- inventory uses recordedAt for acquisition values by movement type, batch movement
  count and logical operation count. These are separate populations. One operation
  may span multiple batch movements. No incompatible stock quantity is aggregated.

Distinct patient counts use valid ObjectId references, deduplicated globally.
Archived and dangling references remain counted; missing/malformed references are
excluded from distinct counts and reported as appointment-record diagnostics.
Group distinct counts are never summed. No first-recorded/returning classification,
clinical quality or unsupported historical metric is calculated by Overview.

## Trends, rankings and privacy

Each shared date bucket contains registrations, booked/scheduled/current Completed
appointments, issued-value/collection trends with invoice/payment counts, and
compact inventory movement-value trends. Inventory trend acquisitionByType values
are integer paise or null; selected-period type summaries retain invalid/overflow
metadata. Legitimate missing periods are zero; observed unavailable values stay null.
All trend totals reconcile with their corresponding selected-period populations.

Breakdowns contain current appointment outcomes, department appointment activity
and current inventory category valuation. Department activity uses the reference
recorded on Appointment, retaining inactive and dangling references. Current names
are capped at 160 Unicode code points. Top five non-null reference groups rank by
scheduled count descending then reference ascending. A separate Unattributed row
covers missing/malformed references, regardless of rank; Other preserves omitted
valid-reference groups. Ranking metadata includes total, returned, omitted and
unattributed group counts. Rows + Other + Unattributed reconcile with scheduled
total. No department distinct-patient metric is included.

No patient names/IDs, phone numbers, clinical/reason/payment notes, supplier contact
fields, authentication fields or source record lists are returned. Only department
IDs and current professional labels needed for the ranking are exposed. Unknown
source dates are diagnosed globally because invalid dates cannot be assigned to
any reporting range. Existing inventory valuation/quantity diagnostics and doctor
linked-account inconsistencies remain explicit.

## Reused helpers and avoided work

Patient snapshot and registration queries are extracted verbatim into reusable
helpers; the compact snapshot skips demographics. Appointment booking and date
quality queries are reused. Clinical scheduledActivity supplies current status,
global distinct references and trends in one cohort query. Clinical directory
and department workload helpers are reused; Overview's department grouping skips
per-group patient distinct work and doctor rankings.

Financial uses the existing financialMetrics adapter in compact mode. Source
integrity checks run once per source per transaction attempt; current balances,
collection rate, zero-value and Void behavior are unchanged. Compact Billing
summary omits unused eligibility, and activity omits cohort payment-status joins,
payment-method distributions and financial attribution. Full endpoint defaults
remain unchanged. A retry establishes a new snapshot and must revalidate money;
a prior attempt's integrity result is not reused across snapshots.

Inventory uses inventoryMetrics compact mode and the same combined currentInventorySnapshot and
movementAnalytics calculations. It omits movement department/supplier rankings
and all recent records. Category costing and all availability/expiry rules remain
authoritative. Existing full Inventory/Financial endpoints keep their contracts.
No expensive first-visit classification or clinical doctor workloads are requested.

## Snapshot and resource budget

The existing Analytics transaction wrapper owns one read-only snapshot transaction.
Every participating aggregation receives the same session and executes sequentially.
No nested service transaction is created. Queries are counted by the request-local
resource helper. One successful attempt uses exactly **19 top-level aggregate
commands**, excluding the normal authorization User read, transaction commands,
server-side lookup work and any cursor protocol work:

| Work | Aggregations |
| --- | ---: |
| Patient current snapshot and registrations | 2 |
| Doctor and Department directories | 2 |
| Booking, global scheduled cohort, invalid-date diagnostics | 3 |
| Compact department ranking | 1 |
| Financial integrity preflights | 2 |
| Current financial summary | 2 |
| Financial issued/payment period activity | 2 |
| Combined Inventory current/category summary | 3 |
| Inventory movement and operation activity | 2 |
| Total | 19 |

The five complete domain services together now perform 32 aggregations with
redundant cohorts/classifications/rankings. Overview avoids that composition and
reports its actual aggregationCount (including callback retries) plus the expected
per-attempt count. It uses a **15,000 ms response budget**, at most **42 aggregation
attempts** including transaction callback retries, and at most **5000 ms per
aggregation**, reduced to remaining time near the deadline.

`server/reporting/readBudget.js` uses AsyncLocalStorage, a monotonic clock and a
shared AbortSignal. The response deadline returns 503 and aborts an active read.
Subsequent reads check the expired scope and cannot start. Transaction callback
retries share the same deadline/count budget. The installed driver's withTransaction
`timeoutMS` option is a no-op, so it is not used as a claimed transaction timeout.
No parallel abortTransaction operation is issued on a busy session.

Driver abort/transaction/session cleanup may continue after a deadline
response; the promise retains rejection handling. The existing maxCommitTimeMS
5000 server commit limit remains. Cleanup and network recovery are not claimed
to finish within the response deadline. These are read-only calculations; no
financial or inventory writes are performed by Overview. All normal domain
requests retain their prior query options outside the request-local budget.
Date buckets and dimensions are structurally bounded (92 daily/24 monthly points,
five ranked departments plus Other/Unattributed, fixed category/type sets).

## Performance verification and remaining work

Step 6G reduced Overview from 21 to 19 aggregations by sharing inventory summary/category work.
[Measured performance and frontend map](performance-verification.md) records the
benchmarks and index proposals. No production indexes are added. Full current Patient/Doctor/Department scans,
Doctor/User existence joins, all-time financial integrity scans, per-invoice
successful payment history lookups, item-stock lookups and repeated total/category
batch scans remain expensive paths. Overview avoids first-completed history scans
and selected-invoice payment-state lookups. Grouping/sorting stays in MongoDB;
only bounded reduced output is loaded into Node.

Existing directory _id indexes support joins. Payment's invoice/idempotency index
prefix supports payment history lookup. Inventory batch item/quarantine/expiry/
receivedAt and supplier/receivedAt indexes support classification joins. Movement
and operation recordedAt indexes support range queries. Existing doctor-leading
appointment indexes cannot efficiently replace a global scheduled-date index.

Measure candidate Patient.createdAt, Appointment.createdAt,
Appointment.appointmentDate/status, Invoice.issuedAt and Payment.paymentDate/status
indexes with representative explain plans before adding them. Date-leading covering
variants for department/status grouping may help but require read/write/storage
tradeoffs. Current snapshot scans cannot be eliminated just by date indexes.
Multi-node behavior, large histories, memory/disk spill, repeated category work,
transaction retry/cleanup latency, deadline behavior under network failure and
production-scale query plans remain future performance and deployment measurements. No production-scale
performance claim is made from small disposable fixtures.

## Verification

Run `node --test server/test/*.isolated.test.js` and the complete guarded Analytics
suite. Since shared Patient, Billing and Inventory calculation helpers are touched,
also run the complete Billing, Inventory and Patient Archive integration suites as
documented in `server/test/README.md`. They connect only to the dedicated loopback
replica set on port 37017 and randomly named disposable databases.

Isolated tests evaluate actual pipeline expressions and composition, compare all
five domain services, enforce query/authorization/privacy, check exact money and
null values, and simulate deadline/callback retry failures. These are mocked database
tests. Real MongoDB cases compare all five HTTP domain endpoints, observe 21
sequential shared-session commands, and coordinate real payment, stock, appointment
and directory writes between reads to verify consistent old/new snapshots.

## Complete synthetic response

The following response is generated from `overview-fixture.js` at January 3, 2026
UTC for January 2 only. Fixtures include legacy/no-login and archived profiles,
booking/scheduled-date differences, repeated and missing patient references,
current unknown outcomes, multiple payments against older invoices, Void history,
zero-value invoices and mixed inventory availability. Doctor fixtures lack linked
User references and report that diagnostic. No fixture values are used as live
application statistics.

GET `/api/analytics/overview?from=2026-01-02&to=2026-01-02`

```json
{
  "success": true,
  "generatedAt": "2026-01-03T00:00:00.000Z",
  "range": {
    "from": "2026-01-02",
    "to": "2026-01-02",
    "defaulted": false,
    "timezone": "UTC",
    "interval": "daily",
    "start": "2026-01-02T00:00:00.000Z",
    "endExclusive": "2026-01-03T00:00:00.000Z",
    "dateBases": {
      "patients.registrations": "Patient.createdAt",
      "appointments.booked": "Appointment.createdAt",
      "appointments.scheduled": "Appointment.appointmentDate",
      "appointments.completed": "Appointment.appointmentDate",
      "appointments.cancelled": "Appointment.appointmentDate",
      "appointments.outcomes": "Appointment.appointmentDate",
      "appointments.completionRate": "Appointment.appointmentDate",
      "appointments.cancellationRate": "Appointment.appointmentDate",
      "patients.scheduled": "Appointment.appointmentDate",
      "patients.completed": "Appointment.appointmentDate",
      "clinical.workload": "Appointment.appointmentDate",
      "billing.issuedValue": "Invoice.issuedAt",
      "billing.collected": "Payment.paymentDate",
      "billing.issuedInvoices": "Invoice.issuedAt",
      "billing.allInvoices": "Invoice.issuedAt",
      "billing.voidInvoices": "Invoice.issuedAt",
      "billing.successfulPayments": "Payment.paymentDate",
      "inventory.ReceiptValue": "StockMovement.recordedAt",
      "inventory.IssueValue": "StockMovement.recordedAt",
      "inventory.AdjustmentIncreaseValue": "StockMovement.recordedAt",
      "inventory.AdjustmentDecreaseValue": "StockMovement.recordedAt",
      "inventory.DisposalValue": "StockMovement.recordedAt",
      "inventory.operations": "InventoryOperation.recordedAt",
      "inventory.movements": "StockMovement.recordedAt"
    }
  },
  "periodMetrics": {
    "patients": {
      "registrations": 1
    },
    "appointments": {
      "booked": 2,
      "scheduled": 6,
      "completed": 2,
      "cancelled": 1,
      "distinctPatients": 2,
      "distinctCompletedPatients": 1,
      "completionRate": {
        "numerator": 2,
        "denominator": 6,
        "percentage": 33.33
      },
      "cancellationRate": {
        "numerator": 1,
        "denominator": 6,
        "percentage": 16.67
      }
    },
    "financial": {
      "currency": "INR",
      "billedPaise": 500,
      "collectedPaise": 1000,
      "issuedInvoiceCount": 2,
      "allInvoiceCount": 2,
      "voidInvoiceCount": 0,
      "successfulPaymentCount": 3
    },
    "inventory": {
      "currency": "INR",
      "movementCount": 5,
      "logicalOperationCount": 4,
      "acquisitionByType": {
        "Receipt": {
          "acquisitionCostPaise": 0,
          "invalidValueCount": 0,
          "valueOverflow": false
        },
        "Issue": {
          "acquisitionCostPaise": 400,
          "invalidValueCount": 0,
          "valueOverflow": false
        },
        "Adjustment Increase": {
          "acquisitionCostPaise": 100,
          "invalidValueCount": 0,
          "valueOverflow": false
        },
        "Adjustment Decrease": {
          "acquisitionCostPaise": 101,
          "invalidValueCount": 0,
          "valueOverflow": false
        },
        "Disposal": {
          "acquisitionCostPaise": 100,
          "invalidValueCount": 0,
          "valueOverflow": false
        },
        "Other": {
          "acquisitionCostPaise": 0,
          "invalidValueCount": 0,
          "valueOverflow": false
        }
      }
    }
  },
  "currentSnapshot": {
    "evaluatedAt": "2026-01-03T00:00:00.000Z",
    "scope": "Current hospital state, independent of selected reporting dates",
    "patients": {
      "total": 4,
      "active": 3,
      "archived": 1
    },
    "doctors": {
      "total": 2,
      "active": 1,
      "inactive": 1,
      "unknownStatus": 0
    },
    "departments": {
      "total": 2,
      "active": 1,
      "inactive": 1,
      "unknownStatus": 0
    },
    "financial": {
      "currency": "INR",
      "totalBilledPaise": 2200,
      "totalCollectedPaise": 1300,
      "totalOutstandingPaise": 1000,
      "paidInvoices": 2,
      "partiallyPaidInvoices": 1,
      "unpaidInvoices": 2,
      "voidInvoices": 1,
      "collectionRatePercent": 54.55
    },
    "inventory": {
      "valuation": {
        "currency": "INR",
        "physicalCostPaise": 2333,
        "usableCostPaise": 433,
        "unavailableCostPaise": 1900,
        "quarantinedCostPaise": 300,
        "expiredCostPaise": 100,
        "missingExpiryCostPaise": 500,
        "otherUnavailableCostPaise": 1000,
        "incompleteFields": [],
        "overflowingFields": []
      },
      "activeItemCount": 3,
      "lowStockItemCount": 2,
      "outOfStockItemCount": 1,
      "expiredBatchCount": 2,
      "expiringSoonBatchCount": 2,
      "quarantinedBatchCount": 1,
      "expiringSoonDays": 30
    }
  },
  "trends": [
    {
      "period": "2026-01-02",
      "start": "2026-01-02T00:00:00.000Z",
      "endExclusive": "2026-01-03T00:00:00.000Z",
      "effectiveStart": "2026-01-02T00:00:00.000Z",
      "effectiveEndExclusive": "2026-01-03T00:00:00.000Z",
      "metrics": {
        "patients": {
          "registrations": 1
        },
        "appointments": {
          "booked": 2,
          "scheduled": 6,
          "completed": 2
        },
        "financial": {
          "billedPaise": 500,
          "collectedPaise": 1000,
          "issuedInvoiceCount": 2,
          "allInvoiceCount": 2,
          "voidInvoiceCount": 0,
          "successfulPaymentCount": 3
        },
        "inventory": {
          "movementCount": 5,
          "logicalOperationCount": 4,
          "acquisitionByType": {
            "Receipt": 0,
            "Issue": 400,
            "Adjustment Increase": 100,
            "Adjustment Decrease": 101,
            "Disposal": 100,
            "Other": 0
          }
        }
      }
    }
  ],
  "breakdowns": {
    "appointmentOutcomes": {
      "Pending": 0,
      "Confirmed": 1,
      "Completed": 2,
      "Cancelled": 1,
      "Rejected": 1,
      "Unknown": 1
    },
    "departments": {
      "rows": [
        {
          "id": "00000000000000000000003c",
          "name": "Renamed current department",
          "attribution": "directory",
          "directoryStatus": "inactive",
          "scheduled": 2
        },
        {
          "id": "00000000000000000000005a",
          "name": "Dummy department",
          "attribution": "directory",
          "directoryStatus": "active",
          "scheduled": 2
        },
        {
          "id": "00000000000000000000005b",
          "name": "Unknown department",
          "attribution": "danglingReference",
          "directoryStatus": null,
          "scheduled": 1
        }
      ],
      "other": null,
      "unattributed": {
        "id": null,
        "name": "Unattributed department",
        "attribution": "missingOrInvalidReference",
        "directoryStatus": null,
        "scheduled": 1
      },
      "ranking": {
        "limit": 5,
        "order": "scheduled descending, reference ascending",
        "totalGroups": 4,
        "returnedGroups": 3,
        "omittedGroups": 0,
        "unattributedGroups": 1
      }
    },
    "inventoryCategories": [
      {
        "category": "Medicine",
        "valuation": {
          "currency": "INR",
          "physicalCostPaise": 1300,
          "usableCostPaise": 400,
          "unavailableCostPaise": 900,
          "quarantinedCostPaise": 300,
          "expiredCostPaise": 100,
          "missingExpiryCostPaise": 500,
          "otherUnavailableCostPaise": 0,
          "incompleteFields": [],
          "overflowingFields": []
        }
      },
      {
        "category": "Medical Equipment",
        "valuation": {
          "currency": "INR",
          "physicalCostPaise": 1000,
          "usableCostPaise": 0,
          "unavailableCostPaise": 1000,
          "quarantinedCostPaise": 0,
          "expiredCostPaise": 0,
          "missingExpiryCostPaise": 0,
          "otherUnavailableCostPaise": 1000,
          "incompleteFields": [],
          "overflowingFields": []
        }
      },
      {
        "category": "Consumable",
        "valuation": {
          "currency": "INR",
          "physicalCostPaise": 33,
          "usableCostPaise": 33,
          "unavailableCostPaise": 0,
          "quarantinedCostPaise": 0,
          "expiredCostPaise": 0,
          "missingExpiryCostPaise": 0,
          "otherUnavailableCostPaise": 0,
          "incompleteFields": [],
          "overflowingFields": []
        }
      },
      {
        "category": "Other",
        "valuation": {
          "currency": "INR",
          "physicalCostPaise": 0,
          "usableCostPaise": 0,
          "unavailableCostPaise": 0,
          "quarantinedCostPaise": 0,
          "expiredCostPaise": 0,
          "missingExpiryCostPaise": 0,
          "otherUnavailableCostPaise": 0,
          "incompleteFields": [],
          "overflowingFields": []
        }
      }
    ]
  },
  "dataQuality": {
    "supportedIntervals": [
      "daily",
      "monthly"
    ],
    "patients": {
      "invalidRegistrationDates": 0
    },
    "directories": {
      "doctorLinkedAccounts": {
        "active": 0,
        "inactive": 0,
        "unknownStatus": 0,
        "missingReference": 2,
        "missingAccount": 0,
        "roleMismatch": 0,
        "activityMismatch": 0
      },
      "doctorUnknownFlags": 0,
      "departmentUnknownFlags": 0
    },
    "appointments": {
      "unknownStatus": 1,
      "invalidBookingDates": 0,
      "invalidScheduledDates": 0,
      "missingPatientReferences": 1,
      "missingCompletedPatientReferences": 0,
      "missingOrInvalidReferenceAppointments": 1,
      "danglingReferenceAppointments": 1
    },
    "financial": {
      "amountUnit": "integer paise",
      "monetaryDataPolicy": "Invalid/incomplete recorded amounts make this report unavailable; integer overflow fails safely. Existing Billing endpoints retain their original behavior."
    },
    "inventory": {
      "incompleteFields": [],
      "overflowingFields": [],
      "invalidQuantityBatchCount": 0,
      "unknownValueBatchCount": 0,
      "overflowingValueBatchCount": 0
    },
    "semantics": "Current outcomes grouped by scheduled dates. Distinct ObjectId patient references include archived/dangling references; missing/invalid references are diagnosed as appointment counts. Current financial balances and acquisition-cost stock valuations are not historical period-end values.",
    "resources": {
      "aggregationCount": 19,
      "expectedAggregationsPerAttempt": 19,
      "aggregationLimitMs": 5000,
      "requestBudgetMs": 15000,
      "maxAggregationsIncludingRetries": 42
    }
  }
}
```

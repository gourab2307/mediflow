# Financial and Inventory analytics — Step 6E

## Endpoints, security and date contract

GET `/api/analytics/financial` and GET `/api/analytics/inventory` use existing
Bearer authentication and active-administrator authorization. Responses use
`Cache-Control: private, no-store`. Unknown errors return the generic Analytics
500 response. Known Billing validation/count-overflow failures are translated into
safe Analytics errors. No stack traces or source records are exposed.

Only `from`, `to`, `interval` are accepted, once each as text. Use real YYYY-MM-DD
UTC dates and supply both dates or neither. Dates are inclusive through [start,
next-day midnight). Default reporting covers the latest 30 UTC calendar days,
including today, for both supported intervals. Daily is default, maximum 92
buckets; monthly supports maximum 24 buckets. Partial first/last buckets retain
natural and clipped effective boundaries. `interval=weekly` returns 400 with
`Use interval=daily or interval=monthly.` No interval is silently substituted.
Each response advertises supported intervals in dataQuality.supportedIntervals.
Existing Billing and Inventory endpoints keep their own original date/default
and validation contracts, including their existing monthly defaults.

Both new services accept a shared validated reporting range, optional MongoDB
session and injectable `now`. Router orchestration owns one read-only snapshot
transaction per response. Related queries run sequentially using the same session.
No reused calculation starts a nested transaction or makes an internal HTTP call.
All centralized aggregate queries have the shared 5000 ms time limit. Reference
time is shared by response metadata and all current inventory classifications.
Generated/evaluated times are request reference times, not MongoDB commit times.
Separate HTTP requests have independent snapshots.

## Billing extraction and compatibility

`server/billing/calculations.js` holds the existing BillingError, validators,
integer-paise conversion, invoice balance/payment status logic and successful
payment lookup expressions, moved from the router. `eligibleAppointments.js`
holds the unchanged eligible-appointment pipeline used by both public eligibility
and summary calculations. `analytics.js` holds the original date reader, summary,
trend/distribution calculations, response mapper and bounded department summaries.

`billingSummary(session, options)` and `billingAnalytics(range, session, options)`
calculate without owning a transaction. Existing `/api/billing/summary` and
`/api/billing/analytics` retain their original validation, transaction options,
JSON fields, error behavior, recent records and default intervals. Invoice,
payment, idempotency, list/detail and PDF routes use the same moved shared helpers.
No financial write logic was rewritten.

Centralized reporting passes aggregateOnly/maxTimeMS options. It omits recent
record facets and legacy department-ranking work, adds issuance/payment counts
for trends, and obtains reconciled doctor/department rankings from the Billing
reporting service. Defaults leave public management responses unchanged. Golden
contract fixtures were captured by executing pre-extraction Billing and Inventory
source against deterministic dummy fixtures, then compared with complete current
responses in reusable tests. They contain no live data or authentication tokens.

## Financial current snapshot

The all-time Billing summary is independent of the selected reporting dates:

- totalBilledPaise sums currently Issued invoice totals; Void invoices are excluded.
- totalCollectedPaise includes all Successful payments, including payments on
  Void or missing invoices. Separate issued/Void/unattributed collection fields
  retain that history.
- totalOutstandingPaise sums max(invoice total - successful payments, 0) for each
  currently Issued invoice. Joining multiple payments never repeats invoice value.
- Paid/Partially Paid/Unpaid are current derived outcomes for Issued invoices;
  Void is separate. A zero-value Issued invoice is Paid, even without payments.
- appliedToIssuedInvoicesPaise caps successful collections at each Issued total.
  collectionRatePercent divides that value by currently Issued billed value,
  rounds half-up to two decimals and returns zero when billed value is zero,
  preserving the original Billing definition.
- eligibleCompletedAppointments reuses the existing eligibility definition.

These are current outcomes, not historical balances at the selected period end.
No period balance is derived by subtracting unrelated invoice/payment cohorts.

## Financial selected-period activity and attribution

periodMetrics.billedPaise is the value of currently Issued invoices whose issuedAt
falls in the selected range. issuedInvoiceCount counts those invoices.
allInvoiceCount includes invoices issued in the range irrespective of current
Issued/Void status; voidInvoiceCount is the currently Void subset.
collectedPaise and successfulPaymentCount use Successful Payment.paymentDate,
including payments on older or Void invoices. Trend buckets include both invoice
value/count activity and payment collections/counts. Invoice status distribution
is the current derived outcome of the issued-date cohort. Payment methods reuse
Cash, UPI, Card, Bank Transfer and the existing legacy Other fallback.

Billed/collected rankings use stable doctor and department references recorded on
Invoice. Collections join through their Invoice; missing invoices remain
Unattributed collections. Current consultation fees and current doctor department
are never used. Valid dangling references retain separate groups. Missing or
malformed references share a null Unattributed group. Directory joins only diagnose
reference existence; names come from the latest contributing invoice/payment's
historical snapshot, capped at 160 Unicode code points. Renaming live profiles
never overwrites recorded historical names. Distinct IDs with identical names
remain distinct. Unknown snapshot names receive an explicit label.

Each billed/collected dimension returns up to 20 groups ordered by amount descending
then reference ascending. Metadata gives total, returned and omitted groups;
Other preserves the omitted exact amount and contributing invoice/payment count.
All returned rows plus Other reconcile with their selected-period population.
Diagnostics separately count records with missing/malformed or dangling references,
including omitted groups. No patient names, invoice/payment identifiers, notes or
recent-record lists are returned.

Money remains nonnegative safe integer paise. Decimal128 sums convert through
Long to retain exact values; composed totals use BigInt and checked conversion.
The centralized report validates monetary source values before calculating and
becomes explicitly unavailable on missing, malformed, fractional, negative or
unsafe amounts (successful payments must be positive). Count/money overflow fails
safely. This stricter centralized preflight leaves existing Billing endpoints'
original handling unchanged. Genuine empty populations remain zero. Billed value
is distinct from collections and is never described as profit.

## Inventory reuse and current snapshot

`inventoryMetrics.js` calls authoritative `currentInventorySnapshot` for combined total and category
snapshots (Step 6G optimization; original `currentInventory` public modes remain unchanged) and `movementAnalytics` for recorded activity. It does not implement a
second availability classifier or valuation formula. Expiring-soon threshold is
the existing default 30 days, returned as metadata; no new threshold query is
accepted. Category labels are the model-supported categories plus Unassigned.

The snapshot preserves physical, usable and unavailable acquisition-cost values,
exclusive quarantine/expired/missing-expiry/other-unavailable valuation buckets,
active/archived item and supplier counts, in/low/out-of-stock/unknown stock counts,
batch counts and diagnostic counts. Physical stock includes archived-item and
legacy stock. Usable stock follows the original classifier exactly, including
its explicit flag requirements, expiry requirements and directory existence.
A batch expiring today remains valid until the end of that UTC calendar day.
Quarantine, expiry, missing required expiry and depletion retain their original
precedence. Alerts may overlap, while unavailable valuation buckets are exclusive.
Do not sum overlapping alert counts to calculate unavailable stock value.

Null/incomplete and overflow fields remain explicit. Known subtotals are never
presented as complete valuations. Categories use the same authoritative costing
logic and retain unknown/overflow diagnostics. Current values are not historical
stock valuation at the end of the selected range.

## Inventory recorded activity and rankings

Selected activity uses StockMovement.recordedAt and InventoryOperation.recordedAt.
Receipt, Issue, Adjustment Increase, Adjustment Decrease, Disposal and legacy Other
amounts are acquisition costs in integer paise. Logical operation counts remain
separate from batch movement counts; one issue can span several batch movements.
No aggregate quantity across incompatible stock units is returned. Stock costs
are not revenue, patient charges or supplier payment totals.

Issue attribution uses movement.department. Receipt supplier attribution uses
movement.batch -> InventoryBatch.supplier. Names are current bounded directory
names; valid dangling IDs remain groups with null names, and missing/malformed
references are grouped as Unattributed. Supplier contact fields are never returned.
The underlying authoritative movement service now accepts optional aggregateOnly
and reconcileBreakdowns flags. The default public Inventory response remains
identical. Central reporting omits recent-record facets and includes top-20
ranking metadata plus exact omitted count/cost/invalid-value diagnostics.
Returned ranking rows plus Other reconcile with their movement populations when
amounts are complete. Incomplete amounts stay null; they are never recovered by
subtracting a known subtotal from an unknown total.

## Resource limits and index recommendations

No schema indexes or collections are added in Step 6E. Existing Invoice appointment
and invoice-number uniqueness, Payment invoice/idempotency uniqueness and receipt
uniqueness remain intact. The invoice prefix of Payment's compound index supports
successful-payment lookups; Invoice/Doctor/Department _id indexes support joins.
Candidate indexes for Step 6G explain-plan evaluation include Invoice issuedAt,
Payment paymentDate/status, and potentially invoice/status for balance aggregation.
Doctor/department reporting indexes should be justified by actual date-first and
future dimension-filtered queries, not added automatically.

StockMovement and InventoryOperation already have recordedAt-leading indexes.
Existing batch item/quarantine/expiry/receivedAt and supplier/receivedAt indexes
support availability and receipt joins. Directory _id indexes support lookups.
Current inventory snapshots still scan items/batches. Combined summary/category
facets avoid repeating global classification; per-item stock and global valuation
still require separate rollups. Financial all-time snapshots and source-integrity preflights scan full
financial populations; each invoice's successful payment history is aggregated in
MongoDB. Rankings group within MongoDB and return bounded data, rather than scanning
full collections in application memory. No production-scale latency claim is made.
Single-node replica-set verification does not establish multi-node behavior.

## Verification commands

```sh
node --test server/test/*.isolated.test.js
MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test \
  server/test/analytics.integration.test.js \
  server/test/billing.integration.test.js \
  server/test/inventory.integration.test.js \
  server/test/patient-archive.integration.test.js
```

The isolated tests evaluate real calculation expressions against dummy in-memory
fixtures, compare complete pre-change contracts, and exercise real middleware with
mocked model reads. The guarded MongoDB suites execute actual pipelines and APIs
only in randomly named disposable databases on the dedicated loopback replica set
on port 37017. A payment and a FEFO stock issue commit through real APIs between
report reads to verify old/new snapshot consistency. No live records are used.

## Complete synthetic response examples

The examples below are generated from the reusable dummy fixtures in
`server/test/helpers/reporting-fixtures.js`, at reference time January 3, 2026 UTC,
for January 2 only. Financial fixtures deliberately use different invoice/payment
date cohorts, multiple payments, zero-value and Void invoices. Inventory fixtures
include archived stock, expired/quarantined/missing-expiry/depleted batches and
multi-batch issues. These are documentation fixtures, not fabricated application
statistics. No patient or contact information is included.

GET `/api/analytics/financial?from=2026-01-02&to=2026-01-02`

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
      "billing.issuedValue": "Invoice.issuedAt",
      "billing.collected": "Payment.paymentDate",
      "billing.issuedInvoices": "Invoice.issuedAt",
      "billing.allInvoices": "Invoice.issuedAt",
      "billing.voidInvoices": "Invoice.issuedAt",
      "billing.successfulPayments": "Payment.paymentDate",
      "billing.invoiceCohortPaymentStatuses": "Invoice.issuedAt",
      "billing.billedAttribution": "Invoice.issuedAt",
      "billing.collectedAttribution": "Payment.paymentDate"
    }
  },
  "periodMetrics": {
    "currency": "INR",
    "billedPaise": 500,
    "collectedPaise": 1000,
    "issuedInvoiceCount": 2,
    "allInvoiceCount": 2,
    "voidInvoiceCount": 0,
    "successfulPaymentCount": 3
  },
  "currentSnapshot": {
    "evaluatedAt": "2026-01-03T00:00:00.000Z",
    "scope": "Current all-time Billing summary; independent of selected dates",
    "currency": "INR",
    "totalBilledPaise": 2200,
    "collectedOnIssuedInvoicesPaise": 1200,
    "collectedOnVoidInvoicesPaise": 100,
    "appliedToIssuedInvoicesPaise": 1200,
    "totalOutstandingPaise": 1000,
    "totalIssuedInvoices": 5,
    "paidInvoices": 2,
    "partiallyPaidInvoices": 1,
    "unpaidInvoices": 2,
    "voidInvoices": 1,
    "totalCollectedPaise": 1300,
    "unattributedCollectedPaise": 0,
    "successfulPaymentCount": 5,
    "collectionRatePercent": 54.55,
    "eligibleCompletedAppointments": 0
  },
  "trends": [
    {
      "period": "2026-01-02",
      "start": "2026-01-02T00:00:00.000Z",
      "endExclusive": "2026-01-03T00:00:00.000Z",
      "effectiveStart": "2026-01-02T00:00:00.000Z",
      "effectiveEndExclusive": "2026-01-03T00:00:00.000Z",
      "metrics": {
        "billedPaise": 500,
        "collectedPaise": 1000,
        "issuedInvoiceCount": 2,
        "allInvoiceCount": 2,
        "voidInvoiceCount": 0,
        "successfulPaymentCount": 3
      }
    }
  ],
  "breakdowns": {
    "invoiceStatusDistribution": [
      {
        "status": "Unpaid",
        "count": 1
      },
      {
        "status": "Partially Paid",
        "count": 0
      },
      {
        "status": "Paid",
        "count": 1
      },
      {
        "status": "Void",
        "count": 0
      }
    ],
    "paymentMethods": [
      {
        "method": "Cash",
        "amountPaise": 0,
        "transactionCount": 0
      },
      {
        "method": "UPI",
        "amountPaise": 300,
        "transactionCount": 1
      },
      {
        "method": "Card",
        "amountPaise": 600,
        "transactionCount": 1
      },
      {
        "method": "Bank Transfer",
        "amountPaise": 100,
        "transactionCount": 1
      }
    ],
    "billedByDoctor": {
      "rows": [
        {
          "id": "000000000000000000000033",
          "name": "Historical professional",
          "attribution": "historicalReference",
          "amountPaise": 500,
          "count": 1
        },
        {
          "id": "000000000000000000000032",
          "name": "Historical professional",
          "attribution": "historicalReference",
          "amountPaise": 0,
          "count": 1
        }
      ],
      "other": null,
      "totalAmountPaise": 500,
      "ranking": {
        "limit": 20,
        "totalGroups": 2,
        "returnedGroups": 2,
        "omittedGroups": 0,
        "order": "amount descending, reference ascending",
        "names": "Snapshot name on latest contributing invoice/payment, limited to 160 Unicode characters"
      },
      "dataQuality": {
        "missingReferenceCount": 0,
        "danglingReferenceCount": 0
      }
    },
    "collectedByDoctor": {
      "rows": [
        {
          "id": "000000000000000000000032",
          "name": "Historical professional",
          "attribution": "historicalReference",
          "amountPaise": 1000,
          "count": 3
        }
      ],
      "other": null,
      "totalAmountPaise": 1000,
      "ranking": {
        "limit": 20,
        "totalGroups": 1,
        "returnedGroups": 1,
        "omittedGroups": 0,
        "order": "amount descending, reference ascending",
        "names": "Snapshot name on latest contributing invoice/payment, limited to 160 Unicode characters"
      },
      "dataQuality": {
        "missingReferenceCount": 0,
        "danglingReferenceCount": 0
      }
    },
    "billedByDepartment": {
      "rows": [
        {
          "id": "00000000000000000000003d",
          "name": "Historical department",
          "attribution": "danglingReference",
          "amountPaise": 500,
          "count": 1
        },
        {
          "id": "00000000000000000000003c",
          "name": "Historical department",
          "attribution": "historicalReference",
          "amountPaise": 0,
          "count": 1
        }
      ],
      "other": null,
      "totalAmountPaise": 500,
      "ranking": {
        "limit": 20,
        "totalGroups": 2,
        "returnedGroups": 2,
        "omittedGroups": 0,
        "order": "amount descending, reference ascending",
        "names": "Snapshot name on latest contributing invoice/payment, limited to 160 Unicode characters"
      },
      "dataQuality": {
        "missingReferenceCount": 0,
        "danglingReferenceCount": 1
      }
    },
    "collectedByDepartment": {
      "rows": [
        {
          "id": "00000000000000000000003c",
          "name": "Historical department",
          "attribution": "historicalReference",
          "amountPaise": 1000,
          "count": 3
        }
      ],
      "other": null,
      "totalAmountPaise": 1000,
      "ranking": {
        "limit": 20,
        "totalGroups": 1,
        "returnedGroups": 1,
        "omittedGroups": 0,
        "order": "amount descending, reference ascending",
        "names": "Snapshot name on latest contributing invoice/payment, limited to 160 Unicode characters"
      },
      "dataQuality": {
        "missingReferenceCount": 0,
        "danglingReferenceCount": 0
      }
    }
  },
  "dataQuality": {
    "supportedIntervals": [
      "daily",
      "monthly"
    ],
    "amountUnit": "integer paise",
    "invoiceCountSemantics": "allInvoiceCount includes currently Void invoices issued in the period; issuedInvoiceCount includes only currently Issued invoices.",
    "statusDistributionSemantics": "Current payment outcomes of invoices issued in the selected period, not historical period-end balances.",
    "collectionSemantics": "Successful payments by paymentDate, including payments on older or Void invoices and unattributed payments.",
    "monetaryDataPolicy": "Invalid/incomplete recorded amounts make this report unavailable; integer overflow fails safely. Existing Billing endpoints retain their original behavior.",
    "rankingSemantics": "Snapshot references and latest contributing historical names; no current consultation fee or doctor department is used."
  }
}
```

GET `/api/analytics/inventory?from=2026-01-02&to=2026-01-02`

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
    "currency": "INR",
    "movementCount": 5,
    "logicalOperationCount": 4,
    "movementTotalsByType": {
      "Receipt": {
        "count": 0,
        "acquisitionCostPaise": 0,
        "invalidValueCount": 0,
        "valueOverflow": false
      },
      "Adjustment Increase": {
        "count": 1,
        "acquisitionCostPaise": 100,
        "invalidValueCount": 0,
        "valueOverflow": false
      },
      "Issue": {
        "count": 2,
        "acquisitionCostPaise": 400,
        "invalidValueCount": 0,
        "valueOverflow": false
      },
      "Adjustment Decrease": {
        "count": 1,
        "acquisitionCostPaise": 101,
        "invalidValueCount": 0,
        "valueOverflow": false
      },
      "Disposal": {
        "count": 1,
        "acquisitionCostPaise": 100,
        "invalidValueCount": 0,
        "valueOverflow": false
      },
      "Other": {
        "count": 0,
        "acquisitionCostPaise": 0,
        "invalidValueCount": 0,
        "valueOverflow": false
      }
    },
    "logicalOperationCountsByType": {
      "Receipt": 0,
      "Issue": 1,
      "Adjustment": 2,
      "Disposal": 1,
      "Other": 0
    }
  },
  "currentSnapshot": {
    "evaluatedAt": "2026-01-03T00:00:00.000Z",
    "scope": "Current physical and usable acquisition-cost stock, independent of reporting dates",
    "expiringSoonDays": 30,
    "activeItemCount": 3,
    "archivedItemCount": 1,
    "activeSupplierCount": 1,
    "archivedSupplierCount": 0,
    "lowStockItemCount": 2,
    "outOfStockItemCount": 1,
    "inStockItemCount": 0,
    "unknownStockItemCount": 0,
    "batchCount": 8,
    "stockedBatchCount": 7,
    "invalidQuantityBatchCount": 0,
    "unknownValueBatchCount": 0,
    "overflowingValueBatchCount": 0,
    "expiringSoonBatchCount": 2,
    "expiredBatchCount": 2,
    "quarantinedBatchCount": 1,
    "missingExpiryBatchCount": 1,
    "otherUnavailableBatchCount": 1,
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
        "movementCount": 5,
        "logicalOperationCount": 4,
        "byType": {
          "Receipt": {
            "count": 0,
            "acquisitionCostPaise": 0,
            "invalidValueCount": 0,
            "valueOverflow": false
          },
          "Adjustment Increase": {
            "count": 1,
            "acquisitionCostPaise": 100,
            "invalidValueCount": 0,
            "valueOverflow": false
          },
          "Issue": {
            "count": 2,
            "acquisitionCostPaise": 400,
            "invalidValueCount": 0,
            "valueOverflow": false
          },
          "Adjustment Decrease": {
            "count": 1,
            "acquisitionCostPaise": 101,
            "invalidValueCount": 0,
            "valueOverflow": false
          },
          "Disposal": {
            "count": 1,
            "acquisitionCostPaise": 100,
            "invalidValueCount": 0,
            "valueOverflow": false
          },
          "Other": {
            "count": 0,
            "acquisitionCostPaise": 0,
            "invalidValueCount": 0,
            "valueOverflow": false
          }
        }
      }
    }
  ],
  "breakdowns": {
    "currentByCategory": [
      {
        "category": "Medicine",
        "activeItemCount": 1,
        "archivedItemCount": 0,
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
        "activeItemCount": 0,
        "archivedItemCount": 1,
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
        "activeItemCount": 1,
        "archivedItemCount": 0,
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
        "activeItemCount": 1,
        "archivedItemCount": 0,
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
    ],
    "issuedByDepartment": {
      "rows": [
        {
          "departmentId": "00000000000000000000005a",
          "currentName": "Dummy department",
          "count": 2,
          "acquisitionCostPaise": 400,
          "invalidValueCount": 0,
          "valueOverflow": false
        }
      ],
      "limit": 20,
      "totalGroups": 1,
      "returnedGroups": 1,
      "omittedGroups": 0,
      "order": "movement count descending, reference ascending",
      "other": null
    },
    "receivedBySupplier": {
      "rows": [],
      "limit": 20,
      "totalGroups": 0,
      "returnedGroups": 0,
      "omittedGroups": 0,
      "order": "movement count descending, reference ascending",
      "other": null
    }
  },
  "dataQuality": {
    "supportedIntervals": [
      "daily",
      "monthly"
    ],
    "amountUnit": "integer paise of acquisition cost",
    "incompleteFields": [],
    "overflowingFields": [],
    "invalidQuantityBatchCount": 0,
    "unknownValueBatchCount": 0,
    "overflowingValueBatchCount": 0,
    "availabilitySemantics": "Authoritative Inventory classification at evaluatedAt. Physical stock includes archived-item stock. UTC expiry is valid through its calendar day.",
    "alertSemantics": "Batch diagnostics may overlap; unavailable valuation categories are exclusive and must not be added to overlapping alert counts.",
    "movementSemantics": "Acquisition values by recordedAt; logical operations and batch movements are different counts. Quantities across incompatible units are never summed.",
    "attributionSemantics": "Department comes from movement; supplier comes through recorded batch. Current bounded directory names; missing/dangling references retain groups and null names. No supplier contact information is returned."
  }
}
```

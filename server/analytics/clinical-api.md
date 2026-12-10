# Clinical activity analytics — Step 6D

GET `/api/analytics/clinical-activity` uses the shared Analytics router,
`protect` and `authorize('admin')`. Only currently active authenticated
administrators can read this operational report. Responses, including errors,
have `Cache-Control: private, no-store`. Unknown failures return the existing
safe 500 response without exception text. No financial or clinical performance
statistics are inferred from appointment workload.

## Query contract

Only `from`, `to`, `interval` are accepted, once each as text. Both dates or neither
must be supplied. Dates are strict real YYYY-MM-DD UTC dates, inclusive using
[start, next-day midnight). The default is the latest 30 UTC calendar dates,
including today. Daily permits 92 buckets; Monday-based weekly permits 52;
monthly permits 24. Default interval is daily. Partial first/last buckets retain
natural and effective boundaries. Absent valid activity periods receive zeros.
No dimension filters or user-configurable ranking limits are introduced.

Example: `/api/analytics/clinical-activity?from=2026-01-01&to=2026-01-31&interval=weekly`.

## Current directory snapshot

Doctor counts come from Doctor profiles; Department counts come from Department
records. Each has `total`, explicit-true `active`, explicit-false `inactive`, and
`unknownStatus` for missing, null or malformed flags. The three status counts
reconcile with total. Missing flags are reported explicitly as approved by the
shared metric definitions. The existing operational routes have differing legacy
flag checks; analytics does not change them or invent an authentication decision.
The selected dates do not filter these current snapshots.

Doctor `linkedAccounts` counts each profile's current linked User relation in
mutually exclusive categories: active, inactive, unknownStatus, missingReference,
missingAccount, roleMismatch. The first three require a linked doctor-role User.
A missing/malformed ObjectId is missingReference; a dangling valid ObjectId is
missingAccount. `activityMismatch` counts profiles with explicit boolean activity
states disagreeing with their valid doctor-role account's explicit state. It is
an additional diagnostic that overlaps these categories. It is never subtracted
from profile status counts. User-role account counts do not replace Doctor counts.
Only role, activity and existence are projected from linked accounts, and account
identifiers or fields are not returned in the API.

## Selected-period workload

All appointment activity uses `Appointment.appointmentDate`, independently of
createdAt. `periodMetrics` returns scheduled appointments, current Completed
appointments, independently calculated global distinct patient references,
global distinct Completed-patient references and scheduled-cohort completion rate.
`breakdowns.outcomes` includes Pending, Confirmed, Completed, Cancelled, Rejected
and Unknown and reconciles with scheduled total. Trends return overall scheduled
and current Completed counts grouped by the selected scheduled-date interval.
No unbounded per-doctor/per-department time matrix is returned.

Doctor and department distributions group by their respective reference stored
on the appointment. A doctor's current department does not overwrite historical
appointment department. Inactive directory records remain included. Identical
professional display names never merge groups. Directory names and activity
statuses are current information, not historical snapshots.

Each ranked row returns `id`, current `name`, `attribution`, `directoryStatus`,
`scheduled`, all outcome counts, completionRate, distinctPatients and
 distinctCompletedPatients. Names are bounded to 160 Unicode code points.
Attribution `directory` means a currently existing record; `danglingReference`
retains a valid ObjectId but has no directory record; `missingOrInvalidReference`
merges missing/malformed references into one null-ID Unattributed group. Missing
names receive an Unknown label. `directoryStatus` is null when the directory
record is absent. Diagnostics count appointment records with missing/malformed
references separately from those with dangling valid references, across all
groups including omitted groups.

## Ranking, distinct references and reconciliation

Each dimension returns the top 20 activity-bearing groups, ordered by scheduled
count descending then ObjectId ascending (the null group sorts first on ties).
Inactive, dangling and unattributed groups participate in the same ranking.
The ranking limit is the shared `limits.breakdownRows`; clients cannot increase
it. Metadata gives totalGroups, returnedGroups and omittedGroups. Groups with
zero selected-period activity do not appear; directory totals still include them.
`other` is null if nothing is omitted. Otherwise it contains exact summed
scheduled/status counts for all omitted groups and their completion rate.
Returned rows plus Other reconcile with the scheduled population and each outcome.

Valid ObjectId patient references are deduplicated independently within each
reference group and globally. Archived profiles and dangling patient references
remain eligible under the recorded-reference semantics from Step 6C. Missing or
malformed patient references do not contribute to distinct counts and are
reported as appointment-record diagnostics. A patient can appear in multiple
doctor/department groups. These distinct counts are not additive. Other's distinct
counts are null with an explicit limitation; they are never obtained by summing
per-group values. No underlying patient references are returned.

Completion rates use Completed / all scheduled appointments in the same population,
including unknown statuses in the denominator. The shared helper returns numerator,
denominator and half-up two-decimal percentage. Zero denominator yields null;
zero Completed in a nonempty cohort yields zero. These rates do not measure
clinical quality or doctor efficiency.

## Aggregation and consistency

The service accepts a validated range, optional session and injectable reference
time. It reuses shared aggregate resource limits, safe counts, rates, zero filling
and the existing response envelope. Six aggregations run sequentially: Doctor
snapshot, Department snapshot, scheduled cohort/global distinct references/trends,
doctor grouping, department grouping and global invalid scheduled-date diagnostics.
The router uses the existing read-only snapshot transaction wrapper. The same
session is passed through all six operations and directory lookups. Separate HTTP
requests have independent snapshots. generatedAt/evaluatedAt are shared request
reference times, not a MongoDB commit timestamp.

Date bounds precede workload grouping. Each dimension first groups by dimension
and normalized patient reference, then reduces to dimension counts, avoiding
unbounded patient-ID arrays. Directory lookups occur after grouping. MongoDB
facets limit returned rankings, summarize omitted rows and preserve diagnostics.
No whole collections are loaded into application memory and no per-row network
queries are issued. Directory scans, grouping and joins still depend on collection
size and have the shared 5000 ms limit per aggregate. Count conversion and composed
totals reject overflow; the API never silently rounds or fabricates zeros after a
query failure. Invalid appointment-date diagnostics cover the entire collection
because those records cannot be assigned to a period.

The service projects only professional display names, activity and necessary
reference IDs for attribution. No patient names, patient IDs, phone numbers,
doctor contact details, credentials, notes or reasons are returned. The endpoint
creates no analytics collections, modifies no records and adds no schema indexes.

## Index evaluation deferred to Step 6G

Doctor has unique userId and implicit unique _id indexes. Department has unique
name and implicit _id. User _id supports the account lookup. Appointment already
has `{doctor:1,appointmentDate:1,startTime:1}` and `{patient:1,status:1}`. Directory
_id indexes support joins after grouping. Doctor-prefixed date lookup can help
future doctor-filtered queries, but this endpoint has no doctor equality filter.

Evaluate these candidates using representative explain plans before adding any:

- `{appointmentDate:1,status:1}` for the overall selected-date cohort, also shared
  with Step 6C. Existing doctor-prefixed indexes do not efficiently serve a global
  date query without a doctor prefix.
- `{doctor:1,appointmentDate:1,status:1}` for potential future doctor-filtered
  scheduled-date/status queries; do not automatically duplicate the existing
  doctor/date/time index for this unfiltered report.
- `{department:1,appointmentDate:1,status:1}` for future department-filtered queries.
  No current appointment index begins with department.
- Date-leading indexes including doctor/department/patient/status might reduce
  fetch costs for grouping, but have substantial write/storage costs. Distinct
  grouping still needs evaluation; an index does not eliminate all group work.

Full directory snapshots and invalid-date diagnostics require broad scans.
Performance at production scale, multi-node replica-set behavior and suitable
production index rollout remain outside this step.

## Verification

Run `node --test server/test/*.isolated.test.js` for in-memory expression-evaluator
and HTTP/authentication tests. These exercise production aggregation expressions
against synthetic fixtures but do not substitute for MongoDB pipeline verification.
Run `MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test server/test/analytics.integration.test.js`
against only the dedicated local Docker replica set described in the test README.
The guarded suite creates a random disposable database and cleans only its owned
database. It verifies real directory joins, reference grouping, rankings, UTC
boundaries and snapshot behavior while another transaction updates directory
names/statuses and inserts an appointment. Existing Step 6C cases remain intact.

## Complete synthetic JSON response

The following response is generated from fixtures, not live data. Two doctors and
two departments have one inactive and one active profile each. Both doctor-role
User accounts match their profiles. One recorded patient has two Completed
appointments with the inactive doctor and historical department, plus one Pending
appointment with the active doctor and current department, on January 3. The
inactive doctor's current department differs from its appointment department.
No patient identifiers are included. Reference time is January 4, 2026 UTC.

GET `/api/analytics/clinical-activity?from=2026-01-03&to=2026-01-03`

```json
{
  "success": true,
  "generatedAt": "2026-01-04T00:00:00.000Z",
  "range": {
    "from": "2026-01-03",
    "to": "2026-01-03",
    "defaulted": false,
    "timezone": "UTC",
    "interval": "daily",
    "start": "2026-01-03T00:00:00.000Z",
    "endExclusive": "2026-01-04T00:00:00.000Z",
    "dateBases": {
      "clinical.workload": "Appointment.appointmentDate",
      "clinical.distinctPatients": "Appointment.appointmentDate",
      "clinical.completed": "Appointment.appointmentDate",
      "clinical.distinctCompletedPatients": "Appointment.appointmentDate",
      "clinical.completionRate": "Appointment.appointmentDate"
    }
  },
  "periodMetrics": {
    "scheduled": 3,
    "completed": 2,
    "distinctPatients": 1,
    "distinctCompletedPatients": 1,
    "completionRate": {
      "numerator": 2,
      "denominator": 3,
      "percentage": 66.67
    }
  },
  "currentSnapshot": {
    "scope": "Current Doctor profiles and Department records; independent of selected dates",
    "evaluatedAt": "2026-01-04T00:00:00.000Z",
    "doctors": {
      "total": 2,
      "active": 1,
      "inactive": 1,
      "unknownStatus": 0,
      "linkedAccounts": {
        "active": 1,
        "inactive": 1,
        "unknownStatus": 0,
        "missingReference": 0,
        "missingAccount": 0,
        "roleMismatch": 0,
        "activityMismatch": 0
      }
    },
    "departments": {
      "total": 2,
      "active": 1,
      "inactive": 1,
      "unknownStatus": 0
    }
  },
  "trends": [
    {
      "period": "2026-01-03",
      "start": "2026-01-03T00:00:00.000Z",
      "endExclusive": "2026-01-04T00:00:00.000Z",
      "effectiveStart": "2026-01-03T00:00:00.000Z",
      "effectiveEndExclusive": "2026-01-04T00:00:00.000Z",
      "metrics": {
        "scheduled": 3,
        "completed": 2
      }
    }
  ],
  "breakdowns": {
    "outcomes": {
      "Pending": 1,
      "Confirmed": 0,
      "Completed": 2,
      "Cancelled": 0,
      "Rejected": 0,
      "Unknown": 0
    },
    "doctors": {
      "rows": [
        {
          "id": "000000000000000000000001",
          "name": "Synthetic doctor A",
          "attribution": "directory",
          "directoryStatus": "inactive",
          "scheduled": 2,
          "outcomes": {
            "Pending": 0,
            "Confirmed": 0,
            "Completed": 2,
            "Cancelled": 0,
            "Rejected": 0,
            "Unknown": 0
          },
          "completionRate": {
            "numerator": 2,
            "denominator": 2,
            "percentage": 100
          },
          "distinctPatients": 1,
          "distinctCompletedPatients": 1
        },
        {
          "id": "000000000000000000000002",
          "name": "Synthetic doctor B",
          "attribution": "directory",
          "directoryStatus": "active",
          "scheduled": 1,
          "outcomes": {
            "Pending": 1,
            "Confirmed": 0,
            "Completed": 0,
            "Cancelled": 0,
            "Rejected": 0,
            "Unknown": 0
          },
          "completionRate": {
            "numerator": 0,
            "denominator": 1,
            "percentage": 0
          },
          "distinctPatients": 1,
          "distinctCompletedPatients": 0
        }
      ],
      "other": null,
      "ranking": {
        "limit": 20,
        "order": "scheduled descending, reference ascending",
        "totalGroups": 2,
        "returnedGroups": 2,
        "omittedGroups": 0,
        "population": "Groups with selected-period activity, including missing/invalid and dangling references",
        "displayNames": "Current directory names, limited to 160 Unicode characters",
        "distinctCountsAdditive": false
      },
      "diagnostics": {
        "missingOrInvalidReferenceAppointments": 0,
        "danglingReferenceAppointments": 0
      }
    },
    "departments": {
      "rows": [
        {
          "id": "000000000000000000000003",
          "name": "Synthetic historical department",
          "attribution": "directory",
          "directoryStatus": "inactive",
          "scheduled": 2,
          "outcomes": {
            "Pending": 0,
            "Confirmed": 0,
            "Completed": 2,
            "Cancelled": 0,
            "Rejected": 0,
            "Unknown": 0
          },
          "completionRate": {
            "numerator": 2,
            "denominator": 2,
            "percentage": 100
          },
          "distinctPatients": 1,
          "distinctCompletedPatients": 1
        },
        {
          "id": "000000000000000000000004",
          "name": "Synthetic current department",
          "attribution": "directory",
          "directoryStatus": "active",
          "scheduled": 1,
          "outcomes": {
            "Pending": 1,
            "Confirmed": 0,
            "Completed": 0,
            "Cancelled": 0,
            "Rejected": 0,
            "Unknown": 0
          },
          "completionRate": {
            "numerator": 0,
            "denominator": 1,
            "percentage": 0
          },
          "distinctPatients": 1,
          "distinctCompletedPatients": 0
        }
      ],
      "other": null,
      "ranking": {
        "limit": 20,
        "order": "scheduled descending, reference ascending",
        "totalGroups": 2,
        "returnedGroups": 2,
        "omittedGroups": 0,
        "population": "Groups with selected-period activity, including missing/invalid and dangling references",
        "displayNames": "Current directory names, limited to 160 Unicode characters",
        "distinctCountsAdditive": false
      },
      "diagnostics": {
        "missingOrInvalidReferenceAppointments": 0,
        "danglingReferenceAppointments": 0
      }
    }
  },
  "dataQuality": {
    "unknownStatus": 0,
    "missingPatientReferences": 0,
    "missingCompletedPatientReferences": 0,
    "invalidAppointmentDates": 0,
    "invalidDateScope": "All recorded appointments; invalid dates are excluded from scheduled-date metrics.",
    "referenceSemantics": "Distinct ObjectId patient references include dangling references and archived profiles. Missing/invalid references are excluded from distinct counts and diagnosed as appointment-record counts.",
    "directorySemantics": "Explicit boolean flags only; missing/malformed flags are unknownStatus. Profile status and linked account status are separate and do not establish historical activity or authentication eligibility.",
    "outcomeSemantics": "Current scheduled-cohort outcomes, not completion events, clinical quality or doctor efficiency."
  }
}
```

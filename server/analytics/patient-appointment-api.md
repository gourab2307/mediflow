# Patient and Appointment analytics

GET `/api/analytics/patients` and GET `/api/analytics/appointments` require the
existing Bearer authentication middleware and an active administrator account.
Both responses, including authentication errors, use `Cache-Control: private, no-store`.
No patient names, phone numbers, reasons, notes, account fields or record identifiers
are returned. Unknown database errors become a generic 500 response.

Only `from`, `to`, `interval` are accepted, each once as text. Dates must be real
YYYY-MM-DD UTC dates, supplied together. Omitting both selects the latest 30 UTC
calendar days including today. Intervals are daily (default, maximum 92 buckets),
weekly (Monday, maximum 52), monthly (maximum 24). Dates are inclusive, implemented
as [start, next-day-midnight). Natural bucket boundaries and clipped effective
boundaries are both returned. Only absent activity buckets receive zero values.

Patient `currentSnapshot` counts all Patient documents, including profiles without
User accounts. Exactly true is archived; all other legacy archive flags are active.
Gender and age distributions describe that same current population, independently
of the reporting range. Age is editable recorded age, with no birth date or reliable
observation date. Reporting accepts finite nonnegative safe whole numbers; the
schema has no upper age cap. Missing, string, negative, fractional, unsafe and
nonfinite ages are Unknown. Bands are inclusive 0–17, 18–30, 31–45, 46–60 and 61+.

Patient registrations use Patient.createdAt irrespective of current archive state.
Archive/Reactivate counts use audit-event createdAt; pre-audit history may be
incomplete. Distinct patient activity uses scheduled appointmentDate, including
archived profiles. It counts distinct ObjectId references, even dangling references,
rather than requiring a currently existing profile. Missing/malformed references
are excluded and reported as appointment-record counts, not distinct people.

FirstCompleted and returning partition classifiable distinct completed patients
in the selected scheduled cohort. The lookup checks all currently Completed
records for each selected patient, using the existing patient/status index prefix.
Earliest date in the range means firstCompleted; earlier means returning. Multiple
appointments in the range do not change that classification. Invalid completed
dates for a cohort patient make that patient unclassified. Invalid completed dates
anywhere prevent a claim of globally complete classification, since they cannot
be assigned to the reporting period. These are recorded MediFlow histories, not
claims about outside care or actual completion-event dates.

Appointments booked uses createdAt. Scheduled, outcomes, types and outcome trends
use appointmentDate. Outcomes describe the current status of the selected scheduled
cohort; updatedAt is never treated as a completion timestamp. Unknown statuses and
types remain separate buckets and reconcile with scheduled total. Completion rate
is Completed/all scheduled; cancellation rate is Cancelled/all scheduled; finalized
completion rate is Completed/(Completed + Cancelled + Rejected). Rates return
numerator, denominator and two-decimal half-up percentage. Empty denominators yield
null; genuine zero percentages remain zero.

Aggregations use indexed-style date bounds before cohort grouping, fixed-size
facets/distributions and bounded time-series output. No raw collections are loaded
into Node memory. Patient history is grouped before per-reference lookups, reduced
inside MongoDB and summarized before returning. Global date diagnostics and current
demographics necessarily scan their source populations. Each aggregate has a 5000 ms
limit. Count results and composed totals are checked for safe-integer overflow.
Queries run sequentially in one read-only snapshot transaction per HTTP response.
Services also accept an optional session for reuse by future composed reports.
`generatedAt`/`evaluatedAt` are the shared request reference time, not a database
commit timestamp. Separate requests have independent snapshots.

Invalid-date diagnostics cover all records in each source collection because an
invalid date cannot be assigned to a requested range. Missing timestamps are never
invented. Gender/type/status unknowns are explicit. Snapshot demographics reconcile
with total profiles; scheduled status and type distributions reconcile with scheduled
appointments. Database failures and integer overflow fail the request, rather than
returning false zero statistics. Five-second limits may reject large workloads;
performance and explain-plan verification remain part of Step 6G.

## Index evaluation

No indexes are added in Step 6C. Candidate indexes to evaluate with representative
explain plans in the dedicated performance stage are:

- Patient `{createdAt:1}` for registration range matches. Demographic scans still
  require the whole current profile population.
- PatientLifecycleEvent `{createdAt:1,action:1}` for date-range lifecycle grouping.
  Existing `{patient:1,createdAt:-1,_id:-1}` cannot efficiently serve global dates.
- Appointment `{createdAt:1}` for booking trends.
- Appointment `{appointmentDate:1,status:1}` for selected scheduled cohorts. The
  existing doctor/date/time index requires a doctor prefix and does not cover this.
- Appointment `{patient:1,status:1,appointmentDate:1}` for first-completed lookups.
  Existing `{patient:1,status:1}` already narrows each lookup; measure the benefit
  and write cost before extending or replacing that index.

No Atlas connections or production index creation are part of this step.

## Verification

`node --test server/test/*.isolated.test.js` runs the shared foundation, domain and
existing regression tests. Domain isolated tests evaluate production pipeline
expressions using a deliberately limited in-memory MongoDB evaluator. They do not
establish real database compatibility. Actual pipeline and concurrent-write snapshot
checks are in `server/test/analytics.integration.test.js`, using the existing guarded
random disposable database harness. See `server/test/README.md` for container setup.
Run with `MEDIFLOW_RUN_MONGO_INTEGRATION=1 node --test server/test/analytics.integration.test.js`.
The integration suite skips without explicit opt-in, never falls back to Atlas,
and cleans only its owned randomly named database.

## Synthetic response examples

These complete responses are generated from dummy fixtures at reference time
2026-01-04T00:00:00Z. Two profiles (one archived) have two currently Completed
appointments on January 3. One patient also has a Completed appointment on
December 1. A Pending appointment on January 3 belongs to the first-recorded
patient. Both profiles registered January 3. An Archive audit event is recorded
that day. No personal data is included in either response.

GET `/api/analytics/patients?from=2026-01-03&to=2026-01-03`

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
      "patients.registrations": "Patient.createdAt",
      "patients.archiveEvents": "PatientLifecycleEvent.createdAt",
      "patients.reactivateEvents": "PatientLifecycleEvent.createdAt",
      "patients.scheduled": "Appointment.appointmentDate",
      "patients.completed": "Appointment.appointmentDate",
      "patients.firstCompleted": "Appointment.appointmentDate",
      "patients.returning": "Appointment.appointmentDate"
    }
  },
  "periodMetrics": {
    "registrations": 2,
    "archiveEvents": 1,
    "reactivateEvents": 0,
    "scheduled": 2,
    "completed": 2,
    "firstCompleted": 1,
    "returning": 1,
    "unclassifiedCompletedPatients": 0
  },
  "currentSnapshot": {
    "scope": "Current registered Patient profiles, including archived profiles and profiles without login accounts",
    "evaluatedAt": "2026-01-04T00:00:00.000Z",
    "total": 2,
    "active": 1,
    "archived": 1
  },
  "trends": [
    {
      "period": "2026-01-03",
      "start": "2026-01-03T00:00:00.000Z",
      "endExclusive": "2026-01-04T00:00:00.000Z",
      "effectiveStart": "2026-01-03T00:00:00.000Z",
      "effectiveEndExclusive": "2026-01-04T00:00:00.000Z",
      "metrics": {
        "registrations": 2,
        "archiveEvents": 1,
        "reactivateEvents": 0,
        "unknownLifecycleEvents": 0
      }
    }
  ],
  "breakdowns": {
    "gender": {
      "Male": 1,
      "Female": 1,
      "Other": 0,
      "Unknown": 0
    },
    "ageBands": {
      "0–17": 0,
      "18–30": 1,
      "31–45": 0,
      "46–60": 0,
      "61+": 1,
      "Unknown": 0
    },
    "ageLabel": "Recorded patient age",
    "demographicScope": "Current registered profile snapshot"
  },
  "dataQuality": {
    "unknownGender": 0,
    "unknownAge": 0,
    "invalidRegistrationDates": 0,
    "invalidLifecycleDates": 0,
    "unknownLifecycleEvents": 0,
    "invalidAppointmentDates": 0,
    "invalidCompletedAppointmentDates": 0,
    "missingPatientReferences": 0,
    "missingCompletedPatientReferences": 0,
    "classificationComplete": true,
    "referenceSemantics": "Distinct ObjectId references, including dangling references. Missing or malformed references are excluded and counted as appointment records.",
    "historyLimitations": "Recorded lifecycle history may be incomplete before audit events were introduced. First/returning uses current Completed records across available history; invalid completed dates make that patient unclassifiable. Outside care is unknown.",
    "invalidDateScope": "All records in each source collection; invalid dates cannot be assigned to a selected period.",
    "ageLimitations": "Editable recorded whole-number age, not chronological age or age at consultation; no schema upper age limit."
  }
}
```

GET `/api/analytics/appointments?from=2026-01-03&to=2026-01-03`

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
      "appointments.booked": "Appointment.createdAt",
      "appointments.scheduled": "Appointment.appointmentDate",
      "appointments.outcomes": "Appointment.appointmentDate",
      "appointments.types": "Appointment.appointmentDate",
      "appointments.completed": "Appointment.appointmentDate",
      "appointments.cancelled": "Appointment.appointmentDate",
      "appointments.rejected": "Appointment.appointmentDate",
      "appointments.pending": "Appointment.appointmentDate",
      "appointments.confirmed": "Appointment.appointmentDate",
      "appointments.completionRate": "Appointment.appointmentDate",
      "appointments.cancellationRate": "Appointment.appointmentDate",
      "appointments.finalizedCompletionRate": "Appointment.appointmentDate"
    }
  },
  "periodMetrics": {
    "booked": 3,
    "scheduled": 3,
    "pending": 1,
    "confirmed": 0,
    "completed": 2,
    "cancelled": 0,
    "rejected": 0,
    "completionRate": {
      "numerator": 2,
      "denominator": 3,
      "percentage": 66.67
    },
    "cancellationRate": {
      "numerator": 0,
      "denominator": 3,
      "percentage": 0
    },
    "finalizedCompletionRate": {
      "numerator": 2,
      "denominator": 2,
      "percentage": 100
    }
  },
  "currentSnapshot": {},
  "trends": [
    {
      "period": "2026-01-03",
      "start": "2026-01-03T00:00:00.000Z",
      "endExclusive": "2026-01-04T00:00:00.000Z",
      "effectiveStart": "2026-01-03T00:00:00.000Z",
      "effectiveEndExclusive": "2026-01-04T00:00:00.000Z",
      "metrics": {
        "booked": 3,
        "scheduled": 3,
        "Pending": 1,
        "Confirmed": 0,
        "Completed": 2,
        "Cancelled": 0,
        "Rejected": 0,
        "Unknown": 0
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
    "types": {
      "In-Person": 2,
      "Teleconsultation": 1,
      "Unknown": 0
    }
  },
  "dataQuality": {
    "unknownStatus": 0,
    "unknownType": 0,
    "invalidCreatedAt": 0,
    "invalidAppointmentDate": 0,
    "invalidDateScope": "All recorded appointments; invalid dates are excluded only from their date-dependent metrics.",
    "outcomeSemantics": "Current recorded outcomes grouped by scheduled date, not status-change events or historical status snapshots."
  }
}
```

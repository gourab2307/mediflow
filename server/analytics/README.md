# Analytics foundation

The shared foundation supports Patient, Appointment, Clinical, Financial, Inventory and Overview endpoints.
No analytics collections or new schema indexes are introduced. See
[Patient and Appointment APIs](patient-appointment-api.md) for the Step 6C contract,
[Clinical activity API](clinical-api.md) for Step 6D, and
[Financial and Inventory APIs](financial-inventory-api.md) for Step 6E, and
[Centralized Overview](overview-api.md) for Step 6F.

readDateRange accepts from, to and interval as single strings. Supply both dates
or neither. The default is the last 30 UTC dates including today for every
interval. Reference time is injectable through options.now. Additional endpoint
query keys require allowedFields and separate value validation by that endpoint.
Use options.intervals to restrict a domain to daily/monthly. Existing Billing
and Inventory APIs do not accept weekly.

Inclusive selected dates become [start, endExclusive). Daily permits 92 buckets,
Monday-based weekly 52, monthly 24. Limits precede materialization. Each bucket
has natural boundaries and effective boundaries clipped to the selected range.
fillPeriods takes {period, metrics} rows and a zero template. Only absent periods
receive zero values. Null or incomplete observed metrics remain unchanged.

Metric definitions document source, scope, date basis, unit, rates and limitations.
Patient counts come from Patient, never User. Appointment outcomes describe the
current status of a scheduled cohort. updatedAt is not an event timestamp.
First recorded completed activity cannot establish care outside MediFlow.

Rates return numerator, denominator, percentage. A zero denominator returns null.
Zero percent remains zero. Inputs must be non-negative safe integers with
numerator <= denominator. BigInt arithmetic rounds half up to two decimal places.
Billing retains its existing capped-per-issued-invoice collection-rate numerator
and zero-billed behavior. Its private functions are not extracted here.

Integer paise are authoritative. Future aggregations must validate individual
amounts and aggregate using Decimal128/Long. Application totals use BigInt.
monetaryResult accepts exact integer representations, preserving null/incomplete
and overflow flags. It cannot recover precision lost in an earlier unsafe sum.
Reuse current Inventory diagnostics and Billing semantics, never subtract unrelated
period billing and payment totals. Unknown money is never silently zero.

responseEnvelope returns generatedAt, range, periodMetrics, currentSnapshot,
trends, breakdowns and dataQuality. range.dateBases maps metric IDs to their
actual date fields when several populations occur. Current snapshots have no
historical date basis. generatedAt is generation time, not an exact MongoDB
commit timestamp. Future snapshots should include evaluatedAt and scope metadata.

Future services accept validated ranges and optional sessions. Overview/report
reads share a bounded snapshot transaction, executing queries sequentially within
the session. Reuse common snapshotOptions, 5000 ms query limits and 20-row
breakdown/recent caps. Separate HTTP requests do not share an atomic view.
Avoid N+1 queries, unbounded results and premature analytics collections/indexes.

Future routes require protect and authorize('admin'), private/no-store caching,
query allowlists, bounded periods, aggregate-only projections and sanitized
errors. AnalyticsError uses status/message consistent with existing APIs.
Never expose patient names, phone numbers, notes, appointment reasons, passwords,
tokens or credentials.

Data-quality conventions:
- Missing doctor/department references retain stable groups when possible, with
  Unknown/Unattributed labels and missing-reference diagnostics.
- Unknown gender receives its own bucket.
- Missing, negative, fractional or non-finite recorded age is Unknown and counted
  as invalid. No chronological age is inferred.
- Unknown statuses remain in all-scheduled denominators with a diagnostic.
- Invalid timestamps are excluded only from timestamp-dependent metrics and
  counted separately. No timestamp is invented.
- Missing/invalid monetary values are null with incomplete diagnostics.
- Overflow is null with an overflow diagnostic.
- Valid empty populations produce genuine zero counts and amounts.
- Incompatible stock units are never added.

All unsupportedMetrics require additional trustworthy data or event history.
Run node --test server/test/analytics-foundation.isolated.test.js or the full
node --test server/test/*.isolated.test.js. No database is needed.

Step 6G measured all six endpoints on deterministic local datasets through 50,000
appointments, evaluated temporary candidate indexes and combined inventory snapshot
facets. Overview now uses 19 aggregations. See
[Performance verification and frontend integration map](performance-verification.md)
for measured results, proposed-only indexes, resource/security checks and limitations.

## Report exports

The authenticated export endpoint uses the same six services with an explicit
section and field registry. See the [CSV and PDF report export API](../reporting/report-exports-api.md).

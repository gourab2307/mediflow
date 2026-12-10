# Analytics and Reports final verification (Step 6J.5)

## Delivered module

Six administrator-only Analytics endpoints cover Overview, Patients,
Appointments, Clinical Activity, Financial and Inventory. The Overview combines
the five domain aggregates in one snapshot transaction. Shared UTC range
validation permits 92 daily, 52 Monday-start weekly or 24 monthly buckets;
Overview, Financial and Inventory support Daily and Monthly only. Current
snapshots are independent of selected reporting dates. Historical bookings,
scheduled appointments, invoice issuance, payments and recorded stock movements
retain their documented source dates. Billing and Inventory reporting reuse
authoritative domain helpers. Integer paise and nullable valuations are never
converted to floating-point money in the API. Bounded rankings preserve Other
totals and attribution diagnostics.

The administrator UI has seven sections. The six dashboards request only the
active section, validate response shape, cancel obsolete reads and distinguish
current snapshots from selected activity. Shared applied UTC dates carry across
sections; unsupported intervals require an explicit adjustment. Charts retain
pointer and keyboard inspection and exact selected-bucket values. Reports opens
without requesting an export. It supports six types and CSV/PDF, authenticated
binary fetch, safe filenames, Blob download cleanup, cancellation, duplicate
prevention, stale-response rejection and explicit retry.

Exports share one allowlisted normalized document and snapshot transaction.
CSV uses BOM/CRLF, exact decimal INR and formula-prefix protection. PDF is A4,
paginated and branded, with complete detail tables and sanitized 422 on glyphs
outside its standard font. Both formats have private, no-store responses and
bounded resources. An active administrator is required; inactive accounts and
other roles are rejected. No patient-level fields or raw database identifiers
are projected into exports. Authentication tokens stay in request headers.

## Verification

- Server isolated: 161 individual cases plus 8 parent entries, all passed.
- Disposable local MongoDB replica set: 143 individual cases plus 28 parent
  entries across Analytics, Billing, Inventory, patient archive and report
  exports, all passed. Databases were removed and the dedicated container stopped.
- Frontend: 42 Analytics and 9 Inventory utility/API cases, all passed.
- Targeted frontend ESLint and server production/isolated-test ESLint passed.
  A broader lint invocation still reports ten previously documented findings
  in `server/test/analytics.integration.test.js`; this is retained lint debt.
- JavaScript syntax checks, production Vite build, `git diff --check` and
  new-file whitespace checks passed. The existing main-chunk warning remains.
- Mocked Chrome regression checks cover all seven Analytics sections across
  light/dark themes and seven widths; Reports checks include real browser
  download events and inspected bytes from valid synthetic PDF/CSV fixtures.
  Billing and Inventory navigation smoke checks are within the Financial and
  Inventory scripts. These are browser tests against mocked APIs, not live data.
  No independent browser-to-disposable-backend run was added; the real backend
  route and binary contract were exercised by the local MongoDB integration
  suite, while browser download handling was exercised with synthetic bytes.

The Analytics integration suite compares patient populations, appointment
outcomes and rates, clinical directory/workload attribution, Billing issuance,
collections and outstanding balances, and Inventory valuation, health,
operations and movements against known synthetic records and management
responses. Report integration reconciles both formats with all six authoritative
responses. Auth, snapshot isolation, resource limits, disconnect cleanup and
private-field exclusions are exercised. The user also confirmed manual PDF and
CSV downloads after restarting a backend process that initially served the
older CSV-only route. This manual result is separate from the automated tests.

## Deployment notes and limitations

Restart all backend processes after deployment so the PDF route is active.
Export admission is limited to three per Node process, not across instances.
The response deadline is 20 seconds; canceled database sessions may complete
cleanup afterward while retaining their slot. PDF standard fonts omit Indic
scripts, emoji and the rupee sign; CSV preserves Unicode. A maximum 92-day
Overview sample produced 105 PDF pages. Spreadsheet software may round large
numeric cells; import CSV values as text for exact reconciliation. Production
Atlas latency, candidate index deployment and failover remain unverified by
the local replica-set runs. No production index change or dependency install
was made. The existing repository-wide lint backlog and Vite chunk warning are
deferred. Activity Logs, Settings, the live Admin Dashboard overview and report
history/scheduling/delivery remain outside this module.

See [performance verification](performance-verification.md), the
[backend export audit](../reporting/backend-verification-6j3.md), the
[export API guide](../reporting/report-exports-api.md), and the
[frontend guide](../../src/components/analytics/README.md) for measurements,
contracts and reproduction steps.

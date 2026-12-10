# Analytics frontend

`AnalyticsManagement.jsx` is lazy-loaded from the administrator dashboard. It owns
section navigation. Overview, Patients, Appointments, Clinical Activity, Financial and Inventory share
a reporting workspace. Reports is an explicit download workspace and does not fetch on entry. Mobile navigation
uses a native select; wider containers use keyboard-accessible section buttons.

## Modules and contract

- `analyticsApi.js`: authenticated, no-store GETs to the Overview, Patients, Appointments,
  Clinical Activity, Financial and Inventory endpoints, with a bounded request timeout, safe error messages,
  response validation and cancellation.
  A range key hides previous-range results immediately. Refresh may retain a
  same-range snapshot with an explicit stale label. Responses from cancelled
  requests cannot replace a newer result. A 403 removes the previous snapshot;
  a 401 delegates logout to AuthContext. There is no polling or persistent cache.
- `analyticsDateRange.js` validates inclusive UTC dates and limits requests to
  92 daily, 52 Monday-based weekly or 24 monthly buckets. Patients, Appointments and Clinical Activity support all
  three intervals. Overview, Financial and Inventory support Daily and Monthly. The applied dates and
  interval follow the active tab. Overview, Financial and Inventory prompt for a supported interval
  before fetching when Weekly is selected. Unapplied drafts belong to the tab
  and are discarded when leaving it. Reset applies the latest 30 days and Daily.
- `analyticsFormat.js`: reuses Billing's exact BigInt-backed paise formatter,
  preserves zero/null distinctions and formats UTC labels, counts and rates.
- `AnalyticsFilters.jsx`, `AnalyticsUi.jsx`: scoped controls, panels, KPI cards
  and loading skeletons using existing global theme tokens and Billing controls.
- `AnalyticsOverview.jsx`: currentSnapshot, periodMetrics, trends, breakdowns and
  dataQuality from the published backend contract. No source records or client
  invented growth statistics. Backend definitions remain authoritative.
- `AnalyticsPatients.jsx` shows the current registered profile population and
  demographics, selected-period registrations and lifecycle audit events, and
  distinct scheduled and completed patient references. Completed-patient
  classifications use the earliest scheduled date of a recorded Completed
  appointment. Diagnostics are aggregate-only.
- `AnalyticsAppointments.jsx` separates booking creation dates from scheduled
  appointment dates. Scheduled-cohort statuses and types reconcile to the
  scheduled total. Completion and cancellation use the full scheduled cohort.
  Finalized completion uses Completed, Cancelled and Rejected appointments.
- `AnalyticsClinicalActivity.jsx` separates current directory counts, account-link
  diagnostics, and selected-period workload. Rankings use stored appointment
  references and preserve server order, Other totals and unavailable distinct counts.
- `AnalyticsFinancial.jsx` separates the current all-time snapshot from issue-date
  and payment-date activity, using exact Billing paise formatting and separate
  historical issuance and collection rankings.
- `AnalyticsInventory.jsx` separates current stock valuation and overlapping
  alerts from recorded stock activity and bounded attribution rankings.
- `AnalyticsCharts.jsx`: responsive, unsmoothed SVG series, exact selected-period
  values, pointer/arrow-key/Home/End inspection and native period selects; outcome
  donut and server-ordered department bars. Null observations break lines rather
  than becoming zero. Department identifiers remain available for duplicate names.
- `AnalyticsReports.jsx` presents the six supported aggregate exports: Overview,
  Patients, Appointments, Clinical Activity, Financial and Inventory. It reuses
  the shared applied UTC range and `AnalyticsFilters`; custom draft dates are
  visibly distinct until applied. Unsupported Weekly intervals remain selected
  and block generation until explicitly changed. PDF and CSV are separate choices.
- `reportDownloads.js` validates configuration, builds the authenticated GET,
  checks the binary content type (and PDF signature), accepts only safe
  Content-Disposition filenames and falls back to a deterministic validated
  name. One click initiates one Blob download. Temporary links are removed and
  object URLs revoked. Nothing is stored as report history. Generation uses one
  AbortController, blocks duplicate clicks, cancels on tab exit or logout, and
  rejects stale responses. Retry requires a new click.

The export endpoint returns sanitized JSON errors: 400 invalid settings, 401
sign-in required, 403 active administrator required, 404 unknown type, 413
size/page limit, 422 PDF glyph limitation, 503 busy/deadline, and 500 source
integrity or unexpected failure. The UI does not echo arbitrary server messages.
PDF includes summary, a chart and complete A4 detail tables, possibly over many
pages; its font has limited glyph support. CSV preserves Unicode and exact
decimal INR text, though spreadsheets can round very large numeric cells unless
the value column is imported as text. See the backend export API guide.

Current active profiles/directory counts, outstanding balances and acquisition-cost
stock values are independent of the selected dates. Period bookings use createdAt;
scheduled outcomes use appointmentDate, issuance uses issuedAt and collections use
paymentDate. Period collections are neither profit nor settlement of the same
period's invoices. Void invoice payments remain historical collections. Current
stock alerts count items or batches separately; alert categories can overlap.
Incomplete costs remain unavailable. Diagnostics and report definitions are
available in the expandable footer. The dashboard is request-based, not streaming.

Desktop panels use independent 60/40 stacks; smaller containers use one column.
Motion uses the existing reduced-motion preference.

## Isolated verification (no database)

From the repository root:

```sh
node --test src/components/analytics/*.test.js src/components/inventory/*.test.js
npx eslint src/components/AnalyticsManagement.jsx src/components/analytics src/pages/AdminDashboard.jsx
npm run build
git diff --check
```

API tests use the documented synthetic examples in
`server/analytics/overview-api.md`, `server/analytics/patient-appointment-api.md`
and `server/analytics/clinical-api.md`.
The utility tests use fixture payloads and mocked fetch.
The requested browser review uses temporary Chrome/CDP scripts and synthetic API
responses outside the repository. Live end-to-end database verification remains a
separate check. Existing backend changes are outside this frontend step.

To verify manually, sign in as an active administrator and open Analytics > Reports.
Choose a report, preset or custom dates, supported interval, and format; inspect
the applied configuration summary before clicking Generate & Download. Check the
browser's downloaded PDF/CSV filename and contents, then repeat with Cancel and
an invalid or unsupported range. Test both themes and narrow viewports. Never
place a token in a download URL.

# Analytics report exports

`GET /api/analytics/reports/:reportType/export?format=csv&from=2026-12-01&to=2026-12-09&interval=daily`

`GET /api/analytics/reports/:reportType/export?format=pdf&from=2026-12-01&to=2026-12-09&interval=daily`

The Analytics router requires a Bearer token for an active administrator. Missing,
invalid or expired authentication returns 401. A doctor, patient or deactivated
account receives 403. Send the token in the Authorization header.

| Report type | Intervals |
| --- | --- |
| `overview` | daily, monthly |
| `patients` | daily, weekly, monthly |
| `appointments` | daily, weekly, monthly |
| `clinical-activity` | daily, weekly, monthly |
| `financial` | daily, monthly |
| `inventory` | daily, monthly |

Choose either `format=csv` or `format=pdf`. These are the only accepted query parameters: `format`,
`from`, `to`, `interval`. Supply each at most once. Dates are strict, inclusive
`YYYY-MM-DD` UTC dates and must be provided together. The default is the latest
30 UTC dates including today. Daily is the default interval. The shared Analytics
limits are 92 daily buckets, 52 Monday-start weekly buckets, and 24 monthly buckets.
Trend rows show effective clipped boundaries for partial buckets.

## Download

A successful response includes:

- `Content-Type: text/csv; charset=utf-8` or `application/pdf`
- `Content-Disposition: attachment` with a filename such as `mediflow-financial-2026-12-01-to-2026-12-09.pdf` or the same name with a `.csv` extension
- `Content-Length` in bytes
- `Cache-Control: private, no-store`
- `X-Content-Type-Options: nosniff`
- `Access-Control-Expose-Headers: Content-Disposition`

The filename uses the registered type and validated effective dates. The endpoint
builds the complete bounded file in memory before sending attachment headers.
It does not store reports or generate public links.

## CSV schema

There is a single header and a fixed long-format schema. The `section` column
identifies metadata, current snapshots, activity, trends, breakdowns, ranking
metadata, diagnostics, definitions and limitations. A group contains a category,
outcome or approved directory/snapshot display name where applicable. Trend
rows are chronological. Ranking rows retain server order, followed by Other
where the service supplies it. Empty rankings have ranking metadata with zero
returned groups.

```csv
section,group,bucket,start_utc,end_exclusive_utc,metric,unit,population,date_basis,value,availability
Selected financial activity,,,,,Currently Issued invoice value issued in the selected period,INR,Selected reporting dates,Invoice.issuedAt,5.00,
Trends,,2026-01-02,2026-01-02T00:00:00.000Z,2026-01-03T00:00:00.000Z,"Successful payments dated in the period, retaining payments on Void invoices",INR,Selected reporting dates,Payment.paymentDate,10.00,
Current inventory snapshot,,,,,Valuation / Usable Cost,INR,Current snapshot,,,Unavailable
```

The file is UTF-8 with a BOM for Excel detection. Records end in CRLF. Values
containing a comma, quote, CR or LF are double-quoted and embedded quotes are
doubled. Text beginning with a formula sign (`=`, `+`, `-`, `@`) after
optional Unicode whitespace, controls or format characters receives a leading
apostrophe. A tab, CR or LF anywhere in the leading whitespace/control prefix
also receives an apostrophe. This changes the CSV text intentionally. Numeric
fields from typed columns use a separate validated numeric path.

INR values are exact decimal strings with two fractional digits derived from
integer paise, without localized separators or currency symbols. Raw paise is
not duplicated. A spreadsheet can round numbers beyond its precision limit.
Import the value column as text for exact archival or reconciliation at that
scale. Genuine zero remains `0` or `0.00`. Null has a blank value with
`Unavailable` in the availability column. Rates retain server-supplied
numerators, denominators and percentages wherever the source exposes them.

## PDF layout and character support

The same registry and normalized document feed both renderers. PDF uses white
A4 portrait pages, a MediFlow wordmark, a first-page summary and one vector
comparison chart drawn from supported report metrics. Numbered detail tables
preserve all normalized sections and rows. Group and bucket headings show
population and effective dates. Continued pages repeat the table heading and
column labels. Each page has a page number and confidential administrative footer.

PDF displays monetary values with an INR prefix, Indian grouping and two exact
fractional digits. It formats normalized decimals using integer arithmetic.
Unavailable values appear as text. Chart bar lengths use approximate
coordinates on a shared zero-based scale, with exact labels and complete
detail tables. The CSV retains the machine-readable schema and has no charts or
summary duplication.

PDFKit uses the local standard Helvetica fonts, with supported Latin accents and
WinAnsi punctuation. The renderer normalizes canonical equivalents and line
breaks, and expands tabs to spaces. It returns HTTP 422 for unsupported glyphs,
including Indic scripts, emoji, and the rupee symbol. Use CSV to preserve Unicode
text that cannot be printed by the selected font. Neither renderer downloads fonts
or uses remote assets. PDF metadata uses only the registered title, MediFlow
branding and generation time.

## Privacy and resource limits

The registry defines individual fields and bounded ranking sections. The only
directory names included are doctor, department or supplier names supplied by
the authoritative report. The export omits record identifiers, contact fields,
clinical notes, transaction details and credentials. Acquisition costs preserve
the stock report's valuation and recorded-date semantics. Financial collections
retain historical successful payments on Void invoices. Current snapshots are
independent of the selected reporting dates.

Each export invokes one Analytics service inside a snapshot transaction. Limits
are 3 concurrent exports per process, 20 seconds after authorization and
validation, up to 42 aggregates across retries, up to 5 seconds per aggregate
and up to 5 seconds for transaction commit within the response deadline. A
disconnect aborts the budget. Timed-out work retains its slot until read and
render cleanup finishes. Both formats are bounded to 6,000 data rows and 4 KiB
of UTF-8 per cell. CSV retains its 2 MiB limit including the BOM. PDF adds
160 A4 pages and an 8 MiB output limit to bound print length and buffer size.
The PDF renderer checks the same deadline and yields to the event loop during
layout so timeout and disconnect signals can be processed. The row and byte ceilings allow the full
bounded Analytics schema while limiting memory. The deadline accommodates
the local larger-fixture Financial maximum of 5.339 seconds from Step 6G
and remains a guardrail rather than a production latency guarantee.

| Status | Meaning |
| --- | --- |
| 400 | Unsupported or missing format, invalid dates or interval, malformed, duplicate or unknown query |
| 401 / 403 | Authentication or authorization failure |
| 404 | Unsupported report type |
| 413 | An export bound would be exceeded |
| 422 | Text outside the PDF font repertoire. CSV remains available. |
| 503 | Busy or reporting execution budget exceeded |
| 500 | Source integrity or unexpected generation failure |

Errors use the existing JSON envelope and omit attachment headers. Limits
fail the whole export. Shorten the range where possible. An invalid current
financial source record can still make a shorter report unavailable.

### Frontend error handling

Every error body has exactly `{ "success": false, "message": "..." }` from this
route or its authentication middleware. Do not treat an error response as a
download. The router also applies `Cache-Control: private, no-store` to errors.

| Status | Response message | Frontend action |
| --- | --- | --- |
| 400 | Specific query validation message; invalid format says `Choose format=csv or format=pdf.` | Change report settings; do not retry unchanged. |
| 401 | `Authentication required. Please log in.`, `Invalid or expired authentication token.`, or `User account not found.` | Sign in again. |
| 403 | `You do not have permission to access this resource.` or the account deactivation message | Do not retry without an active administrator account. |
| 404 | `Unsupported report type.` | Correct the report type. |
| 413 | `The report exceeds the export size limit. Choose a shorter range.` or `The report exceeds the PDF page, row or byte limits. Choose a shorter range or export CSV.` | Shorten dates, or use CSV for a PDF-only limit. |
| 422 | `Some report text cannot be displayed by the PDF font. Export CSV to preserve the full text.` | Offer CSV for the same settings. |
| 503 | `Report exports are busy. Please retry later.` or `The export exceeded its reporting resource limit. Choose a shorter range or retry later.` | Retry later; offer shorter dates after repeated execution limits. |
| 500 | `Unable to generate this report. The source data may be incomplete or outside supported limits.` | Do not blindly retry unchanged; report an integrity or generation problem. |

The 3-export admission limit is per Node process. Multiple application instances
can therefore admit more than 3 exports in total. Deployments needing a global
limit require an external coordinator. The 20-second deadline is a response
deadline: canceled database sessions can finish cleanup after the response, and
retain their process slot until they do. A 92-day Overview PDF can be about 105
pages with the complete detail tables; it meets the page limit but is awkward
to read or print.

## Postman

Create a GET request to the endpoint above and set the report type, format and
optional date/interval parameters in Params. Set Authorization to Bearer Token
using an administrator token for the target environment, then use **Send and
Download**. Verify the headers and open the saved PDF in a local viewer or import
the CSV as UTF-8.
When testing non-admin or invalid queries, inspect the JSON response in Postman.

Report history, delivery and export scheduling are outside this API.

# Step 6J.3 backend verification

## Findings

No reproducible correctness, privacy, or resource cleanup defect was found. No
production code or Analytics contract changed. The focused regression now mixes
CSV and PDF requests at the three-slot admission boundary and verifies a slot
is reusable after completion. The PDF's standard font still cannot represent
Indic scripts, emoji, or the rupee symbol; those requests fail with sanitized
422 JSON and the same report can be exported as Unicode CSV.

The active-user lookup precedes the administrator role check. Missing, malformed,
and expired tokens fail with 401; inactive accounts and non-admin roles fail with
403. The registry contains exactly six report types, explicit source paths and
bounded group collections. The document projection never flattens raw source
objects. Synthetic private fields and ObjectId-like values did not appear in
either format. PDF metadata uses registered title, MediFlow author and generation
time. Download headers use validated type/date filenames, private no-store cache
policy and no-sniff. Validation happens before opening the export transaction.

CSV and PDF use the same normalized document from the authoritative aggregate
service in one snapshot transaction. Regression fixtures cover current snapshots,
selected activity, trends, rate components, historical and Other groups,
unavailable values, valuation diagnostics, exact integer-paise amounts, and
unsupported PDF glyphs. CSV retains BOM, CRLF, quoted commas/quotes/line breaks,
leading-formula protection, numeric zero, signed numeric fields and Unicode.
PDF checks A4, brand, page numbers, repeated headings, long names, exact INR,
empty tables, continuation and explicit size failures. Existing Billing PDFs
were exercised in the full integration run.

## Resource behavior

Limits remain 3 admitted exports per Node process, 20 seconds, 42 aggregate
calls across transaction retries, 6,000 normalized rows, 2 MiB CSV, 160 PDF
pages and 8 MiB PDF. One export occupies a slot through MongoDB transaction
cleanup and rendering. The budget cancels active reads on timeout or client
disconnect and the route removes cancellation listeners. Output is buffered
within limits before success headers; no persistent files are created. Existing
tests exercise timeout, disconnect, oversized output and rendering failure.
The mixed-format admission test verifies a fourth request gets sanitized 503
and a subsequent request succeeds after the first three complete.

The limit is per process, not global across instances. A deadline controls the
response, while an aborted database session may still be finishing cleanup.
The Overview PDF for a maximum 92-day range reached 105 pages in the synthetic
sample. This is within limits but cumbersome to read or print.

## Deterministic renderer measurements

Direct normalization and rendering used stable synthetic fixtures on this
machine, with no live data. Times below measure rendering only, exclude MongoDB
reads, network transfer and PDF page parsing. Each run was a single sample, so
these are diagnostic measurements, not latency guarantees. The separate real
MongoDB integration suite succeeded on disposable local replica-set databases.

| Scenario | Rows | CSV duration / bytes | PDF duration / bytes / pages |
| --- | ---: | ---: | ---: |
| One-day Appointments | 50 | 1.05 ms / 8,518 | 39.32 ms / 11,293 / 5 |
| 30-day Financial | 274 | 1.03 ms / 46,276 | 79.78 ms / 42,711 / 20 |
| 92-day Overview | 1,836 | 6.07 ms / 323,394 | 383.35 ms / 238,827 / 105 |
| 52-week Clinical Activity | 219 | 0.62 ms / 32,184 | 51.78 ms / 32,806 / 17 |
| 24-month Inventory | 755 | 2.79 ms / 127,910 | 150.70 ms / 90,182 / 43 |
| Dense 30-day Financial rankings | 504 | 2.51 ms / 73,888 | 145.97 ms / 68,082 / 34 |

All twelve measured renders succeeded. The isolated cancellation check and real
MongoDB maxTimeMS case returned 503; client disconnect canceled a read and ended
its session. Mixed concurrent exports admitted three and rejected the fourth
with 503. These checks exercise deadline and admission behavior without waiting
20 seconds in a benchmark.

## Verification and frontend contract

After the concurrency test change: 161 individual isolated cases plus 8 parent
entries passed; 143 individual MongoDB integration cases plus 28 parent entries
passed across the four existing suites and complete export suite (the export
suite contributes 6 individuals plus 1 parent). Frontend tests passed: 37
Analytics and 9 Inventory. Targeted ESLint, JavaScript syntax checks, production
build, `git diff --check` and new-file whitespace checks passed. The existing
Vite main-chunk warning remains. All disposable databases were removed and
the dedicated test container was stopped.

The frontend should accept a download only for HTTP 200 with CSV or PDF content
type. Errors use JSON `{ "success": false, "message": "..." }` without an
attachment header. Statuses: 400 change configuration; 401 sign in; 403 use an
active administrator; 404 correct report type; 413 shorten range or use CSV for
a PDF-only limit; 422 use CSV; 503 retry later or shorten a repeatedly slow
range; 500 surface a source-integrity/generation failure. Exact messages and
headers are in [the export API guide](report-exports-api.md).

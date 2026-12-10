# Activity Logs foundation

`ActivityLog` stores new, aggregate-safe administrative events. Call
`recordActivity({ actor: req.user, module, action, entity: { type, id }, metadata },
{ session })` inside the same MongoDB transaction as a critical business write.
The service validates before saving, and a failed audit insert must fail the
transaction. Step 7B integrates new writes into authentication, patient,
clinical, appointment, billing and inventory resource mutations. A successful
login is a separate security event. Repeated stock/payment idempotency keys and
unchanged lifecycle states do not create another event; unchanged editable
resource updates also skip audit creation.

Module/action and entity-type combinations are explicit in `activityCatalog.js`.
The summary is generated from code-owned text; callers cannot provide a free-text
summary. Metadata is a copied allowlist of non-negative safe integer aggregate
counts/paise, a bounded outcome code or a bounded status code. Unknown fields,
nested objects, passwords, tokens, consultation notes and patient details are
rejected. Actor role comes from the authenticated user, not request body data.
The model has strict fields, immutable values and application-level guards for
save updates, query updates/deletes/replacements and bulk writes. Direct MongoDB
collection access or privileged database writes bypass application middleware;
database permissions and operational controls remain necessary. Indexes serve
recent activity, module, actor and entity history queries.

Existing `PatientLifecycleEvent` records are canonical for archive/reactivation;
`InventoryBatchLifecycleEvent` is canonical for quarantine/release; and
`StockMovement` plus `InventoryOperation` represent historical stock actions.
Do not backfill those records into ActivityLog or dual-write the same logical
event. `GET /api/activity-logs` is administrator-only and merges these sources.
Stock movements are grouped by operation ID so a multi-batch stock transaction
appears once. Results are ordered by timestamp descending, then source rank and
source ID. `page` defaults to 1 and `limit` to 20 (maximum 100); optional
`search`, `module`, `action`, `role`, `from` and `to` filters are applied before
pagination. Dates are strict UTC calendar days and `to` is inclusive. Search
matches fixed safe summaries, codes and actor display names. Patient actors are
displayed as `Patient`; source reasons and clinical details are never projected.
Offset pages can shift when new events arrive between requests.

Run focused checks with `node --test server/test/activity-log.isolated.test.js server/test/activity-backend.isolated.test.js`.

# MediFlow deployment configuration

Pagination index rollout and the measured local query plans are documented in
[server/test/pagination-index-verification.md](server/test/pagination-index-verification.md).
Production startup does not disable Mongoose `autoIndex`, so coordinate index
creation and verification before deploying new schema declarations; do not use
`syncIndexes()` or assume that an environment variable disables automatic builds.

## Local development

Run Vite and the backend as usual. Without `VITE_API_BASE_URL`, Vite development uses `http://localhost:5001`. Without `CORS_ORIGINS`, non-production backend configuration allows `http://localhost:5173`. The backend uses port 5001 unless `PORT` is supplied. Copy the example files to local `.env` files and supply your own secrets; never commit real values.

## Frontend build

Set `VITE_API_BASE_URL` to the backend's absolute HTTP(S) origin before building, for example `https://api.example.com`. It is baked into the frontend bundle and is not secret. Production has no localhost fallback. The frontend expects the backend paths to remain under `/api`.
Production builds reject an HTTP API URL. Configure the actual HTTPS Render API origin in Vercel before building; local Vite development can continue to use HTTP on localhost. `vercel.json` rewrites client-side routes to `index.html` and sets document security headers. Its CSP is **report-only**: `connect-src 'self'` will report expected cross-origin API calls until the exact API origin is added. Validate reports in the deployed browser, add only the required API origin and any other verified sources, then switch to enforcement. Do not enforce the draft policy unchanged or add wildcard/script-unsafe directives to silence reports. Check that static assets and deep-link refreshes work after deployment.

## Backend

Set `MONGODB_URI` and `JWT_SECRET`. Set `CORS_ORIGINS` to a comma-separated list of exact frontend origins in production, for example `https://app.example.com,https://www.example.com`. No wildcard origins are accepted. Browser CORS does not authenticate requests; non-browser clients can still reach public endpoints. The hosting provider may set `PORT`. `GEMINI_API_KEY` and `GEMINI_MODEL` are optional for hospital features; the AI endpoint reports unavailability if either is missing. `AI_TOOL_DIAGNOSTICS=true` enables metadata-only tool logs; `AI_USAGE_DIAGNOSTICS=true` logs request outcome, duration, call counts and provider token counts when supplied. Neither logs prompts or IPs.
Production startup requires `JWT_SECRET` to be at least 32 UTF-8 bytes. Generate a random secret using a trusted secret manager or cryptographic generator; rotating it invalidates existing JWTs. Never put server credentials in `VITE_` variables. The API disables `X-Powered-By`, sends MIME-sniffing, frame and referrer protections, and sends HSTS in production. Verify HSTS only after HTTPS is active on the final API hostname. API responses use `Cache-Control: private, no-store` by default, including authenticated JSON and downloads; only the public directory intentionally replaces this with its short public cache policy.

Configure `trust proxy` only after verifying the hosting provider's proxy chain and which proxy sets `X-Forwarded-For`. The AI rate limiter uses `req.ip`; an incorrect setting can collapse all users to one IP or let clients spoof addresses. Do not enable it blindly.
The public doctor and department directory and overview have a separate process-local limit of 60 requests per IP per 15 minutes. Exceeded requests return 429 and `Retry-After`. This limit, like the auth and AI limits, resets on restart and is not shared across instances. Before public exposure, verify `req.ip` through the actual Render proxy using controlled requests, verify that forged forwarded headers cannot change the identity, and configure a narrowly scoped trusted-proxy setting only after the topology is confirmed. Add shared or edge abuse protection for unrestricted public traffic.

### Administrator bootstrap

The ignored local `server/createAdmin.js` script requires `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` from the environment (and `MONGODB_URI`); it accepts an optional `ADMIN_BOOTSTRAP_NAME`. The password must be at least 12 characters and at most 72 UTF-8 bytes. Run it only in an authorized provisioning environment and remove the bootstrap variables afterward. It never prints credentials. Rotate any administrator credentials created with the previous fixed-value script before public deployment, review privileged accounts, and keep the ignored script out of commits and deployment artifacts.

### Request tracking and operational errors

Every response receives a server-generated `X-Request-ID`; approved browser origins can read it through CORS. Ignore client-supplied request IDs. Use this ID to correlate a reported failure with server logs. Operational error logs are JSON records with a fixed event name, category, status, method and duration; they exclude URLs, bodies, tokens and raw exception objects. Hospital activity records are separate business audit data and retain their existing transaction behaviour. Unexpected API errors and unknown `/api` routes return safe JSON. Keep production log access restricted and avoid adding raw request or exception fields when forwarding logs to a hosting provider.

Malformed JSON returns 400, oversized general JSON returns 413, and unknown API paths return 404 in the `{ success: false, message }` shape. Specialized AI, billing and inventory handlers retain their own limits and messages. Invalid JWTs still return 401; a temporary authentication database lookup failure returns 503, so the browser should retain its valid local session and allow a later retry. Department and doctor routes use generic responses for unexpected failures rather than returning database exception text.

### Graceful shutdown

On SIGTERM or SIGINT, the process stops accepting HTTP connections, waits for active HTTP requests to finish, then disconnects Mongoose. The default deadline is **10 seconds** (`server/lifecycle/shutdown.js`). Repeated signals reuse the same shutdown operation. A failed close exits with an error status; when the deadline expires, the server closes remaining HTTP connections and terminates with an error status even if database close is stalled. The deadline does not guarantee completion of database transactions, provider work or external billing before forced exit. Configure the hosting provider's termination grace period to exceed this deadline, and check for interrupted operations using existing idempotency and audit workflows.

Before public deployment, verify safe 400/404/500/503 responses and request-ID correlation through the actual proxy, simulate a terminated instance with an in-flight request, confirm CORS exposes the ID only to approved origins, and check that log forwarding does not add sensitive fields. Browser lazy-import failure recovery and live database/provider outages have not been exercised in this offline phase.

## Authentication request limits

Login allows 30 requests per IP per 15 minutes, with a separate limit of five failed password attempts per normalized account identifier and IP pair per 15 minutes. Registration allows five requests per IP per 60 minutes. Exceeded limits return HTTP 429 with `Retry-After`. A successful login clears that account-and-IP failure count but not the login IP count. Concurrent checks for the same account-and-IP pair are serialized by rejecting an additional in-flight attempt. Account identifiers are stored only as process-keyed hashes in limiter memory; passwords and tokens are never stored there. The maps have fixed capacity and reject new keys when full rather than evicting active limits.

These limits are process-local, reset on restart, and do not coordinate across replicas. A distributed attacker can spread guesses across IPs and backend instances. Add shared or edge protection before unrestricted public deployment, and configure Express `trust proxy` only after verifying the actual proxy chain so `req.ip` cannot be spoofed.

## Bearer-token logout

`POST /api/auth/logout` requires the current bearer JWT. A successful database update increments the account's `authTokenVersion`, invalidating **all** previously issued JWTs for that account, including tokens held by other devices. An expired, invalid or already-revoked token cannot perform another logout. The JWT lifetime remains one hour; existing valid tokens continue to work until expiry or revocation. Explicit dashboard sign-out calls this endpoint with a five-second browser deadline, then clears local credentials regardless of the outcome. The sign-in page distinguishes confirmed all-device revocation from local-only sign-out. Passive cleanup after an API 401 and cross-tab storage synchronization clear local state without another logout request. A failed or timed-out request does not confirm revocation; a request that reached the server might still complete after the browser times out.

The frontend currently stores JWTs in `localStorage`, where JavaScript running in the page can read them. Server-side logout limits the lifetime of a copied token only after successful revocation; it does not remove this exposure. Serve both frontend and API over HTTPS in production, review the site's XSS defenses and security headers, and never place bearer tokens in URLs or logs.

## AI and Atlas prerequisites

The `mediflow` database must contain the version-controlled public knowledge chunks and a ready Atlas Vector Search index named `knowledge_vector_index` on `knowledgechunks.embedding`, 768 dimensions, cosine similarity. Run ingestion manually from `server/` after reviewing the knowledge source. Configure Gemini quota and provider credentials separately. This configuration does not deploy services or create the index.

## AI capacity limits

The AI route accepts only JSON up to 32 KB. Its default in-memory limit is 10 requests per IP per 15 minutes, one active request per IP and five active requests per process. Full tracking storage rejects new IPs without evicting active windows. HTTP 429 includes `Retry-After`; concurrency saturation returns HTTP 503 with a short retry hint. A request can make at most two distinct knowledge searches, while identical searches reuse the per-request result. These protections apply **only to one backend process** and reset on restart. Before unrestricted public access, add shared rate limiting or an appropriate edge control. Cancellation is propagated where supported; capacity remains held until tracked underlying work settles.

## AI privacy and medical safety

The public concierge screens obvious sensitive identifiers, clinical documents and clear emergencies before provider use. It also checks model-generated tool arguments and obvious unsafe medical claims in replies. Blocked input receives predefined guidance without a Gemini or embedding call. These are heuristic rules: they cannot guarantee de-identification or medical safety, and false positives or misses are possible. The chat UI warns users not to share identifiers, medical records, credentials or payment details. Messages and bounded history sent for normal requests may be processed by the external Gemini provider; review provider retention, region, terms and consent requirements before real patient use. Retrieved public knowledge is not a substitute for clinician review. Do not claim regulatory compliance based on these controls alone.

## AI cancellation and recovery

Each AI chat request has a 30-second overall deadline. The server listens for a premature response-socket close and aborts the request-scoped signal. Gemini generation and embedding calls use the installed SDK's `abortSignal` and a remaining-time HTTP timeout. Atlas vector aggregation receives a driver-supported signal plus `maxTimeMS`; public directory and slot helpers retain their existing database time limits but do not currently accept a signal. No new provider or tool call is scheduled after cancellation or deadline expiry. The frontend's New Chat aborts its fetch and ignores stale responses.

The SDK documents that aborting its client request does not necessarily cancel work or billing at the provider. The server retains a concurrency slot until tracked underlying promises settle, even after a timeout or client disconnect. An operation that never settles can therefore hold capacity indefinitely; restart the process after investigating persistent saturation, and monitor timeout, cancellation and provider-unavailable outcomes. Avoid automatic retries: they can multiply paid calls. If Gemini is unavailable, hospital features remain usable and AI returns a safe temporary error. If Atlas retrieval fails, the concierge reports that public knowledge is unavailable rather than inventing an answer; other permitted tools may continue while time remains.

### Public knowledge maintenance

From `server/`, review `ai/rag/knowledge/public-portal.json` against the product workflows, then run `npm run ai:ingest:dry-run`, `npm run ai:ingest`, and check that ingestion reports zero failures. Run `npm run ai:prune:preview` to inspect stale managed chunk IDs. After a backup and review, `npm run ai:prune:apply` explicitly removes them. Ingestion never prunes automatically. Do not run ingestion and pruning concurrently; the scope checks are not transactional. An empty or invalid source, incomplete ingestion, or unmarked legacy records prevent or limit deletion. See `ai/rag/README.md` for marker migration and limitations.

Run `npm run ai:evaluate -- --live` only when live retrieval evaluation is intended. The current 19-case synthetic dataset makes up to 19 Gemini query embedding calls and 19 Atlas searches, with no generation calls. Review top-1 accuracy, top-3 hit rate, no-match accuracy, failed cases and retrieval errors separately. Similarity scores are not confidence probabilities, and retrieved document labels are not claim-level citations.

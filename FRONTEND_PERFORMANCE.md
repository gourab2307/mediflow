# Frontend performance verification (Phase 7D)

## Build evidence

| Metric | Before Phase 7D | After Phase 7D | Change |
| --- | ---: | ---: | ---: |
| Entry JavaScript, raw | 701.71 KB | 270.92 KB | −430.79 KB (−61.39%) |
| Entry JavaScript, gzip | 202.67 KB | 86.77 KB | −115.90 KB (−57.19%) |
| CSS, raw / gzip | — | 90.72 KB / 15.36 KB | No CSS optimization was attempted |

The final production build used `VITE_API_BASE_URL=https://api.example.com npm run build` and emitted no Vite chunk-size warning. It predates this documentation-only change and matches the current application source. These are emitted file sizes, not measured browser transfer sizes or load times.

The landing route's static JavaScript dependency graph contains 25 chunks totaling 512,519 raw bytes and 167,603 summed gzip bytes. This graph is larger than the entry chunk alone and excludes chunks loaded only after later navigation or opening the floating concierge. Summed gzip sizes are not a network measurement; browser caching, compression headers, and request scheduling can change actual transfer costs.

## Implemented splitting

- `App.jsx` loads public pages, authentication, the dedicated AI page, and role dashboards by route. `ProtectedRoute` still checks access before a dashboard chunk renders. The shared `ConciergeProvider` remains outside the route `Suspense` boundary.
- `AdminDashboard.jsx` loads Patient, Doctor, Department, and Appointment Management on tab selection, using the existing tab loading pattern. Other admin tabs were already lazy.
- The public floating launcher loads `FloatingConciergePanel.jsx` on first opening; its conversation UI is in a separate `ConciergeChat` chunk. The loading fallback supports Escape and receives keyboard focus. The panel focuses its close control when ready; closing returns focus to the launcher.

## Verification

- Complete existing frontend Node test suite: **196 passed, 0 failed, 0 skipped**, with the established localhost development API value supplied by an in-memory test loader. No live API calls were made.
- ESLint on all four Phase 7D application files: **0 errors, 0 warnings**.
- `git diff --check`: passed.
- Source and emitted-chunk review confirms the route and panel split, provider placement, and protected-route boundary. Automated tests do not mount the React UI in a browser, so interactive navigation, focus, responsive layout, and real chunk-request timing remain unverified.

## Deferred work and limits

- No browser automation tool was available locally. Before release, manually check public navigation, unauthorized dashboard redirects, all dashboard tabs, concierge open/close/Escape/focus return, conversation continuity during route changes and pending requests, and desktop/mobile layouts. Use mocked AI responses; no live Gemini call is needed.
- Landing sections remain eager to preserve anchor navigation, layout stability, and existing data loading. Public overview, doctor preview, and department preview requests serve distinct data needs; no duplicate request was confirmed.
- The 129,406-byte brand PNG was left unchanged because available tooling did not establish a visually equivalent smaller asset.
- Lighthouse scores, real browser download totals, runtime responsiveness, and production network timings were not measured. Verify these in a deployed environment before claiming user-perceived gains.

For the current portfolio workload, Phase 7D implementation and offline verification are complete. Browser smoke verification remains an explicit pre-release check.

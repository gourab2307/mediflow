# MediFlow — AI-Powered Hospital Management System

MediFlow is a full-stack hospital management portfolio project with a public hospital portal and role-based workspaces for patients, doctors, and administrators. It brings appointment scheduling, clinical records, billing, inventory, and reporting into one application. A public AI concierge helps visitors navigate hospital services. The concierge is read-only: it cannot book appointments, process payments, access private patient records, or provide medical advice.

**[Live demo](https://mediflow-navy-eight.vercel.app/)** · **Project status:** Portfolio demonstration using fictional data, not a production clinical system.

## Implemented features

| Area | Current capabilities |
| --- | --- |
| Public hospital portal | Landing page, searchable public doctor and department directories, profile pages, appointment entry points, light and dark themes, and responsive navigation. |
| Patient dashboard | Account overview; doctor discovery; appointment booking, details, and eligible cancellation; released medical records and prescriptions; invoices, payment history, invoice PDFs, and available receipts; profile and password settings. |
| Doctor dashboard | Overview, assigned appointments and patient information, consultation drafts and finalization, prescriptions and PDF export, medical record release, availability schedules and exceptions, and profile settings. |
| Admin dashboard | Patient, doctor, department, and appointment management; invoice and payment recording; inventory; analytics and reports; activity logs; hospital and account settings. |
| Authentication | Patient registration and login, bcrypt password hashing, JWT-backed sessions and all-device logout revocation, protected routes, and server-enforced role and ownership checks. |
| AI concierge | Floating chat on public pages and a dedicated `/ai-concierge` page, shared in-memory conversation, public read-only tools, hybrid knowledge retrieval, retrieved source labels, and request safety controls. |

The administrative patient, doctor, and appointment lists use bounded server-side pagination, filtering, and deterministic sorting. Appointment booking and other supported writes retain their database transaction rules. The AI concierge does not perform hospital transactions or interpret clinical information. Demonstration content is fictional and is not a real hospital policy.

## Project screenshots

**Public landing page** — hospital introduction, navigation, and appointment entry points.

![MediFlow public landing page](<docs/screenshots/Screenshot 2026-12-23 at 3.11.16 AM.png>)

**Admin dashboard** — hospital overview and operational navigation.

![MediFlow admin dashboard overview](<docs/screenshots/Screenshot 2026-12-23 at 3.13.07 AM.png>)

**Patient dashboard** — appointments, released records, and billing at a glance.

![MediFlow patient dashboard overview](<docs/screenshots/Screenshot 2026-12-23 at 3.14.08 AM.png>)

**Doctor dashboard** — assigned work, consultations, and availability.

![MediFlow doctor dashboard overview](<docs/screenshots/Screenshot 2026-12-23 at 3.13.43 AM.png>)

**AI concierge** — dedicated public hospital-guidance chat interface.

![MediFlow AI concierge welcome screen](<docs/screenshots/Screenshot 2026-12-23 at 3.12.25 AM.png>)

## Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, Vite, JavaScript, React Router, Tailwind CSS v4, Lucide React, Motion for React |
| Backend | Node.js, Express, CommonJS, Mongoose |
| Data | MongoDB Atlas; Atlas Vector Search for public knowledge chunks |
| Authentication and documents | JSON Web Tokens, bcryptjs, PDFKit |
| AI | `@google/genai`, Gemini text generation, `gemini-embedding-001` embeddings at 768 dimensions |
| Testing and tooling | Node.js built-in test runner for backend and frontend tests, guarded MongoDB integration tests, ESLint, Vite production builds |

## System architecture

The Vercel-hosted React application calls the Render-hosted Express API. Express validates requests and enforces authentication, role permissions, and patient or doctor ownership before Mongoose reads and writes MongoDB Atlas. Clinical and financial workflows use their existing transaction and audit paths. The public AI route calls Gemini through bounded, read-only tools; public knowledge retrieval uses Gemini embeddings and Atlas Vector Search. See [deployment configuration](DEPLOYMENT.md) and the [RAG guide](server/ai/rag/README.md) for operational details.

```mermaid
flowchart LR
    subgraph Vercel["Vercel · React frontend"]
        Public[Public portal]
        Patient[Patient portal]
        Doctor[Doctor portal]
        Admin[Admin portal]
    end
    subgraph Render["Render · Node.js / Express REST API"]
        Auth[JWT authentication and role authorization]
        Hospital[Hospital routes and transactions]
        AI[Public AI concierge route]
    end
    Public --> Hospital
    Public --> AI
    Patient --> Auth
    Doctor --> Auth
    Admin --> Auth
    Auth --> Hospital
    Hospital --> Atlas[(MongoDB Atlas)]
    AI -->|public data tools| Atlas
    AI --> Gemini[Google Gemini]
```

### Database relationships

The diagram shows the principal Mongoose references. Optional links and unique indexes determine the one-to-zero-or-one relationships; each child record with a required reference belongs to one parent. Prescriptions are **embedded fields** in `Consultation` and `MedicalRecordRelease`, not a separate collection.

```mermaid
erDiagram
    USER o|--o| PATIENT : account
    USER ||--o| DOCTOR : account
    DEPARTMENT o|--o{ DOCTOR : assigned_to
    PATIENT ||--o{ APPOINTMENT : books
    DOCTOR ||--o{ APPOINTMENT : attends
    DEPARTMENT ||--o{ APPOINTMENT : scheduled_in
    DOCTOR ||--o| DOCTOR_AVAILABILITY : schedule
    APPOINTMENT ||--o| CONSULTATION : has
    CONSULTATION ||--o| MEDICAL_RECORD_RELEASE : released_as
    APPOINTMENT ||--o| INVOICE : billed_by
    INVOICE ||--o{ PAYMENT : receives
    INVENTORY_ITEM ||--o{ INVENTORY_BATCH : stocked_in
    SUPPLIER ||--o{ INVENTORY_BATCH : supplies
    INVENTORY_BATCH ||--o{ STOCK_MOVEMENT : records

    CONSULTATION {
        ObjectId appointment
        PrescriptionArray prescriptions
    }
    MEDICAL_RECORD_RELEASE {
        ObjectId consultation
        PrescriptionArray snapshot_prescriptions
    }
```

`MedicalRecordRelease` also references its appointment, patient, doctor, and department directly; invoices reference the same appointment parties. Department heads optionally reference a doctor. The inventory movement also references its item, optional destination department, and recording user. These direct references are omitted from the diagram to keep it readable.

## Local setup

**Prerequisites:** Node.js and npm, a MongoDB connection, and optional Gemini API access for the AI concierge. A ready Atlas Vector Search index and ingested public knowledge are needed for RAG. See [deployment configuration](DEPLOYMENT.md) for the index, CORS, proxy, and production settings.

1. Clone the repository and install both dependency sets:

   ```bash
   git clone https://github.com/gourab2307/mediflow.git
   cd mediflow
   npm ci
   cd server
   npm ci
   ```

2. Create local configuration files from the placeholders. Fill in your own values; never commit real credentials:

   ```bash
   cp .env.example .env
   cd ..
   cp .env.example .env
   ```

   The backend requires `MONGODB_URI` and `JWT_SECRET`; production requires a secret of at least 32 UTF-8 bytes and an exact `CORS_ORIGINS` allowlist. `GEMINI_API_KEY` and `GEMINI_MODEL` are optional for non-AI hospital features. Vite development uses `http://localhost:5001` when `VITE_API_BASE_URL` is absent; production builds require an explicit HTTPS API origin. In development, the backend allows the local Vite origin by default. Keep real `.env` files out of version control.

3. Start the backend from `server/`:

   ```bash
   cd server
   node index.js
   ```

4. In a second terminal, start the frontend from the repository root:

   ```bash
   npm run dev
   ```

   Open the local URL printed by Vite, usually `http://localhost:5173`. The backend uses port `5001` unless `PORT` is set. To use knowledge retrieval, configure the Atlas index and ingest the reviewed public documents as described in the [RAG guide](server/ai/rag/README.md).

### Fictional demo hospital data

The opt-in [demo seeder](server/scripts/seedDemoHospital.js) defines ten departments and 28 fictional doctor profiles, with linked doctor accounts and UTC availability. It counts existing records, plans only the deficit, and refuses to alter unrelated records to force an exact total. Previewing reads the configured database; applying requires an explicit confirmation and writes newly generated credentials to an owner-only file outside the repository. **The seed has passed offline tests but has not been run against the live database.** Review the script and database target before use.

## AI concierge architecture

The public `POST /api/ai/chat` endpoint accepts a message and up to five completed conversation turns. The floating assistant and `/ai-concierge` page share in-memory chat state; New Chat clears it. The server sends bounded history to Gemini while keeping its system instruction separate. Gemini may call allowlisted read-only tools for public departments, doctors, doctor details, and available slots. It may also call `searchKnowledge` for registration, appointments, billing, portal guidance, and FAQs. That tool embeds the query and searches version-controlled public chunks in MongoDB Atlas Vector Search (`knowledge_vector_index`, cosine similarity, top three, 0.80 minimum score). Answers can display retrieved document titles as knowledge sources. These are retrieved references, **not claim-level citations**.

```mermaid
flowchart LR
    Visitor[Visitor] --> UI[Floating or full-page chat]
    UI -->|message and bounded history| API[Express AI route]
    API --> Guards[Rate, privacy and safety guards]
    Guards --> Gemini[Gemini generation and function calling]
    Gemini -->|read-only live tools| Directory[(Doctors, departments and slots)]
    Gemini -->|searchKnowledge| Embed[Gemini query embedding]
    Embed --> Search[Atlas Vector Search]
    Search --> Chunks[(Public knowledge chunks)]
    Chunks -->|retrieved content and metadata| Gemini
    Chunks -->|actual document IDs and titles| Sources[Server source collector]
    Directory -->|public results| Gemini
    Gemini -->|final response| API
    Sources --> API
    API -->|reply and retrieved source labels| UI
```

The route limits requests to 10 per IP per 15 minutes, one active request per IP, and five active requests per backend process. It enforces a 32 KB JSON body limit, bounded history, tool-call and retrieval budgets, and a 30-second overall deadline. The frontend can cancel requests; the backend propagates cancellation where its SDK and database operations support it. Provider and retrieval failures return safe errors. Heuristic input and output screening blocks obvious sensitive data and unsafe medical responses, but cannot guarantee de-identification or medical safety. Ordinary hospital features can operate when the optional AI provider is unavailable.

## Security and performance

Backend authorization checks protect patient and doctor data independently of frontend routing. Authentication has separate login, failed-login, and registration limits; logout revokes prior JWTs for that account across devices. The API uses exact-origin CORS, safe error responses and request IDs, structured operational logging, security headers, and private no-store caching for API responses and downloads. Public directory and AI requests have separate process-local guards. These controls reduce risk but do not make the application suitable for real patient data.

Patient and appointment page queries have three schema-declared compound indexes selected from a disposable MongoDB benchmark. On its 10,000-patient/50,000-appointment synthetic dataset, representative patient, admin appointment, and patient-scoped appointment pages examined **10,000 → 11**, **50,000 → 10**, and **5,000 → 10** documents respectively; results and counts were unchanged. These are local query-plan measurements, not production endpoint latency. See [index verification](server/test/pagination-index-verification.md).

Public routes, dashboard modules, and the floating concierge panel load in separate frontend chunks. The measured entry JavaScript fell from **701.71 KB to 270.92 KB raw (61.39% smaller)** and from **202.67 KB to 86.77 KB gzip (57.19% smaller)** in the [Phase 7D build comparison](FRONTEND_PERFORMANCE.md). The entry chunk is not the complete landing-page download; no browser load-time or Lighthouse improvement was measured.

## Testing and knowledge evaluation

From `server/`, run `npm test` for offline mocked AI regression tests. From the repository root, run `VITE_API_BASE_URL=https://api.example.com npm run build` to check a production frontend build without contacting the API. Guarded MongoDB integration tests require the disposable local replica set described in [the test guide](server/test/README.md). Public knowledge is maintained manually with dry-run ingestion, normal ingestion, stale-chunk preview, and explicit pruning; see the [RAG maintenance guide](server/ai/rag/README.md).

The [Phase 7E offline verification](PHASE_7E_VERIFICATION.md) recorded **222 backend tests passed, 0 failed, 41 skipped** (39 gated database integration tests and two opt-in benchmarks) and **201 frontend tests passed, 0 failed**. A separate [guarded MongoDB integration run](server/test/pagination-index-verification.md) passed **218/218** after the pagination indexes were added. The new demo seeder has **four focused offline tests passing**; it has not been database-tested or applied. These results come from separate runs, not a single end-to-end production test.

The reported live maintenance check found **seven documents, ten expected and managed chunks, zero stale chunks, and zero deletions**. The **19-question synthetic retrieval evaluation** reported **15/16 top-1 hits (93.75%)**, **16/16 hits at top three (100%)**, **3/3 no-match cases (100%)**, and **zero retrieval errors** at the unchanged 0.80 threshold. The sole top-1 miss concerned whether a doctor's general availability guarantees an open slot; a relevant document was in the top three. Similarity is not a confidence probability. Evaluation and maintenance commands are documented in the RAG guide; they make live provider and/or database requests when explicitly run.

## Project structure

```text
mediflow/
├── src/
│   ├── components/          # Public sections, dashboard modules, and AI chat UI
│   ├── context/             # Authentication and theme providers
│   ├── pages/               # Public and role-based pages
│   └── App.jsx              # Frontend routing
├── server/
│   ├── ai/                  # Concierge, public tools, safety, and RAG pipeline
│   ├── models/              # Mongoose data models
│   ├── routes/              # Hospital and AI HTTP routes
│   ├── middleware/          # Authentication, authorization, and request guards
│   ├── scripts/             # Opt-in fictional demo data seeder
│   ├── test/                # Offline and guarded database tests
│   └── index.js             # Express entry point
├── README.md
├── DEPLOYMENT.md
└── vercel.json              # SPA routing and frontend response headers
```

## Limitations and deployment requirements

MediFlow is a portfolio demonstration, not a production clinical system. [Render Free instances](https://render.com/docs/free) can have cold-start delays. Rate limits and concurrency counters are process-local and need shared or edge protection before unrestricted public access. Express proxy trust remains unconfigured: the Render proxy chain and spoof-resistant client-IP handling have not been verified, so IP-based limits may group visitors behind a proxy. The Vercel CSP is report-only; its exact API origin and enforcement still require deployment validation. JWTs remain in browser `localStorage`. Provider cancellation may not stop provider-side work or billing, and a stalled operation can hold a concurrency slot. Live provider and database outage behavior remains unverified. Safety screening is heuristic, the retrieval evaluation set is small, and source labels are not claim-level citations. There is no clinical validation or regulatory compliance claim. Use fictional data and do not submit real patient records to the public concierge. Review [deployment requirements](DEPLOYMENT.md) before any broader use.

## Author

**Gourab Taran** · [GitHub](https://github.com/gourab2307)

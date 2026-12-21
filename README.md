# MediFlow — AI-Powered Hospital Management System

MediFlow is a full-stack hospital management portfolio project with public hospital pages and role-based workspaces for patients, doctors, and administrators. It combines appointment, clinical, billing, and operational workflows with a public AI concierge for hospital service guidance. The concierge is read-only: it cannot book appointments, process payments, access private patient records, or provide medical advice.

**Project status:** Implemented portfolio prototype. It is not a production-ready clinical system.

## Implemented features

| Area | Current capabilities |
| --- | --- |
| Public hospital portal | Landing page, searchable public doctor and department directories, profile pages, appointment entry points, light and dark themes, and responsive navigation. |
| Patient dashboard | Account overview; doctor discovery; appointment booking, details, and eligible cancellation; released medical records and prescriptions; invoices, payment history, invoice PDFs, and available receipts; profile and password settings. |
| Doctor dashboard | Overview, assigned appointments and patient information, consultation drafts and finalization, prescriptions and PDF export, medical record release, availability schedules and exceptions, and profile settings. |
| Admin dashboard | Patient, doctor, department, and appointment management; invoice and payment recording; inventory; analytics and reports; activity logs; hospital and account settings. |
| Authentication | Patient registration and login, JWT-backed sessions, password hashing, protected routes, and role-based access for patients, doctors, and administrators. |
| AI concierge | Floating chat on public pages and a dedicated `/ai-concierge` page, shared in-memory conversation, public read-only tools, hybrid knowledge retrieval, retrieved source labels, and request safety controls. |

The UI exposes only the actions described above; the AI concierge does not perform hospital transactions or interpret clinical information. Some content is fictional demonstration content and should not be treated as a real hospital policy.

## Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, Vite, JavaScript, React Router, Tailwind CSS v4, Lucide React, Motion for React |
| Backend | Node.js, Express, CommonJS, Mongoose |
| Data | MongoDB Atlas; Atlas Vector Search for public knowledge chunks |
| Authentication and documents | JSON Web Tokens, bcryptjs, PDFKit |
| AI | `@google/genai`, Gemini text generation, `gemini-embedding-001` embeddings at 768 dimensions |
| Testing | Node.js built-in test runner for mocked AI regressions; frontend production build |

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

   The backend requires `MONGODB_URI` and `JWT_SECRET`. `GEMINI_API_KEY` and `GEMINI_MODEL` are optional for non-AI hospital features. Vite development uses `http://localhost:5001` when `VITE_API_BASE_URL` is absent; production builds require an explicit API origin. In development, the backend allows the local Vite origin by default.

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

## AI concierge architecture

The public `POST /api/ai/chat` endpoint accepts a message and up to five completed conversation turns. The floating assistant and `/ai-concierge` page share in-memory chat state; New Chat clears it. The server sends bounded history to Gemini while keeping its system instruction separate. Gemini may call allowlisted read-only tools for public departments, doctors, doctor details, and available slots. It may also call `searchKnowledge` for registration, appointments, billing, portal guidance, and FAQs. That tool embeds the query and searches version-controlled public chunks in MongoDB Atlas Vector Search (`knowledge_vector_index`, cosine similarity, top three, 0.80 minimum score). Answers can display retrieved document titles as knowledge sources. These are retrieved references, **not claim-level citations**.

```mermaid
flowchart LR
    Visitor[Public visitor] --> UI[Floating or full-page concierge]
    UI -->|message and bounded history| API[Express AI route]
    API --> Guards[Rate, concurrency, privacy and safety guards]
    Guards --> Service[Concierge service and Gemini]
    Service -->|read-only tools| PublicDB[(Public doctor, department and slot data)]
    Service -->|searchKnowledge| Embed[Gemini query embedding]
    Embed --> Search[Atlas Vector Search]
    Search --> Chunks[(Managed public knowledge chunks)]
    Service -->|reply and retrieved source titles| UI
```

The route limits requests to 10 per IP per 15 minutes, one active request per IP, and five active requests per backend process. It enforces a 32 KB JSON body limit, bounded history, tool-call and retrieval budgets, and a 30-second overall deadline. The frontend can cancel requests; the backend propagates cancellation where its SDK and database operations support it. Provider and retrieval failures return safe errors. Heuristic input and output screening blocks obvious sensitive data and unsafe medical responses, but cannot guarantee de-identification or medical safety. Ordinary hospital features can operate when the optional AI provider is unavailable.

## Testing and knowledge evaluation

From `server/`, run `npm test` for offline mocked AI regression tests. From the repository root, run `VITE_API_BASE_URL=https://api.example.com npm run build` to check a production frontend build without contacting the API. Public knowledge is maintained manually with dry-run ingestion, normal ingestion, stale-chunk preview, and explicit pruning; see the [RAG maintenance guide](server/ai/rag/README.md).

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
│   ├── middleware/          # Authentication and authorization
│   └── index.js             # Express entry point
├── README.md
└── DEPLOYMENT.md
```

## Limitations and deployment requirements

MediFlow is a portfolio prototype, not a production-ready clinical system. The rate limiter and concurrency counters are in memory and apply to one process; shared or edge protection is needed before unrestricted public access. Provider cancellation may not stop provider-side work or billing, and an underlying operation that never settles can hold a concurrency slot. Live provider and database outage behavior remains unverified. The evaluation set is small, safety screening is heuristic, and retrieved references do not prove every answer claim. There is no clinical validation or regulatory compliance claim. Use fictional development data and do not submit real patient records to the public concierge. Review [deployment requirements](DEPLOYMENT.md) before hosting or real patient use.

## Author

**Gourab Taran** · [GitHub](https://github.com/gourab2307)

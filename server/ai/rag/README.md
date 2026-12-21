# Public knowledge ingestion

Run from `server/`:

- `npm run ai:ingest:dry-run` counts version-controlled documents and chunks. It does not connect to MongoDB or call Gemini.
- `npm run ai:ingest` connects to the configured `mediflow` database, embeds changed chunks and upserts them into `knowledgechunks`. Run manually after reviewing the public knowledge text.

The source is `knowledge/public-portal.json`. Each document has a stable `id`, `title`, `category`, `source`, and `paragraphs`. Content is public product guidance only. Edit the source and rerun ingestion to update changed chunks; old records are not deleted automatically. Chunk IDs use `document-id:chunk-index` and unchanged chunks with a valid 768-dimensional vector are skipped.

The chunker defaults to 1,200 characters with 120-character overlap for split paragraphs. Ingestion uses two concurrent workers. Embeddings use `gemini-embedding-001`, 768 dimensions, and `RETRIEVAL_DOCUMENT`; future queries should use `RETRIEVAL_QUERY`.

The Atlas Vector Search index `knowledge_vector_index` targets `knowledgechunks.embedding` with 768 dimensions and cosine similarity. Use `npm run ai:search -- "How do I book an appointment?"` from `server/` to test semantic retrieval manually. The retrieval service embeds the question with `RETRIEVAL_QUERY`, searches 100 candidates, returns at most three public chunks, and defaults to a minimum similarity score of 0.80. This score is a vector similarity measure, **not a confidence probability**. An empty result means no chunk met the threshold; service failures are classified separately. The public concierge now exposes retrieval as the allowlisted `searchKnowledge` Gemini tool. Hybrid answers can combine it with read-only live directory and slot tools. Knowledge queries are bounded, obvious personal identifiers are rejected, and at most three public chunks without embeddings are returned to Gemini. Empty matches and retrieval failures are distinct; failures do not disable other tools when request time remains. The 0.80 similarity cutoff is a relevance filter, not proof that a response is correct.

The chat API may attach `sources: [{ documentId, title }]` to an assistant response when `searchKnowledge` actually retrieved chunks. Sources are deduplicated per response and never derive from Gemini-written text. Internal paths, scores, embeddings and chunk contents are excluded from the client response. The UI labels these as retrieved knowledge sources; they are **not** claim-level citations or proof that every sentence is supported.

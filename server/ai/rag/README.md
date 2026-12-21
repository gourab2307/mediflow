# Public knowledge ingestion

Run from `server/`:

- `npm run ai:ingest:dry-run` counts version-controlled documents and chunks. It does not connect to MongoDB or call Gemini.
- `npm run ai:ingest` connects to the configured `mediflow` database, embeds changed chunks and upserts them into `knowledgechunks`. Run manually after reviewing the public knowledge text.

The source is `knowledge/public-portal.json`. Each document has a stable `id`, `title`, `category`, `source`, and `paragraphs`. Content is public product guidance only. Edit the source and rerun ingestion to update changed chunks; old records are not deleted automatically. Chunk IDs use `document-id:chunk-index` and unchanged chunks with a valid 768-dimensional vector are skipped.

The chunker defaults to 1,200 characters with 120-character overlap for split paragraphs. Ingestion uses two concurrent workers. Embeddings use `gemini-embedding-001`, 768 dimensions, and `RETRIEVAL_DOCUMENT`; future queries should use `RETRIEVAL_QUERY`.

The Atlas Vector Search index `knowledge_vector_index` targets `knowledgechunks.embedding` with 768 dimensions and cosine similarity. Use `npm run ai:search -- "How do I book an appointment?"` from `server/` to test semantic retrieval manually. The retrieval service embeds the question with `RETRIEVAL_QUERY`, searches 100 candidates, returns at most three public chunks, and defaults to a minimum similarity score of 0.80. This score is a vector similarity measure, **not a confidence probability**. An empty result means no chunk met the threshold; service failures are classified separately. The public concierge now exposes retrieval as the allowlisted `searchKnowledge` Gemini tool. Hybrid answers can combine it with read-only live directory and slot tools. Knowledge queries are bounded, obvious personal identifiers are rejected, and at most three public chunks without embeddings are returned to Gemini. Empty matches and retrieval failures are distinct; failures do not disable other tools when request time remains. The 0.80 similarity cutoff is a relevance filter, not proof that a response is correct.

The chat API may attach `sources: [{ documentId, title }]` to an assistant response when `searchKnowledge` actually retrieved chunks. Sources are deduplicated per response and never derive from Gemini-written text. Internal paths, scores, embeddings and chunk contents are excluded from the client response. The UI labels these as retrieved knowledge sources; they are **not** claim-level citations or proof that every sentence is supported.

## Knowledge maintenance

Edit the seven public documents in `knowledge/public-portal.json` after checking the linked application workflows. Keep document IDs stable when updating a topic; use a new ID only for a new topic. Do not add patient data, clinical guidance, invented policies or unverified hospital details. From `server/`, run:

1. `npm run ai:ingest:dry-run` — validate and count source chunks without network access.
2. `npm run ai:ingest` — embed only changed chunks and upsert them. It also marks unchanged legacy chunks as belonging to this managed corpus without regenerating embeddings. Confirm `failed: 0` before pruning.
3. `npm run ai:prune:preview` — read MongoDB and list obsolete managed chunk IDs; no writes.
4. `npm run ai:prune:apply` — explicitly delete the listed obsolete chunks after a second scope check. Take a database backup first.

Pruning refuses an empty or invalid source manifest, incomplete current ingestion, or more than 5,000 managed records. It only examines records marked `public-portal-v1`; unrelated records and unmarked legacy records are excluded. Run ingestion once to mark existing valid chunks before relying on pruning. Removed documents and shortened documents become stale when their old chunks have this marker. Preview and apply should run while ingestion and other maintenance are stopped. Revalidation and exact record filters reduce races but do not provide an atomic transaction; concurrent writers can still change results. Normal ingestion never deletes chunks. Verify the preview, especially after deleting source documents.

## Retrieval evaluation

`evaluation.json` contains 19 synthetic questions with expected document IDs or an expected no-match. `npm run ai:evaluate -- --live` explicitly runs sequential live retrieval; there is no default live mode. It makes up to one query embedding request and one Atlas vector search per case (19 of each for the current dataset), and **no Gemini text-generation calls**. Each case uses the existing top-3 and 0.80 threshold. Review retrieval errors separately from relevance failures. Top-1 accuracy and hit rate at top K are calculated over completed relevant cases; no-match accuracy is calculated over completed unrelated cases. A score is cosine-based similarity, not a probability of correctness or safety. The small synthetic set is a regression aid, not proof of clinical or production suitability; do not change the threshold based on mocked scores. Retrieved source labels show which documents were fetched, not which specific answer claims they support.

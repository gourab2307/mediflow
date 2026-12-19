# Medical record release contract

`MedicalRecordRelease` is a single immutable patient-facing snapshot for one finalized consultation and appointment. It stores diagnosis, treatment recommendations, optional prescriptions, and an optional follow-up date. Internal clinical notes, observations, symptoms, and other private consultation fields are excluded.

The unique consultation and appointment indexes permit one release per consultation and appointment. The model rejects ordinary updates and deletes through Mongoose APIs. Corrections and amendments require a separate future workflow with a new record type or explicit versioning policy; editing a release in place is not supported.

Releases are created only by an active assigned doctor through `POST /api/doctor/consultations/:appointmentId/release` with `{ "confirmRelease": true }`. `GET` at the same path returns the release status and safe preview. The service verifies a Completed appointment, finalized consultation, matching references, and authenticated `releasedBy`; creation and a safe activity event share one transaction. Repeated releases return the existing record. There is no automatic release or historical backfill. Database-level writes outside Mongoose must remain restricted to trusted maintenance processes.

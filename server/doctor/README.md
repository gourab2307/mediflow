# Doctor backend contracts and limits

## Doctor settings API

All endpoints require `Authorization: Bearer <JWT>` for an active doctor account with an active Doctor profile linked to that User ID. Responses use `Cache-Control: private, no-store`; none accepts query parameters. Success responses have `success: true`; errors have `success: false` and a safe `message`. Doctor settings are scoped to the authenticated account.

### GET `/api/doctor/settings/profile`

No request body. Returns HTTP 200 with `{ "success": true, "data": { "doctor": { "id", "name", "phone", "bio", "specialization", "qualification", "experience", "consultationFee", "department": { "id", "name" } | null, "availabilityStatus", "profileImage", "updatedAt" }, "account": { "id", "name", "email", "role", "updatedAt" } } }`. The response excludes passwords, token versions and patient information. Professional and account fields listed here are current values.

### PUT `/api/doctor/settings/profile`

Supply at least one of `name`, `phone`, or `bio`, and no other fields. Example: `{ "name": "Dr Asha Rao", "phone": "+91 98765 43210", "bio": "General medicine" }`. Strings are trimmed. Name is required when supplied (maximum 120 characters); phone is required when supplied (maximum 40 characters, phone characters only); bio may be empty (maximum 2,000 characters). Control characters are rejected. Returns HTTP 200 with the same `data` shape as GET. Doctor and User names change atomically. Email, role, department, specialization, qualification, experience, consultation fee and activation state are read-only. An unchanged update succeeds without a new audit event.

### PATCH `/api/doctor/settings/availability-status`

Body must be exactly `{ "availabilityStatus": "Unavailable" }` or `{ "availabilityStatus": "Available" }`. Returns HTTP 200 with the same profile `data` shape. The change participates in the doctor booking lock transaction. `Unavailable` blocks new bookings while existing assigned appointments remain accessible and manageable. An unchanged value succeeds without a new audit event.

### POST `/api/doctor/settings/password`

Body must contain exactly `{ "currentPassword": "existing password", "newPassword": "different password of at least 8 characters" }`. New passwords must be 8 or more characters and no more than 72 UTF-8 bytes. Returns HTTP 200: `{ "success": true, "message": "Password changed. Sign in again on all devices." }`. The password hash, token version and audit record change atomically. All prior JWTs, including legacy tokens without a version claim, become invalid; the doctor must log in again. Passwords and hashes are absent from responses and audit metadata.

### Errors and activity

- `400`: invalid or extra body fields, invalid value, or query parameters.
- `401`: missing, invalid or expired JWT, including a token invalidated by a password change.
- `403`: wrong role, inactive User or Doctor, or incorrect current password.
- `404`: Doctor profile missing.
- `409`: concurrent account/profile change or unavailable password change due to an invalid or exhausted token version.
- `500`: transaction or audit failure; writes are rolled back. `503`: timed-out profile read.

Successful changes are visible to administrators through Activity Logs: `Clinical/DoctorSelfProfileUpdate`, `Clinical/DoctorSelfAvailabilityChange`, and `Authentication/DoctorPasswordChange`. These events use code-owned summaries and contain no profile bio or credentials.

## Consultation backend limits

- Finalized consultations are immutable through the ordinary doctor draft and finalization APIs. Corrections require a separate, audited amendment workflow; none is implemented yet. Direct database writes are outside these API guarantees.
- Prescription PDFs use current hospital settings and current doctor and patient profile details at download time. These identity details are not historical snapshots. The appointment date and finalized consultation content come from stored records.
- PDFKit's built-in fonts do not support every Unicode glyph. Downloads reject unsupported clinical text with HTTP 422 so medication instructions are not silently altered. Hospital issuer text follows the existing hospital PDF presentation fallback.
- A finalized consultation may have no prescription; in that case the prescription PDF endpoint returns HTTP 409. Historical completed appointments without structured consultations remain readable as legacy history and cannot produce this PDF.
- No electronic signature, registration number, inventory deduction, or clinical recommendation generation is supplied by the backend.

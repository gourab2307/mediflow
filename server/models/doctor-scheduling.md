# Doctor schedule model contract

`DoctorAvailability` is optional. A doctor with no document is **legacy/unconfigured**, not automatically unavailable. Creating these models does not create schedules or change existing appointments.

- `weeklyHours` contains exactly seven entries in Sunday (0) through Saturday (6) order. Each day's empty interval list means a day off; consecutive non-overlapping intervals can represent breaks. Times are UTC `HH:mm`, with an exclusive end time. Intervals cannot cross UTC midnight; split overnight work across adjacent weekdays.
- `slotDurationMinutes` defaults to 30 and permits safe integer values from 5 through 120. `revision` starts at zero for future optimistic concurrency checks.
- `DoctorScheduleException` contains one UTC-midnight calendar date per doctor. It represents either full-day leave or up to sixteen ordered, non-overlapping blocked intervals. Its optional reason is limited to 500 characters.
- Future schedule mutation APIs and booking validation must acquire the existing `Doctor.bookingLock` in the **same transaction** as their schedule and appointment writes. Schedule revision checks alone do not serialize a booking against a concurrent availability change.

## Doctor management API (Step 10F.2)

All endpoints require an active doctor account, are scoped to its Doctor profile, and send `Cache-Control: private, no-store`. Reads use snapshot transactions. Mutations use the doctor booking lock, a snapshot transaction, and a safe activity event.

- `GET /api/doctor/availability` returns `{configured:false, timezone:"UTC", revision:0, slotDurationMinutes:null, weeklyHours:null, updatedAt:null}` when absent. No document is created by a read.
- `PUT /api/doctor/availability` accepts `expectedRevision`, seven ordered `weeklyHours`, `slotDurationMinutes`, and optional `timezone:"UTC"`. First creation uses revision 0 and returns revision 1; later writes compare the current revision and increment it. A stale revision returns 409.
- `GET /api/doctor/availability/exceptions?from=YYYY-MM-DD&to=YYYY-MM-DD` lists at most 366 UTC dates. With no range, it starts today and spans 90 inclusive days. A supplied range may span at most 366 inclusive days.
- `PUT /api/doctor/availability/exceptions/:date` replaces that date's exception using `expectedRevision`, `fullDay`, optional `blockedIntervals`, and optional `reason`. First creation uses revision 0 and returns revision 1. Later updates require the current revision. `DELETE /api/doctor/availability/exceptions/:date?expectedRevision=N` removes only the matching revision; stale writes return 409. Existing exception documents without a revision are treated as revision 0. Dates must be UTC calendar days.
- A schedule write that would invalidate a future Pending or Confirmed appointment returns 409 with only `appointmentId`, UTC `date`, `startTime`, and `endTime`. Validation examines at most 1,000 future appointments; if more are present, it rejects the write rather than allowing an unchecked conflict. No appointment is cancelled or moved.
- Bookings do not yet consume these schedules. Slot generation and booking-route validation are later work.

## Available slot read (Step 10F.3)

`GET /api/doctors/:id/available-slots?date=YYYY-MM-DD` requires an authenticated active admin or patient. Dates are UTC calendar days from today through today plus 90 days, inclusive. The response gives `date`, `timezone:"UTC"`, `configured`, `slotDurationMinutes`, `slots`, and `total`. Missing availability returns `configured:false` with no fabricated slots. A configured day off or full-day exception returns an empty list.

Slots start at the beginning of each weekly interval and advance by the configured duration; a trailing fragment shorter than one slot is not offered. Blocked intervals and Pending or Confirmed appointments use half-open overlaps, so adjacent times remain available. Today's slots that have started are excluded. The read uses a snapshot and examines at most 1,000 appointments for the day. `isBookableSlot` in `doctor/availableSlots.js` is the reusable exact-slot check for the later booking transaction, which must acquire `Doctor.bookingLock` first. The booking route enforces exact configured slots and applies exceptions to legacy doctors after acquiring Doctor.bookingLock. Unconfigured doctors otherwise retain legacy booking behavior.

## Focused concurrency verification (Step 10F.5)

Disposable replica-set tests held booking and schedule requests at the shared Doctor lock and released each side first. Booking-first requests preserved the appointment and rejected conflicting leave or weekly changes; schedule-first requests committed the leave or hours and rejected booking. Concurrent weekly updates with one expected revision produced one success and one 409. Exception PUT/PUT and PUT/DELETE races now require revisions and produce one success and one 409, preventing silent lost updates. Failed transactions left no appointment, schedule or audit partial writes. Cancelled and Rejected appointments released future slots in the slot API. Existing appointments remained protected from hours changes that would break exact slot alignment.

Limits: a schedule write checks at most 1,000 future active appointments and rejects larger populations; the slot API checks at most 1,000 appointments on a day. Exception documents created before revision support are read as revision 0. Direct database writes bypass API locking and revision rules.

# Medora — Telehealth & Appointment SaaS

**Medora** is a bilingual (FA/EN) multi-tenant telehealth and appointment
platform: patients discover doctors, compare earliest open slots on the
Jalali calendar, and (in later phases) book and visit online; clinics get
their own private tenant space with schedules, reception and subscriptions.

Built as a production-grade front-end portfolio project by a front-end
engineer with a healthcare-platform background.

## Phase 1 — what is in this build

- **Scaffold** — Next.js App Router, strict TypeScript, Tailwind CSS v4,
  next-intl with FA (RTL, Jalali dates) / EN (LTR, Gregorian), dark/light
  mode via next-themes.
- **Design system** — semantic tokens (deep teal `#0F766E` primary, amber
  `#D97706` accent, warm off-white light background), base components
  (Button, Card, Badge, Input/Select, Skeleton), a shared motion system
  (120ms / 200ms tokens, card lift, button press, reduced-motion safe)
  and a global pointer-cursor pass for interactive elements.
- **Landing page** — hero with doctor search, how-it-works, specialty
  grid, featured doctors, and a "For clinics" SaaS section with a
  validated lead form (React Hook Form + Zod).
- **Doctor discovery (core)** — public `/doctors` with URL-synced search
  and filters: text search (doctor/clinic, both languages), specialty,
  city, insurance, visit type (in-person/online), and sorting including
  **earliest available slot**. Filter/sort/availability logic lives in a
  shared pure library (`src/lib/doctors.ts`) driven by `searchParams`,
  so every search is a shareable link.
- **Doctor detail** — bio, clinic (tenant) info, accepted insurances,
  fees, and a 7-day availability preview. Display only — booking arrives
  in Phase 3.
- **Seed data** — in-memory seed library: 14 doctors, 8 specialties,
  3 clinics, 5 cities, 5 insurers, fully bilingual. No database yet
  (Prisma + Neon arrive in a later phase).

## Phase 2 — what is in this build

- **OTP auth (demo mode)** — phone + one-time code login mirroring the
  proven Qestino approach: codes are stored only as HMAC hashes, expire
  in 2 minutes, allow 5 attempts and are rate-limited per phone. The
  session is an HMAC-signed, httpOnly cookie (30 days). Demo mode
  (`DEMO_OTP=true`) returns the code to the login page and enables the
  one-click demo accounts; it must never be on in a real deployment.
  Unregistered numbers get a distinct, localised "unknown user" message
  — only the seeded demo accounts can sign in.
- **Demo accounts** — patient `09120000001`, doctor `09120000002`,
  clinic secretary `09120000003`, platform admin `09120000004`.
- **Multi-tenancy (clinic = tenant)** — doctors and secretaries are
  bound to exactly one clinic; the platform admin is cross-tenant;
  patients are not tenant-bound. All tenant-bound queries go through a
  single scoping layer (`src/lib/tenant.ts`) that requires a validated
  tenant context: a tenant asking for another clinic's doctors, staff
  or records is rejected with `TenantAccessError`, and forged contexts
  (unknown clinic, malformed shape) are rejected too. Panel pages
  re-derive the context from the user record, never from the cookie
  claim alone.
- **Tenant isolation tests** — 17 tests prove clinic A can never see
  clinic B's data through the scoping layer, including forged and
  mismatched-context cases.
- **Role guards + panel shells** — server-side guards send anonymous
  visitors to `/login` and wrong-role users to their own panel. The
  four shells — `/panel/patient`, `/panel/doctor`, `/panel/clinic`,
  `/panel/admin` — share a panel layout showing who is signed in, their
  role and their clinic, with live tenant-scoped data (a secretary sees
  only her own clinic's doctors; the admin sees all clinics). Full
  panel features arrive in Phases 4–5. The site header reflects the
  signed-in state (panel link + logout).

State management is split by layer: Zustand for ephemeral client UI
(favourite doctors), TanStack Query wired for server state, and the URL
as the source of truth for discovery filters.

## Phase 3 — what is in this build

- **Working-hours model** — each doctor's week is start/end hours plus a
  slot length (30 min); the day's slot start times are *derived* from
  the working hours, never hand-listed, so the engine and the UI can
  never disagree about what a slot is.
- **Slot generation (pure, shared)** — `src/lib/booking.ts` generates a
  day's slots from working hours and excludes non-working days, past
  slots and slots already taken by a `booked` appointment. Discovery
  (Phase 1) now reads availability from this same generation against
  the real store — one source of truth for "free".
- **Booking engine invariants** — enforced in exactly one place, the
  `AppointmentStore`, whose mutations are synchronous check-and-set
  (conflict check and insert in the same tick, no `await` between):
  1. **No overlap** — at most one `booked` appointment per
     doctor+date+time; a concurrent loser gets `slot_taken`.
  2. **No past bookings** — slots at or before now are rejected
     (`in_the_past`); past appointments cannot be cancelled or
     rescheduled (`appointment_past`).
  3. **Ownership** — patients only ever touch their own appointments
     (`not_owner`).
  4. **Tenancy** — every appointment is stamped with its doctor's
     `clinicId` by the engine (never from client input), so
     tenant-scoped listing stays exact.
  5. **Lifecycle** — cancel frees the slot immediately; reschedule
     claims the new slot under the full rule set *before* freeing the
     old one, so a failed move keeps the original booking.
  A dedicated concurrency test fires 8 parallel booking attempts at one
  slot and asserts exactly one winner, seven `slot_taken` rejections
  and exactly one stored appointment. (In the Phase 8 database these
  invariants map to a unique constraint plus the same single write
  path.)
- **Booking API** — Zod-validated routes with session auth and
  patient-role checks: `GET /api/doctors/:id/slots`,
  `GET /api/doctors/:id/availability`, `GET|POST /api/appointments`,
  `POST /api/appointments/:id/cancel`,
  `POST /api/appointments/:id/reschedule`. Errors are stable
  machine-readable codes (`slot_taken`, `in_the_past`, `not_owner`, …)
  that the client localises.
- **Jalali booking calendar** — one underlying Gregorian date model,
  two calendar faces: FA renders a Jalali month grid (Saturday-first,
  Persian digits, green dot = free slots, red dot = fully booked), EN
  renders the Gregorian month. Booking is optimistic — the slot is
  claimed in local state instantly and rolled back with a localised
  message if the API rejects it. The patient panel lists the patient's
  appointments with optimistic cancel and reschedule (the booking
  surface; visit history and records arrive in Phase 4).

## Phase 4 — what is in this build

- **Patient dashboard** — the patient panel now opens with the next
  upcoming appointment (highlighted, from the real booking store), the
  upcoming list with cancel/reschedule (Phase 3), visit history,
  medical record, live notifications and the profile form — all scoped
  to the signed-in patient alone.
- **Visit history + medical record** — past visits are real data: two
  completed visits (different doctors, different clinics/tenants) are
  seeded into the same AppointmentStore the booking engine uses, via
  its seed-only insert (the engine itself rightly refuses to book the
  past). Each visit can carry a structured prescription (drug, dosage,
  bilingual instructions, doctor's notes) and attached documents,
  served owner-only by `GET /api/patient/record`.
- **Documents** — patients upload lab results / imaging / other files,
  optionally linked to one of their own visits. Validation mirrors
  Qestino's uploader: JPG/PNG/WebP/PDF, ≤ 2 MB, declared size
  cross-checked against the payload; files are stored as data URLs in
  memory (demo storage — production object storage arrives in
  Phase 8). List responses carry metadata only, never the payload.
  Delete is owner-only (`403 not_owner` otherwise).
- **Profile** — view/edit with React Hook Form + Zod on the client and
  the same rules re-checked on the server, including the real Iranian
  national-code checksum, birth-date sanity, gender and blood-type
  enums. Edits persist in the in-memory user store for the session.
- **Live reminders via SSE** — `GET /api/patient/notifications/stream`
  is a Server-Sent Events endpoint (one-way server → client, so SSE
  over WebSocket: plain HTTP, native EventSource reconnect, mirrors
  Qestino's choice). Booking lifecycle actions (booked / cancelled /
  rescheduled) persist a notification and push it live to the open
  panel; connecting also delivers a deduplicated reminder for the next
  upcoming appointment. The persisted feed
  (`GET|POST /api/patient/notifications`, mark one/all read) is the
  source of truth — the stream is a live hint, so a reconnect never
  loses an unread item. **Limitation:** the pub/sub is in-process
  memory, so events only reach subscribers on the same instance;
  Phase 8 replaces the store with the database.

## Phase 5 — what is in this build

- **Doctor panel (full)** — the doctor's own queue (today / upcoming /
  history, own appointments only), their patient list (distinct patients
  with visit counts and last visit, derived from the real appointment
  store), and **working-hours management**: the doctor edits their
  weekly schedule (days, start/end, slot length) and the change flows
  into the real slot engine — discovery, the slots/availability
  endpoints and booking generate from the new hours on the next read.
  **Schedule-edit behaviour for existing bookings:** future bookings
  whose slot the new schedule no longer offers are *surfaced* in the
  response and the UI as an affected-bookings warning; they are never
  deleted, moved or cancelled by the edit — they keep holding their
  original slots until the patient reschedules or cancels.
- **Complete visit + prescription** — the appointment's own doctor
  marks a booked/checked-in visit completed and writes a structured
  prescription into the same RecordStore the patient reads in their
  Phase 4 medical record. The patient is notified (`visit_completed`,
  plus `prescription_ready` when a prescription was written).
  Completing a cancelled appointment is a `409 already_cancelled`;
  another doctor's appointment is `403 not_owner` (same clinic) or
  `403 tenant_access_denied` (another clinic).
- **Clinic panel (secretary, full)** — today's reception queue for the
  secretary's clinic only, with **check-in**: the lifecycle is now
  `booked → checked_in → completed` (plus `booked → cancelled`). A
  checked-in appointment still holds its slot and can no longer be
  cancelled or rescheduled by the patient — the booking engine answers
  `409 already_checked_in`. Check-in notifies the patient.
- **Clinic doctor management** — the secretary lists the clinic's
  doctors, adds a new doctor (name, specialty, fee, visit types,
  insurances) who appears in public discovery immediately with
  generated availability, and deactivates/reactivates doctors. A
  deactivated doctor disappears from discovery and the doctor page,
  the slots/availability endpoints answer `404`, and new bookings are
  rejected (`409 doctor_inactive`) — existing appointments remain.
- **Clinic settings** — name, address, phone and accepted insurances
  for the secretary's own clinic, reflected in discovery and doctor
  pages on their next read.
- **Tenant isolation, extended** — every Phase 5 function derives its
  scope from the signed-in user record: a doctor has no doctor-id input
  to forge (a mismatched one in a request body is rejected `403`), a
  secretary's queue/check-ins/doctor management/settings can neither
  read nor affect another clinic (`403 tenant_access_denied`, zero
  effect), and a doctor's queue is own-only even inside the same
  clinic. New isolation tests cover queue scoping, schedule ownership,
  prescription-write ownership, check-in scoping, doctor
  add/deactivate scoping and settings scoping.
- **One shared in-memory directory** — Phase 5 is the first phase where
  API routes *mutate* data that server-rendered pages read (clinic
  settings on the doctor page, the doctor list in discovery). The
  directory arrays and all stores are therefore pinned to `globalThis`
  (the pattern Prisma uses for its client): a Next.js production build
  can give RSC and route-handler layers separate module instances, and
  the pin guarantees exactly one shared directory/store per process.
  For the same reason the API error mappers recognise domain errors
  structurally (name + code), not only by `instanceof`. Phase 8
  replaces all of this with the database.

## Stack

Next.js · React · TypeScript (strict) · Tailwind CSS · next-intl ·
next-themes · Zustand · TanStack Query · React Hook Form · Zod ·
Motion · Lucide · Vitest · jalaali-js

## Run it

```bash
npm install
npm run dev        # http://localhost:3000  → redirects to /fa
npm test           # unit tests
npm run build      # production build
npm run start      # production server
```

## Verification (Phase 5, measured)

- Unit tests: **117 passed / 117** (Vitest) — the 98 Phase 1–4 tests
  plus 19 Phase 5 tests: doctor queue/patient scoping, schedule edit →
  slot-engine effect (new hours change generated slots, a dropped day
  yields none), affected-bookings surfacing without deletion,
  schedule-edit ownership, check-in lifecycle (patient cancel and
  reschedule of a checked-in appointment are rejected
  `already_checked_in`), cross-clinic check-in rejection with zero
  effect, complete + prescription (patient reads it, another patient
  cannot; wrong doctor `not_owner`, foreign-clinic doctor rejected at
  the tenant boundary, cancelled appointment `already_cancelled`,
  invalid prescription completes nothing), doctor add → discovery,
  deactivation → discovery hides the doctor and booking is rejected
  `doctor_inactive`, cross-clinic deactivation rejection, settings
  scoping — and 4 cross-layer error-recognition tests (a domain error
  thrown by a store in another module layer still maps to the right
  HTTP status/code).
- `npm run typecheck` — clean. `npm run lint` — 0 errors (1
  pre-existing font warning from Phase 1).
- Production build — passes; routes add the eight staff endpoints
  (`/api/doctor/queue`, `/api/doctor/patients`, `/api/doctor/schedule`,
  `/api/doctor/appointments/:id/complete`, `/api/clinic/queue`,
  `/api/clinic/appointments/:id/check-in`, `/api/clinic/doctors`,
  `/api/clinic/doctors/:id/activation`, `/api/clinic/settings`).
- Production server smoke check (with `DEMO_OTP=true`, HTTP +
  rendered-HTML structural checks — no live-browser visual check):
  40/40 checks passed. The doctor signs in via demo OTP and sees their
  own queue with zero other-doctor appointments; completing another
  doctor's appointment is `403 not_owner`; a schedule edit surfaces
  the affected booking and the public slots endpoint immediately
  offers only the new hours (a forged `doctorId` in the request is
  `403`); the secretary's queue is all own-clinic and the clinic panel
  renders with zero foreign-clinic data; check-in flips the status,
  a repeat is `409 already_checked_in`, and the patient's cancel of
  the checked-in appointment is `409 already_checked_in`; the doctor
  completes the visit with a prescription, and the patient sees that
  prescription in their medical record plus the
  `appointment_checked_in`, `visit_completed` and
  `prescription_ready` notifications; a doctor added by the secretary
  appears in public discovery, deactivation removes them (slots
  endpoint `404`, booking rejected `409 doctor_inactive`); a clinic
  phone edit is reflected on the doctor page and restored. Phase 1–4
  spot checks pass (discovery 200, booking flow, patient panel,
  notifications feed).

Earlier phases were verified the same way at the time (Phase 4:
98/98 tests and a 42/42 production smoke check, including live SSE
delivery of an `appointment_booked` event; Phase 3: 78/78 tests and
the full book → duplicate `409` → cancel → rebook → reschedule smoke
flow).

## Roadmap

Phase 1: scaffold + discovery ✓ · Phase 2: OTP auth + multi-tenancy +
roles ✓ · Phase 3: Jalali booking engine ✓ · Phase 4: patient panel +
medical record + live reminders ✓ · Phase 5: doctor/clinic panels ✓ ·
Phase 6: payments + clinic
subscriptions · Phase 7: telehealth visit room · Phase 8: hardening +
launch.

## License

MIT

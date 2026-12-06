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

## Verification (Phase 3, measured)

- Unit tests: **78 passed / 78** (Vitest) — the 55 Phase 1–2 tests
  (discovery, Jalali dates, tenant isolation, OTP/session, role guards)
  plus 23 booking-engine tests: working-hours derivation, slot
  generation (working/non-working days, past and booked exclusion,
  per-day counts), validation codes, overlap prevention including the
  8-way concurrency test, cancel/reschedule lifecycle, ownership and
  tenant scoping of appointments.
- `npm run typecheck` — clean. `npm run lint` — 0 errors.
- Production build — passes; routes add the five booking endpoints
  (`/api/appointments*`, `/api/doctors/[id]/slots`,
  `/api/doctors/[id]/availability`).
- Production server smoke check (with `DEMO_OTP=true`): the patient
  signs in via the demo OTP flow, reads a doctor's slots, books one
  (201), a second booking of the same slot is rejected with
  `slot_taken` (409), the appointment appears in *My appointments*,
  cancelling frees the slot (it is bookable again), and rescheduling
  moves an appointment to a new slot while freeing the old one.
  Phase 1–2 behaviour is re-checked on the same server: discovery
  returns 200, panels are per-role, and the secretary's clinic panel
  still contains no other clinic's data.

## Roadmap

Phase 1: scaffold + discovery ✓ · Phase 2: OTP auth + multi-tenancy +
roles ✓ · Phase 3: Jalali booking engine ✓ · Phase 4: patient panel ·
Phase 5: doctor/clinic panels · Phase 6: payments + clinic
subscriptions · Phase 7: telehealth visit room · Phase 8: hardening +
launch.

## License

MIT

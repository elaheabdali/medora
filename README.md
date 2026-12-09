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

## Phase 7 — what is in this build

- **Telehealth visit room** — every ONLINE appointment gets a visit
  room with exactly two parties: the appointment's own patient and its
  own doctor. Access is resolved server-side on every room route from
  the verified session + the appointment record (a patientId/doctorId
  from the client is never read): another patient or another doctor —
  same clinic or foreign — is `403 not_owner`, a secretary or the
  platform admin is `403 forbidden`, an in-person appointment has no
  room at all (`409 not_online`), and an unknown id is `404`.
- **Join window + state machine** — the room opens 15 minutes before
  the slot (`409 too_early` before that) and stays open until the
  appointment is completed or cancelled. The room moves
  `scheduled → waiting` (first party joins) `→ live` (both present)
  `→ ended` (the doctor ends it). Leaving is presence only — a live
  room falls back to `waiting`, an emptied room to `scheduled` — and a
  room that never went live cannot be ended (`409 wrong_state`), nor
  can a patient end a visit at all (`403`).
- **Simulated video, honestly labelled** — there is NO WebRTC and no
  media server in this phase; the UI carries a "Simulated demo call"
  badge so nobody mistakes it for a real video connection. What is
  real: presence, the call timer (first-live → end), the waiting
  room's device check (a local `getUserMedia` preview that never
  leaves the device and degrades to a designed fallback state when
  denied or unavailable — it can never crash the page), and the chat.
- **In-visit chat** — text messages between the two parties only,
  validated (non-empty after trim, ≤ 1000 chars, Zod + store-level),
  persisted in the room store, and delivered live over a room-scoped
  SSE stream (the Phase 4 SSE pattern narrowed to one room: the party
  check runs before the stream opens; the persisted room state stays
  the source of truth on reconnect). Chat is open while the room is
  `waiting` or `live` and read-only afterwards via the summary.
- **Ending + summary** — ending the call does NOT complete the visit.
  The doctor completes it — with the prescription — from the room's
  end screen, through the existing Phase 5 completion endpoint (one
  path, no duplication); the patient then sees the visit summary
  (duration, date, the full chat transcript, and the prescription from
  the same Phase 4 record store their medical record reads). The
  patient is notified on `visit_started` (exactly once, on the join
  that takes the room live) and `visit_ended`.
- **Demo seed** — alongside the seeded history, the demo patient has
  an imminent, already-paid online visit with the demo doctor
  (`appt-seed-visit`, seeded on demand by the room/panel entry points
  only, so it never interferes with the reminder logic), which makes
  the room joinable at any time in the demo. Entry points: "Join
  visit" on the appointment in My Appointments and in the doctor's
  queue.
- The room store follows the established pattern: in-memory, single
  write path, pinned to `globalThis`; Phase 8 replaces it with the
  database like every other store.

## Phase 6 — what is in this build

- **Visit-fee payment** — every appointment carries the doctor's visit
  fee (integer Toman, snapshotted from the directory at booking time)
  and a payment state on the appointment itself —
  `unpaid → pending → paid / failed`, plus `refunded`. Payment is a
  separate tracked state, deliberately *not* coupled to the slot: the
  appointment holds its slot exactly as in Phase 3 whether it is paid
  or not, and there is no slot-hold expiry. The patient pays from
  My Appointments (status chip + Pay action) or right after booking
  from the calendar's success step; paying emits a
  `payment_succeeded` / `payment_failed` notification (Phase 4 feed +
  SSE). A failed or cancelled gateway trip leaves the appointment
  `failed` and payable again with a fresh intent.
- **Provider abstraction** — `PAYMENT_PROVIDER` selects the gateway:
  `mock` (default) is an in-app hosted-style gateway page
  (`/[locale]/pay/[authority]`) that can succeed or fail, so the demo
  always works offline; `zarinpal` talks to the real Zarinpal sandbox
  API (`ZARINPAL_MERCHANT_ID`). Without a merchant id the Zarinpal
  path fails gracefully with `502 merchant_not_configured` — never a
  crash, and the appointment is left untouched and unpaid.
- **Idempotent callback, verified amount** — the gateway callback is
  the single settlement entry point and is safe to replay: an
  already-verified intent returns its stored outcome and settles
  nothing twice, and every ledger write carries a deterministic
  idempotency key (`visit-fee:<intentId>`, `refund:<appointmentId>`,
  `sub-renew:<subId>:<periodEnd>`, …) that the append-only ledger
  refuses to duplicate — either layer alone makes double-credit
  impossible. The amount is verified twice: a callback `Amount` that
  disagrees with the intent's server-derived amount is rejected
  `409 amount_mismatch` and settles nothing (the intent stays open
  for the genuine callback), and the provider verifies against the
  amount it recorded at request time.
- **Refund on cancellation** — when a patient cancels a **paid**
  appointment under the existing Phase 3 rules, the payment becomes
  `refunded`: the appointment's payment state flips and a refund
  entry is recorded in the ledger (keyed by the appointment, so a
  retried cancel can never refund twice), and the patient is
  notified (`payment_refunded`). Checked-in appointments still cannot
  be patient-cancelled (Phase 5 rule stands).
- **Clinic subscriptions (the SaaS layer)** — three bilingual plans,
  monthly, integer Toman: **Starter** 490,000 (up to 3 active
  doctors), **Clinic** 1,490,000 (up to 10), **Hospital** 3,900,000
  (unlimited). A subscription is a 30-day half-open period
  `[periodStart, periodEnd)` with an auto-renew flag. Expiry is
  **lazy** (Qestino pattern — nothing sweeps at midnight): status is
  derived on every read; a due auto-renew subscription renews on
  first touch, charged through the ledger with a period-keyed
  idempotency key; a non-renewing one becomes `past_due` inside a
  3-day grace window, then `expired`. Demo seed: Pars on Clinic
  (mid-period, auto-renew on), Sina on Starter, Mehr on Clinic with
  an already-ended period — its `expired` status is derived on first
  read, exactly like a real lapsed subscription.
- **Pro-rated plan changes** — changing plan mid-period is priced
  with Qestino's formula, in integer Toman:
  `unusedCredit = floor(lastPricePaid × remainingDays / totalDays)`,
  `charge = max(0, newPrice − unusedCredit)`,
  `excessCredit = max(0, unusedCredit − newPrice)`. The single
  `floor()` on the credit is the one deterministic rounding step.
  The clinic panel shows the quote (credit, days remaining, amount
  due) *before* confirming; the quote is captured on the payment
  intent and applied verbatim at callback time — never recomputed.
  A zero-charge change (a downgrade whose credit covers the new
  price) applies immediately with no gateway trip, and the excess is
  recorded as a memo-marked `plan_change_credit` ledger entry that
  never counts as collected money. The period itself does not move
  on a plan change.
- **Enforcement — real but non-destructive** — the plan's doctor cap
  blocks *adding* a doctor beyond it (`409 plan_doctor_cap`);
  existing doctors above a cap are grandfathered, never removed or
  hidden. An expired/past-due subscription blocks doctor adds and
  plan changes until renewed (`409 subscription_inactive`) — it
  never hides clinic data and never blocks patient bookings.
- **Platform admin billing (read-only)** — the admin panel lists
  every clinic with plan, lazily-derived status, period end, doctor
  count vs cap, and collected/refunded totals from the ledger, plus
  the 50 most recent payments across tenants (visit fees,
  subscription charges, refunds) with kind, amount, status and
  gateway authority. The admin has no cross-tenant write path in
  this phase.
- **Payments ledger** — one append-only, in-memory ledger backs both
  money flows and the admin view: entries are never edited or
  deleted (a correction is a new entry — a refund), writes are
  idempotency-keyed, and the stores follow the Phase 5 pattern
  (single write path, pinned to `globalThis`). Phase 8 replaces them
  with the database, like every other store.

## Phase 8 — what is in this build

Final phase: hardening, Neon + Prisma persistence, Playwright E2E,
CI, and launch readiness.

- **Security headers on every response** (via `next.config.ts`):
  CSP (`default-src 'self'`, `frame-ancestors 'none'` — `script-src`
  keeps `'unsafe-inline'` because the App Router streams inline
  bootstrap/RSC payloads), `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy` with `camera=(self), microphone=(self)` (the
  Phase 7 visit room uses `getUserMedia`) and `geolocation=()`,
  `X-Frame-Options: DENY`, HSTS `max-age=63072000;
  includeSubDomains; preload`. Verified live on a production server
  (page and API responses).
- **Zod audit of all 37 API routes**: no `z.coerce` and no
  `.passthrough` anywhere; every body schema is `.strict()` with
  bounds (fee 1–100,000,000 Toman, `slotMinutes` 10–120, national
  code `/^\d{10}$/`, document size ≤ 2,000,000 bytes, ids ≤ 128
  chars). Payment callbacks keep the Phase 6 amount binding
  (regex `\d+` + `amount_mismatch` 409 + provider verification).
- **Shared rate limiter** (`src/server/rate-limit.ts`, in-memory,
  per-IP + per-key, 429 with `Retry-After`): OTP request 5/10 min
  per IP (on top of the existing per-phone 3/10 min), OTP verify
  10/10 min, payment start 20/min, subscription 10/min. The
  callback route is deliberately unlimited (idempotent replay-safe).
- **Attack tests** (`src/server/attack.test.ts`, 16 tests): duplicate
  callback settles exactly one ledger entry (including a
  tampered-amount replay after settlement), retried cancel refunds
  at most once, tampered/zero/negative callback amounts rejected
  with the honest callback still settling, negative/zero/fractional
  doctor fees rejected, paying a cancelled appointment
  `not_payable`, paying twice `already_paid`, cross-role access
  forbidden for every role pair, IDOR on appointments/documents/
  prescriptions/visit rooms blocked (`not_owner`, 403), and an
  expired subscription blocking doctor adds.
- **Lint is zero errors**: the 4 pre-existing react-hooks errors in
  Phase 6 components are fixed (state derived during render instead
  of setState-in-effect; `window.location.href` →
  `window.location.assign()`), and the Phase 1 font warning is
  suppressed with an explanatory comment (next/font/google cannot
  fetch at build time on restricted networks).
- **Branded pages**: localized error/404 pages (FA/EN), `robots.ts`
  + `sitemap.ts` (38 URLs), FA/EN terms + privacy pages with a
  prominent demo disclaimer, MIT LICENSE.
- **Neon + Prisma persistence**: schema with 18 tables (clinics,
  doctors, users, appointments, payment intents + append-only
  ledger, subscription plans/periods, profiles, documents,
  prescriptions, notifications, visit rooms + chat messages), money
  as BigInt Toman, idempotent callback keys, and a partial unique
  index enforcing no overlapping appointments per doctor+slot
  (Prisma cannot express partial indexes; the migration appends it
  by hand). Migration `0001_init` applied to the real Neon database;
  `prisma/seed.ts` reuses the app's own seed modules as source of
  truth. Design decision: instead of a full async rewrite of the
  sync in-memory stores, Neon is the durable store and the
  in-memory stores are a per-process cache — hydration at server
  startup plus write-through on every mutation
  (`src/server/db-sync.ts`, `src/server/db.ts`,
  `src/instrumentation.ts`). The app runs on `DATABASE_URL` when
  set and falls back to memory-only when unset; the production
  build passes with no `DATABASE_URL`. Trade-off (documented in
  the file): a crash between a mutation and its write-through can
  lose that write, and two processes do not see each other's writes
  until restart; the schema already carries the invariants for a
  future per-request adapter. Two real bugs found and fixed while
  verifying write-through: the OTP map and the OTP/directory
  write-through hooks were module-level state, invisible across
  Next.js module layers — all three are now pinned to `globalThis`
  (the Phase 5 module-split pattern). The seeded visit's start time
  is now always 5–14 minutes ahead (was: next :07/:37 grid slot,
  up to ~30 minutes out), so its room is inside the 15-minute join
  window from server start — this fixed a timing flake in the E2E
  visit test.
- **Playwright E2E** (`e2e/`, `npm run test:e2e`, separate from
  `npm test`): discovery → OTP login → book online → mock payment
  → join visit room → chat → doctor ends + completes, plus a
  cross-tenant denial and public-page/header checks. **15/15
  passed** (run twice green after the seed fix above).
- **CI** (`.github/workflows/ci.yml`): install, typecheck, lint,
  unit tests, production build, E2E. **Vercel** (`vercel.json`):
  functions pinned to `fra1` (Frankfurt, next to Neon — the
  Qestino Phase 8 root-cause fix for panel lag).
- `scripts/smoke.mjs` (58 checks: public pages, headers, OTP,
  booking + 409, mock payment + refund, reschedule rules, tenant
  isolation, visit room, admin billing, SSE, rate limit) and
  `scripts/db-counts.ts` (Neon row counts) are kept in the repo
  for repeat verification.

## Phase 9 — what is in this build

AI features, behind one provider interface (`src/lib/ai.ts`) so a
real LLM can replace the demo engine without touching the feature
logic. The demo engine is deterministic, offline and fully
testable: a curated symptom → specialty knowledge base (36
symptoms, FA/EN), red-flag detection, scoring rules and summary
templates. Every AI surface carries a "Demo AI" badge and the
triage chat states plainly that it is not a medical diagnosis —
the same honesty as the simulated payment gateway.

- **AI triage chat** (patient panel, `AiTriageChat`,
  `POST /api/ai/triage`, patient-only, 20/min rate limit): a
  stateless decision tree over the transcript — red flag →
  symptom → severity → duration → recommendation. Ten red-flag
  symptoms (chest pain, severe breathlessness, sudden weakness,
  loss of consciousness, coughing blood, …) short-circuit to
  emergency advice (call 115) instead of a booking. A finished
  triage names the specialty, the urgency, and the three
  soonest-ranked doctors with booking links.
- **Smart doctor matching** (`SmartSuggestions` on `/doctors`,
  `GET /api/ai/suggestions`, public): an explainable score —
  specialty +50, symptom +10, insurance +15, same city +10,
  top-rated up to +10, soonest slot up to +15, online +5 — with
  the reasons shown next to every rank. Inactive doctors never
  appear; ties break by rating, then fee.
- **AI visit summary** (`AiVisitSummary`, `POST
  /api/ai/summary/preview`, doctor-only, 20/min): the doctor
  writes raw visit notes in the complete-visit form, previews the
  structured summary (chief complaint from the first sentence,
  findings, specialty aftercare + medication + urgent-care
  recommendations), and on completion the server regenerates it
  from the submitted notes — never trusted from the client — and
  stores it in the patient record next to the prescription. The
  patient reads it in their medical record.
- **Provider interface** (`AiProvider` with `DemoAiProvider`):
  `getAiProvider()` selects by `AI_PROVIDER` (default `demo`);
  anything else is a typed `AiError` (`llm_not_configured`,
  HTTP 503) until a real OpenAI-compatible provider class is
  added — never a silent fallback that pretends to be a model.
- **Persistence**: summaries live in `AiSummaryStore`
  (globalThis-pinned, one per appointment) with the same
  Neon write-through + startup hydration as prescriptions
  (`src/server/db-sync.ts`); migration `0003_ai_summaries`
  applied to the real Neon database.

## Phase 10 — what is in this build

Ratings & reviews, waitlist, clinic analytics, and dark mode +
UI polish — all bilingual (FA/EN, RTL/LTR) and all on real data,
never invented numbers.

- **Ratings & reviews** (`src/lib/reviews.ts`,
  `DoctorReviewsSection` on the doctor page,
  `GET/POST /api/doctors/:id/reviews`,
  `GET /api/patient/reviews`, patient-only POST, 20/min rate
  limit): a patient rates (1–5 stars) and reviews a doctor ONLY
  after a completed visit with that doctor — one review per
  visit, verified server-side from the session (wrong doctor →
  `404`, not completed → `409`, duplicate → `409`). The live
  average + count (seed baseline folded with every verified
  review) shows on doctor cards and the doctor page, with a
  1–5 distribution; the same aggregate feeds the Phase 9
  smart-suggestions scorer, which already reads `doctor.rating`.
- **Waitlist** (`src/lib/waitlist.ts`, `WaitlistButton` in the
  booking calendar, `WaitlistSection` in "My appointments",
  `GET/POST /api/waitlist`, `DELETE /api/waitlist/:id`,
  patient-only writes, 20/min): when a doctor's day is fully
  booked the calendar offers the waitlist instead of a dead end.
  One entry per patient per doctor per day (a second join is
  `409 already_waiting`); joining needs a working day, in the
  future, with no free slot and no booking of your own that day.
  When a slot opens — cancellation, reschedule, or a new
  working-hours slot — every waiter is notified through the
  existing notification/SSE system (`waitlist_slot_open`) and
  the panel shows "book it now" with a direct booking link;
  booking the day marks the entry booked.
- **Clinic analytics** (`src/lib/analytics.ts`,
  `ClinicAnalytics` at the top of the clinic panel,
  `GET /api/clinic/analytics?days=7|30|90`, secretary sees
  their own clinic, admin names one): ledger revenue from
  succeeded visit fees minus refunds, paid/completed visit
  counts, booking fill rate from the weekly schedules (days
  that have started only), most popular doctors by
  completed+booked with paid-fee revenue, and a 7-day trend.
  Plain div-bar charts, no new dependency; every number comes
  from the API.
- **Dark mode + UI polish**: dark mode already existed
  (`next-themes`, `ThemeToggle` in the header, full dark
  tokens in `globals.css`) — Phase 10 finished it: a `--danger`
  token replaces every hardcoded `text-red-*`/`bg-red-*`/
  `bg-amber-*` class repo-wide, so errors, the triage emergency
  bubble and the demo banners read in both themes; one shared
  `EmptyState` (doctors no-results, empty appointments,
  waitlist, reviews); the new sections use the existing `Reveal`
  motion. A second demo patient (`09120000005`, Kian Ahmadi)
  was added to the user seed for the waitlist flow — not a
  one-click demo account, so the login page keeps its four
  buttons; it signs in through the manual OTP form.
- **Persistence**: `DoctorReview` and `WaitlistEntry` models +
  migration `0004_reviews_waitlist`, applied to the real Neon
  database; the same write-through + startup hydration as the
  other stores (`src/server/db-sync.ts`).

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

## Verification (Phase 11 follow-up, measured)

- Unit tests: **376 passed / 376** (Vitest, 27 files) — including
  8 review-eligibility tests (own completed visit only, one per
  visit, rating 1–5, comment ≤ 500 chars, and a live aggregate
  computed from real review rows only),
  7 waitlist-rule tests (full day only, no duplicate, no booking
  of your own that day, notify on open), 6 analytics-aggregation
  tests (ledger revenue minus refunds, fill rate, top doctors,
  7-day trend), and 2 presenter tests locking that the patient's
  own review list carries the appointment id while the public list
  omits it. Read-through batch: 4 store tests (a Neon booking the
  cache never saw makes the slot read taken, refresh never
  write-throughs, an older durable copy never clobbers a newer
  in-memory change, a failed persist drops the phantom row), 5
  read-through tests (slots + dashboard count from a stale
  instance, newer-wins, no-database no-op), 2 slot-taken
  detector tests, 3 route tests (read-through before the overlap
  check and the panel list, `409 slot_taken` on the durable
  guard with the phantom row dropped), and a seed-exclusion test
  (the demo visit fixture never counts as an upcoming
  appointment). Phase 10 bug-fix batch: the review aggregate is the
  single source of truth (header == summary == distribution,
  real rows only), the waitlist pre-checks agree with the join
  rule, and the AI scorer's top-rated bonus comes from real
  reviews only. Slot-end batch: the room stays enterable until the
  slot ends (the doctor's real slot length for that weekday), a
  visit already in progress stays joinable past the slot end, and
  a completed or cancelled appointment's room stays closed even
  while it is waiting. Closed-room polish: the room reports why it
  is closed (`resolved` vs `slot_ended`, so a merely past slot no
  longer claims the visit was completed or cancelled), the
  appointments list carries the room window and hides the join
  link for a closed room (an in-progress room still reports open
  past the slot end). Patient-panel tabs: tab resolution (an
  explicit `?tab=` wins, a payment return opens the appointments
  tab, anything else opens the dashboard), the Upcoming / Past
  appointment split (booked or checked-in and ahead, nothing
  else), and the All / Unread / Read notification split. Phase 11
  follow-up batch: duplicate next-appointment reminders collapse to
  one in the feed (and the unread count agrees), the notification
  read-through restores a durable reminder another instance minted,
  the reminder is for the next real booking and never for the demo
  visit seed, a past slot is never payable (list rule and payment
  service agree), the appointments/notifications filters resolve
  from `?filter=` (unknown values fall back to the defaults), and
  the appointments list never contains the demo visit seed.
- `npm run typecheck` — clean. `npm run lint` — zero errors.
- Production build — passes.
- Playwright E2E: **44 passed / 44** (Chromium, including the 3
  auth-setup logins) — the 20 from Phases 8–9 plus 13 Phase 10
  tests: a patient rates a completed visit in "My appointments"
  and the review appears on the doctor page with the verified
  badge; a review for a not-completed visit is rejected `409`;
  the same visit cannot be reviewed twice `409`; a review for
  another doctor's visit is rejected `404`; a second patient
  joins a full day's waitlist, a duplicate join is `409`, and
  cancelling one booking notifies them (`waitlist_slot_open`)
  with a "book it now" link; the secretary panel renders real
  Pars-clinic numbers (API counts ≥ the seeded completed+paid
  visit, fill rate present); the header theme toggle switches to
  dark and stays dark across reload. Bug-fix batch: header,
  summary and distribution agree after a review (API + page);
  a patient who already holds a booking on a full day sees the
  join button disabled with the reason and the API answers
  `409 already_booked`; the panel header has the same theme
  toggle and it persists across reload. Durability fix: a past
  day reports no future slot and joining it is `date_in_past`,
  and today, once its slots are all past, shows day-over instead
  of a waitlist button. Read-through fix: the demo visit seed
  never counts as an upcoming appointment on the dashboard.
  Closed-room polish: a completed visit's room page says the
  appointment is resolved (not that its time passed), and a
  freshly booked future visit still shows its join link in
  "My appointments" (window "before" keeps the link). Phase 11
  tabs: switching tabs shows only that section and the active tab
  survives reload via `?tab=`; every tab renders its section; the
  appointments filter hides completed visits under Upcoming and
  shows them under Past; the notification filter counts agree
  with the API list; mark-all-read clears the unread filter; the
  dashboard "view all" jumps to the notifications tab; and the
  reviews tab lists the review from Phase 10.
- Neon: migration `0004_reviews_waitlist` applied (`prisma migrate
  deploy` through the tunnel); `prisma migrate status` reports the
  schema up to date (4 migrations); both new tables exist and are
  empty on first deploy.

## Verification (Phase 9, measured)

- Unit tests: **270 passed / 270** (Vitest, 20 files) — including
  9 regression tests making triage matching ZWNJ/ZWJ-insensitive
  (ezafe, split single-word symptoms, Arabic Yeh variants) and
  3 episode tests: a new symptom after an emergency alert resumes
  the normal flow, a red flag after a normal flow alerts again,
  and a new symptom after a completed triage starts fresh.
- `npm run typecheck` — clean. `npm run lint` — zero errors.
- Production build — passes.
- Playwright E2E: **20 passed / 20** (Chromium) — the 15 Phase 8
  tests plus 5 Phase 9 tests: smart suggestions rank the dentist
  first for a toothache with reasons, the triage chat walks
  symptom → severity → duration to a specialty and doctors, a
  red-flag symptom shows emergency advice and no booking link,
  a new symptom after an emergency alert resumes the normal flow,
  and a doctor previews + saves an AI summary that the patient
  then reads in their medical record.
- Neon: migration `0003_ai_summaries` applied (`prisma migrate
  deploy` through the tunnel); `prisma migrate status` reports the
  schema up to date (3 migrations).

## Verification (Phase 8, measured)

- Unit tests: **215 passed / 215** (Vitest, 18 files) — the 189
  Phase 8 tests plus 5 Jalali-picker, 4 join-window and 17
  mock-payment tests.
- `npm run typecheck` — clean. `npm run lint` — zero errors.
- Production build — passes **with and without `DATABASE_URL`
  set**.
- Playwright E2E: **15 passed / 15** (Chromium), run twice green
  after the visit-seed timing fix (the first post-fix run had
  failed once on the old seed: the seeded visit slot landed more
  than 15 minutes out, so the room showed "not yet open").
- Production smoke (`DEMO_OTP=true`, `PAYMENT_PROVIDER=mock`,
  HTTP + rendered-HTML structural checks — no live-browser visual
  check was performed): **58/58 checks passed in memory mode and
  58/58 against the Neon-backed server**. Booking → duplicate
  `409 slot_taken`, mock payment → callback → `paid`, cancel →
  `refunded`, reschedule onto a taken slot `409` with the original
  intact, secretary queue Pars-only with a Sina check-in `403
  tenant_access_denied`, visit room waiting → live → chat → ended
  with a duration, admin billing with 3 clinics, SSE init frame,
  OTP flood → `429` with `Retry-After`.
- Neon (project `fancy-dream-32677208`, `aws-eu-central-1`):
  seeded rows verified — 5 cities, 5 insurances, 8 specialties,
  3 clinics, 14 doctors, 4 users, 3 plans, 3 subscriptions,
  3 appointments, 1 profile, 2 prescriptions, 1 document. After
  the DB-mode smoke: 5 appointments, 1 payment intent, 2 ledger
  entries (`visit_fee` + `refund`, correct idempotency keys),
  8 notifications, 1 visit room, 1 chat message, 1 OTP challenge.
  A server restart rehydrated the smoke's bookings from Neon
  (5 appointments, 2 ledger entries), and a clinic-settings change
  made through the API was read back from Neon — write-through
  verified in both directions.
- `NEXT_PUBLIC_SITE_URL` falls back to the deployment's own
  `VERCEL_URL` (then localhost); set it to the real production
  domain in Vercel for canonical sitemap/robots URLs.

## Verification (Phase 7, measured)

- Unit tests: **166 passed / 166** (Vitest) — the 145 Phase 1–6 tests
  plus 21 Phase 7 tests: party resolution (own patient/doctor pass;
  another patient, a same-clinic doctor and a foreign doctor are
  `not_owner`; secretary/admin `forbidden`; in-person `not_online`),
  the join window (opens exactly 15 minutes before the slot;
  `too_early` before it; completed/cancelled rooms closed; a
  checked-in online visit still joinable), the state machine
  (scheduled → waiting → live with `liveAt`, idempotent re-join,
  leave falling back live → waiting → scheduled, ending only from
  live, duration derived from first-live → end), chat validation
  (empty/over-1000-char/non-string rejected; closed before arrival
  and after the end; per-room isolation), and the end-of-visit
  integration — after the room ends, the doctor completes through
  the Phase 5 path and the patient reads the prescription in the
  record store while another patient cannot, with the
  `visit_completed` + `prescription_ready` notifications present.
- `npm run typecheck` — clean. Lint — no new problems in Phase 7
  files (the repo still carries the Phase 1 font warning and 4
  pre-existing react-hooks errors in Phase 6 components, verified
  present on the Phase 6 tree as well).
- Production build — passes; routes add the visit room page
  (`/[locale]/visit/[id]`) and the room endpoints (`/api/visits/:id`,
  `/join`, `/leave`, `/end`, `/messages`, `/stream`, `/summary`).
- Production server smoke check (with `DEMO_OTP=true` and
  `PAYMENT_PROVIDER=mock`, HTTP + rendered-HTML structural checks —
  no live-browser visual check was performed, and no real
  camera/microphone check: the device check is exercised only as a
  UI state in a real browser): **48/48 checks passed**. The seeded
  online visit's room opens for the demo patient (window `open`,
  `scheduled`); anonymous is `401`, secretary and admin are `403
  forbidden`, the in-person history visit is `409 not_online`, an
  unknown id is `404`; the patient joins (`waiting`), the doctor
  joins (`live`, `liveAt` stamped) and the doctor's room SSE stream
  delivers the live transition; chat flows both ways and persists in
  order, an empty message is `400 invalid_message`, a secretary post
  is `403`, chat after the end is `409 wrong_state`; the patient
  cannot end the visit (`403`), the doctor ends it, a second end is
  `409`; the summary shows duration + the 2-message transcript with
  no prescription yet, the doctor completes with a prescription from
  the end flow (the Phase 5 endpoint), and the patient's summary and
  medical record then show that prescription, with `visit_started`,
  `visit_ended`, `visit_completed` and `prescription_ready`
  notifications in the feed. A future online booking's room correctly
  reports `too_early` / window `before`. Phase 1–6 spot checks pass
  (landing/discovery 200, book → mock-pay initiation, secretary queue
  Pars-only with zero Sina data).

## Verification (Phase 6, measured)

- Unit tests: **145 passed / 145** (Vitest) — the 117 Phase 1–5 tests
  plus 28 Phase 6 tests: pro-rating math (mid-period upgrade and
  downgrade, period-end, deterministic floor rounding), subscription
  lifecycle (lazy auto-renew charging exactly once on first touch,
  non-renewing `past_due` → `expired`, cancelled never revived),
  doctor-cap enforcement (at-cap `plan_doctor_cap`, expired
  `subscription_inactive`), ledger idempotency (duplicate key writes
  nothing; totals exclude plan-change credits), and end-to-end
  service flows — book → pay → paid with exactly one ledger credit,
  callback replay settling nothing twice and notifying nobody twice,
  tampered callback amount rejected `amount_mismatch` with the
  honest callback still settling afterwards, failed payment payable
  again with a fresh intent, non-owner payment `not_owner`, paid
  appointment `already_paid`, paid-cancel recording exactly one
  refund, Zarinpal-without-merchant failing as
  `merchant_not_configured` and touching nothing, pro-rated upgrade
  charged at exactly the quote captured at initiation, zero-charge
  downgrade applied immediately, Starter downgrade blocking doctor
  adds while grandfathering the existing seven, and upgrading back
  restoring headroom.
- `npm run typecheck` — clean.
- Production build — passes; routes add the mock gateway page
  (`/[locale]/pay/[authority]`) and the billing endpoints
  (`/api/payments/appointments/:id`, `/api/payments/callback`,
  `/api/payments/mock-decision`, `/api/clinic/subscription`,
  `/api/clinic/subscription/quote`, `/api/admin/billing`).
- Production server smoke check (with `DEMO_OTP=true` and
  `PAYMENT_PROVIDER=mock`, HTTP + rendered-HTML structural checks —
  no live-browser visual check): 39/39 checks passed. The patient
  books → pays via the mock gateway → the callback lands on the
  panel with `payment=success` and the appointment shows `paid`;
  replaying the same callback still leaves exactly one ledger
  credit; a tampered-`Amount` callback is `409 amount_mismatch` and
  settles nothing; cancelling the paid appointment records exactly
  one refund; the secretary upgrades Pars to Hospital at the quoted
  pro-rated charge, downgrades to Starter with the excess credited
  (applied immediately, no gateway trip) and doctor adds are then
  blocked `409 plan_doctor_cap` while the existing 7 doctors stay,
  then upgrades back to Clinic through the gateway; a forged
  `clinicId` in a subscription request is `403`, a patient cannot
  read the clinic subscription and a secretary cannot read admin
  billing; admin billing shows Mehr `expired`, Sina active on
  Starter, and Pars totals matching the smoke's own payments and
  refund. Phase 1–5 spot checks pass (landing/discovery/doctor page
  200, patient record, doctor queue).

Earlier phases were verified the same way at the time (Phase 5:
117/117 tests and a 40/40 production smoke check; Phase 4: 98/98
tests and a 42/42 production smoke check, including live SSE
delivery of an `appointment_booked` event; Phase 3: 78/78 tests and
the full book → duplicate `409` → cancel → rebook → reschedule smoke
flow).

## Roadmap

Phase 1: scaffold + discovery ✓ · Phase 2: OTP auth + multi-tenancy +
roles ✓ · Phase 3: Jalali booking engine ✓ · Phase 4: patient panel +
medical record + live reminders ✓ · Phase 5: doctor/clinic panels ✓ ·
Phase 6: payments + clinic subscriptions ✓ · Phase 7: telehealth
visit room ✓ · Phase 8: hardening + launch ✓ · Phase 9: AI triage,
smart matching + visit summaries ✓ · Phase 10: ratings & reviews,
waitlist, clinic analytics, dark mode + polish ✓.

## License

MIT

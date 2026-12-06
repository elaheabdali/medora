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

## Verification (Phase 2, measured)

- Unit tests: **55 passed / 55** (Vitest) — the 25 Phase 1 tests
  (filter, search, sort, earliest-slot/availability, Jalali dates)
  plus 30 new ones: 17 tenant-isolation/scoping tests, 9 OTP/session
  tests (unknown user, code consumption, rate limiting, tampered and
  expired sessions) and 4 role-guard decision tests.
- `npm run typecheck` — clean. `npm run lint` — 0 errors.
- Production build — passes; routes include `/[locale]/login`, the
  four `/[locale]/panel/*` shells and the `/api/auth/*` endpoints.
- Production server smoke check (with `DEMO_OTP=true`): Phase 1 routes
  still return 200; the demo OTP flow signs in the patient and the
  secretary end to end (session cookie set, correct panel shell per
  role), a wrong-role panel visit redirects to the user's own panel,
  anonymous panel visits redirect to login, an unregistered phone is
  rejected with `unknown_user`, and tenant scoping is exercised live
  (the secretary's clinic panel lists only her own clinic's doctors).

## Roadmap

Phase 1: scaffold + discovery ✓ · Phase 2: OTP auth + multi-tenancy +
roles ✓ · Phase 3: Jalali booking engine · Phase 4: patient panel ·
Phase 5: doctor/clinic panels · Phase 6: payments + clinic
subscriptions · Phase 7: telehealth visit room · Phase 8: hardening +
launch.

## License

MIT

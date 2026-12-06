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
  (Prisma + Neon arrive in a later phase); no auth yet (Phase 2).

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

## Verification (Phase 1, measured)

- Unit tests: **25 passed / 25** (Vitest) — filter, search, sort,
  earliest-slot/availability and Jalali date-formatting logic.
- `npm run typecheck` — clean. `npm run lint` — 0 errors.
- Production build — passes; routes `/[locale]`, `/[locale]/doctors`,
  `/[locale]/doctors/[id]` generated.
- Production server smoke check: `/` (→ `/fa`), `/fa`, `/en`,
  `/fa/doctors`, `/en/doctors` and doctor detail pages return 200 with
  the correct locale content, direction and filtered ordering.

## Roadmap

Phase 2: OTP auth + multi-tenancy + roles · Phase 3: Jalali booking
engine · Phase 4: patient panel · Phase 5: doctor/clinic panels ·
Phase 6: payments + clinic subscriptions · Phase 7: telehealth visit
room · Phase 8: hardening + launch.

## License

MIT

import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["fa", "en"],
  defaultLocale: "fa",
});

export type AppLocale = (typeof routing.locales)[number];

/** Panel home per role (locale-less paths; callers prefix the locale). */
export const roleHome: Record<string, string> = {
  patient: "/panel/patient",
  doctor: "/panel/doctor",
  secretary: "/panel/clinic",
  admin: "/panel/admin",
};
